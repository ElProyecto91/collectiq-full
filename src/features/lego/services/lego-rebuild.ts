import { fetchCanonMap } from './lego-catalog';
import { freeInventory, planAllocation } from './lego-allocation';
import { addUserParts, assignSetParts, listAllocations, listUserParts, removeUserParts } from './lego-user';
import type { LegoPartItem, LegoSetPart } from '../types';

/**
 * Guided rebuild of one set copy. Every action reads the inventory and the reservations FRESH (a double tap, or a change
 * made on another screen, must not be planned against stale numbers) and then re-plans THIS copy's reservation with the
 * same planner as everywhere else: it only ever uses pieces nobody else has reserved, so a piece is never held by two
 * set copies. The server function keeps each quantity within what is free as a second guard.
 */
export interface RebuildCopy {
  id: string;
  set_num: string;
}

/** Re-plans the copy's reservation from the current inventory. Returns the pieces now reserved for the copy. */
async function replan(telegramId: number, copy: RebuildCopy, parts: LegoSetPart[]): Promise<number> {
  const [raw, allocs] = await Promise.all([listUserParts(telegramId), listAllocations(telegramId)]);
  const canon = await fetchCanonMap([...parts.map((p) => p.part_num), ...raw.map((i) => i.part_num)]);
  const plan = planAllocation(parts, freeInventory(raw, allocs, copy.id), canon);
  await assignSetParts(telegramId, copy.id, plan);
  return plan.reduce((n, i) => n + i.quantity, 0);
}

/** Reserves, for this copy, the free pieces that fit it (nothing is added to the inventory). */
export const reserveFree = (telegramId: number, copy: RebuildCopy, parts: LegoSetPart[]) => replan(telegramId, copy, parts);

/** "I found it": the pieces go into the inventory and the copy's reservation is re-planned to include them. */
export async function markFound(telegramId: number, copy: RebuildCopy, parts: LegoSetPart[], item: LegoPartItem): Promise<number> {
  await addUserParts(telegramId, [item]);
  return replan(telegramId, copy, parts);
}

/** Takes back a "found": the pieces leave the inventory and the reservation is re-planned without them. */
export async function undoFound(telegramId: number, copy: RebuildCopy, parts: LegoSetPart[], item: LegoPartItem): Promise<number> {
  await removeUserParts(telegramId, [item]);
  return replan(telegramId, copy, parts);
}
