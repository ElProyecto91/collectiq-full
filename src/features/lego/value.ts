import type { LegoPrice } from './price-core';
import type { LegoPartItem, LegoSetStatus, UserLegoAllocation } from './types';
import { freeInventory } from './services/lego-allocation.ts';

/**
 * The one orientative unit price of a row, in euros: the used price when there is one (what loose pieces really
 * sell for), otherwise the new price. `basis` is 'stock' when it comes from current offers instead of recent sales.
 */
export function unitPrice(p: LegoPrice | undefined): { price: number | null; basis: 'sold' | 'stock' | null } {
  if (!p || p.status !== 'ok') return { price: null, basis: null };
  if (p.used_avg != null) return { price: p.used_avg, basis: p.used_basis };
  if (p.new_avg != null) return { price: p.new_avg, basis: p.new_basis };
  return { price: null, basis: null };
}

export interface ValueTotals {
  total: number;
  /** How many rows have a price / how many rows there are. */
  priced: number;
  count: number;
}

/**
 * Total value of a list of owned things: quantity x unit price. Rows without a price add nothing and are
 * reported in `priced` / `count`, so the total is always shown as "based on N of M".
 */
export function totals(entries: { qty: number; price: LegoPrice | undefined }[]): ValueTotals {
  let total = 0, priced = 0;
  for (const e of entries) {
    const { price } = unitPrice(e.price);
    if (price == null) continue;
    priced++;
    total += e.qty * price;
  }
  return { total, priced, count: entries.length };
}

export interface OwnedValue extends ValueTotals {
  /** Loose parts that no set copy has reserved. */
  freeParts: ValueTotals;
  /** Sealed and open-complete copies, valued at the set's own price. */
  completeSets: ValueTotals;
  /** Incomplete copies, valued by the parts reserved for each. */
  incompleteSets: ValueTotals;
}

/**
 * Total value of everything owned WITHOUT counting a piece twice. A physical piece is in exactly one bucket:
 *  - sealed / open-complete copy: the set's price. The pieces reserved for that copy are inside it, so they are not
 *    valued again as loose parts.
 *  - incomplete copy: only the pieces reserved for it (the set is not whole, so the full set price would overstate).
 *    A copy with nothing reserved counts as one unpriced row, so the "N of M" shows it is not valued yet.
 *  - everything else in the inventory: loose parts, at their free quantity (owned minus reserved).
 * Rows without a price add nothing and are reported in `priced` / `count`, as in `totals`.
 */
export function ownedValue(input: {
  parts: LegoPartItem[];
  allocations: UserLegoAllocation[];
  sets: { id: string; set_num: string; status: LegoSetStatus }[];
  partPrice: (partNum: string, colorId: number) => LegoPrice | undefined;
  setPrice: (setNum: string) => LegoPrice | undefined;
}): OwnedValue {
  const { parts, allocations, sets, partPrice, setPrice } = input;

  const free = totals(freeInventory(parts, allocations).map((p) => ({ qty: p.quantity, price: partPrice(p.part_num, p.color_id) })));

  const complete = totals(sets.filter((s) => s.status !== 'incomplete').map((s) => ({ qty: 1, price: setPrice(s.set_num) })));

  const incompleteEntries: { qty: number; price: LegoPrice | undefined }[] = [];
  for (const s of sets) {
    if (s.status !== 'incomplete') continue;
    const mine = allocations.filter((a) => a.user_set_id === s.id && a.quantity > 0);
    if (!mine.length) incompleteEntries.push({ qty: 1, price: undefined });
    else for (const a of mine) incompleteEntries.push({ qty: a.quantity, price: partPrice(a.part_num, a.color_id) });
  }
  const incomplete = totals(incompleteEntries);

  return {
    total: free.total + complete.total + incomplete.total,
    priced: free.priced + complete.priced + incomplete.priced,
    count: free.count + complete.count + incomplete.count,
    freeParts: free, completeSets: complete, incompleteSets: incomplete,
  };
}

/** "12,34 €" / "€12.34": always euros, up to 3 decimals for cents-sized pieces. */
export function formatEuro(v: number, locale: string): string {
  const tiny = Math.abs(v) < 1 && v !== 0;
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-GB', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: tiny ? 3 : 2,
  }).format(v);
}
