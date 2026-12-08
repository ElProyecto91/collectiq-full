/**
 * Backup of the LEGO data a person owns: loose parts, owned set copies and the parts reserved for each copy.
 *
 * One JSON file, versioned. Pure functions only (no network), so the rules are testable:
 *  - buildBackup / serializeBackup: what gets exported.
 *  - parseBackup: what is accepted back. The file is untrusted input (hand-edited, truncated, or from somewhere
 *    else), so every field is checked and anything unexpected rejects the WHOLE file: a restore never half-applies
 *    something it did not understand. Who the data belongs to is never read from the file.
 *
 * Restoring is idempotent by design (see services/lego-backup.ts): it sets quantities, it never adds on top and
 * never deletes, so restoring the same file twice leaves the same state.
 */
import type { LegoPartItem, LegoSetStatus, UserLegoAllocation } from './types';

export const BACKUP_FORMAT = 'collectiq-lego-backup';
export const BACKUP_VERSION = 1;

/** Limits that keep a hostile or broken file from freezing the app or flooding the database. */
export const BACKUP_LIMITS = {
  chars: 12_000_000,
  parts: 100_000,
  sets: 5_000,
  allocations: 200_000,
  quantity: 1_000_000,
  notes: 2_000,
} as const;

export interface BackupSet {
  id: string;
  set_num: string;
  status: LegoSetStatus;
  price_paid: number | null;
  rrp: number | null;
  notes: string | null;
  created_at: string;
}

export interface LegoBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exported_at: string;
  parts: LegoPartItem[];
  sets: BackupSet[];
  allocations: UserLegoAllocation[];
}

export type BackupErrorCode = 'empty' | 'too_large' | 'not_json' | 'not_a_backup' | 'unsupported_version' | 'invalid_data';

export type ParseResult =
  | { ok: true; backup: LegoBackup }
  | { ok: false; error: BackupErrorCode; detail?: string };

const STATUSES: readonly string[] = ['sealed', 'open_complete', 'incomplete'];
const PART_NUM = /^[A-Za-z0-9._-]{1,40}$/;
const SET_NUM = /^[A-Za-z0-9._-]{1,30}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Deterministic order: the same data always gives byte-identical files (easy to compare, diff and trust). */
export function buildBackup(
  data: { parts: LegoPartItem[]; sets: BackupSet[]; allocations: UserLegoAllocation[] },
  now: Date = new Date(),
): LegoBackup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: now.toISOString(),
    parts: data.parts
      .filter((p) => p.quantity > 0)
      .map((p) => ({ part_num: p.part_num, color_id: p.color_id, quantity: p.quantity }))
      .sort((a, b) => cmp(a.part_num, b.part_num) || a.color_id - b.color_id),
    sets: data.sets
      .map((s) => ({ id: s.id, set_num: s.set_num, status: s.status, price_paid: s.price_paid, rrp: s.rrp, notes: s.notes, created_at: s.created_at }))
      .sort((a, b) => cmp(a.created_at, b.created_at) || cmp(a.id, b.id)),
    allocations: data.allocations
      .filter((a) => a.quantity > 0)
      .map((a) => ({ user_set_id: a.user_set_id, part_num: a.part_num, color_id: a.color_id, quantity: a.quantity }))
      .sort((a, b) => cmp(a.user_set_id, b.user_set_id) || cmp(a.part_num, b.part_num) || a.color_id - b.color_id),
  };
}

export const serializeBackup = (b: LegoBackup): string => JSON.stringify(b);

export function backupFileName(now: Date = new Date()): string {
  return `collectiq-lego-${now.toISOString().slice(0, 10)}.json`;
}

const fail = (error: BackupErrorCode, detail?: string): ParseResult => ({ ok: false, error, detail });

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function money(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 9_999_999_999) return undefined; // numeric(12,2)
  return Math.round(v * 100) / 100;
}

