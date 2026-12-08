/**
 * Pure helpers for what the person decided about Detective candidates (kept / dismissed): reading rows that may come
 * from several household members, recognising "the table does not exist yet", and the on-device fallback store.
 */
import type { CandidateState } from './detective';

export interface CandidateRow {
  telegram_user_id: number | string;
  set_num: string;
  state: string;
  updated_at?: string | null;
}

const isState = (s: unknown): s is CandidateState => s === 'kept' || s === 'dismissed';

/**
 * One state per set. Rows come from the whole household; the person's own decision wins, otherwise the most recent
 * one from a member. Rows with an unknown state are ignored.
 */
export function resolveStates(rows: CandidateRow[], me: number): Map<string, CandidateState> {
  const best = new Map<string, { state: CandidateState; mine: boolean; at: string }>();
  for (const r of rows) {
    if (!isState(r.state) || typeof r.set_num !== 'string') continue;
    const mine = Number(r.telegram_user_id) === me;
    const at = r.updated_at ?? '';
    const cur = best.get(r.set_num);
    if (!cur || (mine && !cur.mine) || (mine === cur.mine && at > cur.at)) best.set(r.set_num, { state: r.state, mine, at });
  }
  return new Map([...best].map(([k, v]) => [k, v.state]));
}

/** PostgREST / Postgres answer for a table that has not been created yet. Anything else is a real failure. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST205' || error.code === '42P01' || /could not find the table|relation .* does not exist/i.test(error.message ?? '');
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export const localKey = (tid: number) => `collectiq-detective-${tid}`;

export function readLocalStates(storage: Store | null, tid: number): Map<string, CandidateState> {
  const out = new Map<string, CandidateState>();
  try {
    const raw = storage?.getItem(localKey(tid));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [set, state] of Object.entries(parsed as Record<string, unknown>)) if (isState(state)) out.set(set, state);
    }
  } catch { /* unreadable or blocked storage: start empty */ }
  return out;
}

/** Stores one decision (null forgets it). Returns false when the storage is unavailable. */
export function writeLocalState(storage: Store | null, tid: number, setNum: string, state: CandidateState | null): boolean {
  try {
    if (!storage) return false;
    const all = readLocalStates(storage, tid);
    if (state === null) all.delete(setNum); else all.set(setNum, state);
    storage.setItem(localKey(tid), JSON.stringify(Object.fromEntries(all)));
    return true;
  } catch { return false; }
}
