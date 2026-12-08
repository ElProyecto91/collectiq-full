import { getSupabase } from '@/lib/supabase';
import { isMissingTable, readLocalStates, resolveStates, writeLocalState, type CandidateRow } from '../candidate-states';
import type { CandidateState } from '../detective';

/** `db` = the user_lego_candidates table; `local` = this device only (the table has not been created yet). */
export type CandidateStoreMode = 'db' | 'local';
export interface CandidateStore {
  states: Map<string, CandidateState>;
  mode: CandidateStoreMode;
}

const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/**
 * What was decided about each candidate. Works before the table exists (falls back to this device); any OTHER failure
 * (network, permissions) is thrown, because silently showing a different state would be worse than an error.
 */
export async function loadCandidateStates(telegramId: number): Promise<CandidateStore> {
  const rows: CandidateRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase()
      .from('user_lego_candidates').select('telegram_user_id,set_num,state,updated_at')
      .eq('telegram_user_id', telegramId).order('set_num').range(from, from + 999);
    if (isMissingTable(error)) return { states: readLocalStates(storage(), telegramId), mode: 'local' };
    if (error) throw new Error(error.message);
    const page = (data ?? []) as CandidateRow[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return { states: resolveStates(rows, telegramId), mode: 'db' };
}

/** Saves a decision (null = back to an open candidate). Returns where it was stored. */
export async function saveCandidateState(
  telegramId: number, setNum: string, state: CandidateState | null, mode: CandidateStoreMode,
): Promise<CandidateStoreMode> {
  if (mode === 'db') {
    const db = getSupabase().from('user_lego_candidates');
    const { error } = state === null
      ? await db.delete().eq('telegram_user_id', telegramId).eq('set_num', setNum)
      : await db.upsert({ telegram_user_id: telegramId, set_num: setNum, state, updated_at: new Date().toISOString() }, { onConflict: 'telegram_user_id,set_num' });
    if (!error) return 'db';
    if (!isMissingTable(error)) throw new Error(error.message);
  }
  if (!writeLocalState(storage(), telegramId, setNum, state)) throw new Error('storage_unavailable');
  return 'local';
}