export function parseBackup(text: string): ParseResult {
  if (typeof text !== 'string' || !text.trim()) return fail('empty');
  if (text.length > BACKUP_LIMITS.chars) return fail('too_large');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return fail('not_json'); }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) return fail('not_a_backup');
  if (raw.version !== BACKUP_VERSION) return fail('unsupported_version', String(raw.version));

  const { parts: rp, sets: rs, allocations: ra } = raw;
  if (!Array.isArray(rp) || !Array.isArray(rs) || !Array.isArray(ra)) return fail('invalid_data', 'lists');
  if (rp.length > BACKUP_LIMITS.parts || rs.length > BACKUP_LIMITS.sets || ra.length > BACKUP_LIMITS.allocations) return fail('too_large');

  const parts: LegoPartItem[] = [];
  const seenParts = new Set<string>();
  for (let i = 0; i < rp.length; i++) {
    const p = rp[i];
    if (!isObj(p) || typeof p.part_num !== 'string' || !PART_NUM.test(p.part_num)) return fail('invalid_data', `parts[${i}].part_num`);
    if (!isInt(p.color_id) || p.color_id < -1 || p.color_id > 99_999) return fail('invalid_data', `parts[${i}].color_id`);
    if (!isInt(p.quantity) || p.quantity < 1 || p.quantity > BACKUP_LIMITS.quantity) return fail('invalid_data', `parts[${i}].quantity`);
    const k = `${p.part_num}|${p.color_id}`;
    if (seenParts.has(k)) return fail('invalid_data', `parts[${i}] duplicated`);
    seenParts.add(k);
    parts.push({ part_num: p.part_num, color_id: p.color_id, quantity: p.quantity });
  }

  const sets: BackupSet[] = [];
  const setIds = new Set<string>();
  for (let i = 0; i < rs.length; i++) {
    const s = rs[i];
    if (!isObj(s) || typeof s.id !== 'string' || !UUID.test(s.id)) return fail('invalid_data', `sets[${i}].id`);
    if (typeof s.set_num !== 'string' || !SET_NUM.test(s.set_num)) return fail('invalid_data', `sets[${i}].set_num`);
    if (typeof s.status !== 'string' || !STATUSES.includes(s.status)) return fail('invalid_data', `sets[${i}].status`);
    const paid = money(s.price_paid);
    const rrp = money(s.rrp);
    if (paid === undefined) return fail('invalid_data', `sets[${i}].price_paid`);
    if (rrp === undefined) return fail('invalid_data', `sets[${i}].rrp`);
    if (s.notes != null && (typeof s.notes !== 'string' || s.notes.length > BACKUP_LIMITS.notes)) return fail('invalid_data', `sets[${i}].notes`);
    const created = typeof s.created_at === 'string' && !Number.isNaN(Date.parse(s.created_at)) ? new Date(s.created_at).toISOString() : null;
    if (created === null) return fail('invalid_data', `sets[${i}].created_at`);
    const id = s.id.toLowerCase();
    if (setIds.has(id)) return fail('invalid_data', `sets[${i}] duplicated`);
    setIds.add(id);
    sets.push({ id, set_num: s.set_num, status: s.status as LegoSetStatus, price_paid: paid, rrp, notes: s.notes == null || s.notes === '' ? null : s.notes, created_at: created });
  }

  const allocations: UserLegoAllocation[] = [];
  const seenAlloc = new Set<string>();
  for (let i = 0; i < ra.length; i++) {
    const a = ra[i];
    if (!isObj(a) || typeof a.user_set_id !== 'string' || !setIds.has(a.user_set_id.toLowerCase())) return fail('invalid_data', `allocations[${i}].user_set_id`);
    if (typeof a.part_num !== 'string' || !PART_NUM.test(a.part_num)) return fail('invalid_data', `allocations[${i}].part_num`);
    if (!isInt(a.color_id) || a.color_id < -1 || a.color_id > 99_999) return fail('invalid_data', `allocations[${i}].color_id`);
    if (!isInt(a.quantity) || a.quantity < 1 || a.quantity > BACKUP_LIMITS.quantity) return fail('invalid_data', `allocations[${i}].quantity`);
    const id = a.user_set_id.toLowerCase();
    const k = `${id}|${a.part_num}|${a.color_id}`;
    if (seenAlloc.has(k)) return fail('invalid_data', `allocations[${i}] duplicated`);
    seenAlloc.add(k);
    allocations.push({ user_set_id: id, part_num: a.part_num, color_id: a.color_id, quantity: a.quantity });
  }

  const exported = typeof raw.exported_at === 'string' && !Number.isNaN(Date.parse(raw.exported_at)) ? new Date(raw.exported_at).toISOString() : new Date(0).toISOString();
  return { ok: true, backup: { format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: exported, parts, sets, allocations } };
}
