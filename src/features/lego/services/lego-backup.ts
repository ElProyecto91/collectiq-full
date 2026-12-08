import { getSupabase } from '@/lib/supabase';
import { assignSetParts } from './lego-user';
import { buildBackup, type BackupSet, type LegoBackup } from '../backup';
import type { LegoPartItem, LegoSetStatus, UserLegoAllocation } from '../types';

const PAGE = 1000;   // Supabase caps a response at 1000 rows
const CHUNK = 500;   // rows per write

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

/**
 * Reads ONLY the caller's own rows. The usual `.eq('telegram_user_id', me)` is widened to the whole household by
 * the scoped fetch (see household-scope.ts), which would put other members' data in "my" backup. `.in()` is not.
 */
async function ownRows(table: string, columns: string, telegramId: number, order: string[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = getSupabase().from(table).select(columns).in('telegram_user_id', [telegramId]);
    for (const o of order) q = q.order(o);
    const { data, error } = await q.range(from, from + PAGE - 1);
    fail(error);
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Everything this person owns (parts, set copies, reservations), as a backup. */
export async function exportMyBackup(telegramId: number): Promise<LegoBackup> {
  const [parts, sets, allocs] = await Promise.all([
    ownRows('user_lego_parts', 'part_num,color_id,quantity', telegramId, ['part_num', 'color_id']),
    ownRows('user_lego_sets', 'id,set_num,status,price_paid,rrp,notes,created_at', telegramId, ['created_at', 'id']),
    ownRows('user_lego_set_allocations', 'user_set_id,part_num,color_id,quantity', telegramId, ['user_set_id', 'part_num', 'color_id']),
  ]);
  return buildBackup({
    parts: parts.map((r): LegoPartItem => ({ part_num: String(r.part_num), color_id: Number(r.color_id), quantity: Number(r.quantity) })),
    sets: sets.map((r): BackupSet => ({
      id: String(r.id), set_num: String(r.set_num), status: r.status as LegoSetStatus,
      price_paid: numOrNull(r.price_paid), rrp: numOrNull(r.rrp), notes: r.notes == null ? null : String(r.notes), created_at: String(r.created_at),
    })),
    allocations: allocs.map((r): UserLegoAllocation => ({ user_set_id: String(r.user_set_id), part_num: String(r.part_num), color_id: Number(r.color_id), quantity: Number(r.quantity) })),
  });
}

export interface RestoreResult {
  parts: number;
  sets: number;
  /** Set copies in the file whose id already belongs to someone else: left untouched. */
  skippedSets: number;
  /** Reservation rows now in place for the restored copies. */
  allocationRows: number;
  /** Pieces reserved now vs pieces the file asked for: fewer when the parts on hand cannot cover them. */
  allocationPieces: number;
  allocationExpectedPieces: number;
}

export type RestorePhase = 'parts' | 'sets' | 'allocations';

/**
 * Puts a backup back. Safe to repeat: it SETS quantities (never adds to what is there), never deletes anything,
 * and only ever writes rows owned by `telegramId`. A set copy in the file whose id belongs to another user is
 * skipped (with its reservations), so a crafted file cannot take over somebody else's data. If it fails halfway,
 * running it again finishes the job.
 */
export async function restoreBackup(
  telegramId: number,
  backup: LegoBackup,
  onProgress?: (phase: RestorePhase, done: number, total: number) => void,
): Promise<RestoreResult> {
  const db = getSupabase();
  const now = new Date().toISOString();

  // 1. loose parts: my own row per (part, color) takes the saved quantity
  for (let i = 0; i < backup.parts.length; i += CHUNK) {
    const rows = backup.parts.slice(i, i + CHUNK).map((p) => ({ telegram_user_id: telegramId, part_num: p.part_num, color_id: p.color_id, quantity: p.quantity, updated_at: now }));
    const { error } = await db.from('user_lego_parts').upsert(rows, { onConflict: 'telegram_user_id,part_num,color_id' });
    fail(error);
    onProgress?.('parts', Math.min(i + CHUNK, backup.parts.length), backup.parts.length);
  }

  // 2. set copies: never take over a copy that belongs to somebody else
  const foreign = new Set<string>();
  for (let i = 0; i < backup.sets.length; i += CHUNK) {
    const ids = backup.sets.slice(i, i + CHUNK).map((s) => s.id);
    const { data, error } = await db.from('user_lego_sets').select('id,telegram_user_id').in('id', ids);
    fail(error);
    for (const r of (data ?? []) as { id: string; telegram_user_id: number | string }[]) {
      if (Number(r.telegram_user_id) !== telegramId) foreign.add(String(r.id).toLowerCase());
    }
  }
  const mine = backup.sets.filter((s) => !foreign.has(s.id));
  for (let i = 0; i < mine.length; i += CHUNK) {
    const rows = mine.slice(i, i + CHUNK).map((s) => ({
      id: s.id, telegram_user_id: telegramId, set_num: s.set_num, status: s.status,
      price_paid: s.price_paid, rrp: s.rrp, notes: s.notes, created_at: s.created_at, updated_at: now,
    }));
    const { error } = await db.from('user_lego_sets').upsert(rows, { onConflict: 'id' });
    fail(error);
    onProgress?.('sets', Math.min(i + CHUNK, mine.length), mine.length);
  }

  // 3. reservations, one copy at a time through the server function (it keeps each quantity within what is free)
  const byCopy = new Map<string, LegoPartItem[]>();
  for (const a of backup.allocations) {
    if (foreign.has(a.user_set_id)) continue;
    const list = byCopy.get(a.user_set_id) ?? [];
    list.push({ part_num: a.part_num, color_id: a.color_id, quantity: a.quantity });
    byCopy.set(a.user_set_id, list);
  }
  let allocationExpectedPieces = 0, done = 0;
  for (const [setId, items] of byCopy) {
    for (const it of items) allocationExpectedPieces += it.quantity;
    await assignSetParts(telegramId, setId, items);
    onProgress?.('allocations', ++done, byCopy.size);
  }

  // the server function reports rows, but it can also trim a quantity: read back what is really reserved
  let allocationRows = 0, allocationPieces = 0;
  if (byCopy.size) {
    const restored = new Set(byCopy.keys());
    for (const r of await ownRows('user_lego_set_allocations', 'user_set_id,quantity', telegramId, ['user_set_id', 'part_num', 'color_id'])) {
      if (!restored.has(String(r.user_set_id).toLowerCase())) continue;
      allocationRows++; allocationPieces += Number(r.quantity);
    }
  }

  return { parts: backup.parts.length, sets: mine.length, skippedSets: foreign.size, allocationRows, allocationPieces, allocationExpectedPieces };
}
