import { fetchCanonMap, fetchRarities, fetchSetParts } from './lego-catalog';
import { freeInventory, planAllocation } from './lego-allocation';
import { addUserSet, assignSetParts } from './lego-user';
import { explainCandidate, DETECTIVE, type Explanation } from '../detective';
import type { LegoPartItem, UserLegoAllocation } from '../types';

/** The evidence behind one candidate: the set's parts against the pile, with how rare each part+color is. */
export async function loadEvidence(setNum: string, inventory: LegoPartItem[]): Promise<Explanation> {
  const parts = await fetchSetParts(setNum);
  const canon = await fetchCanonMap([...parts.map((p) => p.part_num), ...inventory.map((i) => i.part_num)]);
  const canonOf = (p: string) => canon.get(p) ?? p;
  const keys = [...new Set(parts.filter((p) => !p.is_spare).map((p) => `${canonOf(p.part_num)}|${p.color_id}`))]
    .map((k) => ({ part_num: k.slice(0, k.lastIndexOf('|')), color_id: Number(k.slice(k.lastIndexOf('|') + 1)) }));
  const rarity = await fetchRarities(keys);
  return explainCandidate(parts, inventory, canon, rarity, DETECTIVE.maxSets);
}

export interface ConfirmResult {
  copyId: string;
  /** Pieces reserved for the new copy. */
  reserved: number;
  /** The copy was added but reserving pieces failed (it can be done later from the set page). */
  reserveFailed: boolean;
}

/**
 * "It's mine": adds the set to the collection as an INCOMPLETE copy and reserves the free pieces that fit it. This is
 * the same sequence as "Add to my collection and assign pieces" on the set page (same planner, same server function),
 * so a piece is never reserved for two sets. Reservation failures do not undo the copy: the person can assign later.
 */
export async function confirmCandidate(
  telegramId: number, setNum: string, rawInventory: LegoPartItem[], allocations: UserLegoAllocation[],
): Promise<ConfirmResult> {
  const parts = await fetchSetParts(setNum);
  const canon = await fetchCanonMap([...parts.map((p) => p.part_num), ...rawInventory.map((i) => i.part_num)]);
  const copyId = await addUserSet(telegramId, { set_num: setNum, status: 'incomplete', price_paid: null, rrp: null, notes: null });
  try {
    const plan = planAllocation(parts, freeInventory(rawInventory, allocations, copyId), canon);
    if (plan.length === 0) return { copyId, reserved: 0, reserveFailed: false };
    await assignSetParts(telegramId, copyId, plan);
    return { copyId, reserved: plan.reduce((n, i) => n + i.quantity, 0), reserveFailed: false };
  } catch {
    return { copyId, reserved: 0, reserveFailed: true };
  }
}
