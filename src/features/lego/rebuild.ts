/**
 * Guided rebuild of an incomplete set: what to look for next, grouped the way pieces are physically sorted (by color),
 * and what the missing pieces would cost. Pure functions, no network.
 *
 * "Missing" always means missing from the pieces RESERVED for that copy (computePending), so a piece found and
 * reserved for this copy can never also count for another set.
 */
import type { PendingRow } from './services/lego-allocation';

export interface ColorGroup {
  colorId: number;
  colorName: string;
  colorRgb: string | null;
  isTrans: boolean;
  /** Pieces still missing in this color. */
  missing: number;
  rows: PendingRow[];
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Missing pieces grouped by color: the color with most pieces to find first (the biggest step forward), rows inside
 * a color by how many are missing, then part number. Ties are broken by name so the order never jumps around.
 */
export function groupByColor(rows: PendingRow[]): ColorGroup[] {
  const groups = new Map<number, ColorGroup>();
  for (const r of rows) {
    if (r.missing <= 0) continue;
    const g = groups.get(r.part.color_id) ?? {
      colorId: r.part.color_id, colorName: r.part.color_name, colorRgb: r.part.color_rgb, isTrans: r.part.color_is_trans, missing: 0, rows: [],
    };
    g.missing += r.missing;
    g.rows.push(r);
    groups.set(r.part.color_id, g);
  }
  const out = [...groups.values()];
  for (const g of out) g.rows.sort((a, b) => b.missing - a.missing || byName(a.part.part_num, b.part.part_num));
  return out.sort((a, b) => b.missing - a.missing || byName(a.colorName, b.colorName) || a.colorId - b.colorId);
}

/**
 * The piece to look for now: the first row of the first color group, skipping rows the person postponed. When
 * everything left was postponed it starts over with the first one (a skip never hides a piece for good).
 */
export function pickNext(groups: ColorGroup[], skipped: ReadonlySet<string>): PendingRow | null {
  const flat = groups.flatMap((g) => g.rows);
  return flat.find((r) => !skipped.has(r.key)) ?? flat[0] ?? null;
}

export interface MissingCost {
  /** Euros for the rows that have a price. */
  total: number;
  /** Rows with a price / rows missing. */
  priced: number;
  count: number;
  /** Pieces missing in total, and in the rows that have a price. */
  pieces: number;
  pricedPieces: number;
}

/** What the missing pieces would cost: missing x unit price per row; rows without a price add nothing and are counted. */
export function missingCost(rows: PendingRow[], unitPrice: (row: PendingRow) => number | null): MissingCost {
  let total = 0, priced = 0, count = 0, pieces = 0, pricedPieces = 0;
  for (const r of rows) {
    if (r.missing <= 0) continue;
    count++; pieces += r.missing;
    const p = unitPrice(r);
    if (p == null || !Number.isFinite(p)) continue;
    priced++; pricedPieces += r.missing; total += p * r.missing;
  }
  return { total, priced, count, pieces, pricedPieces };
}

/** How many pieces of a row to mark as found: whole numbers from 1 up to what is missing. */
export function clampFound(row: Pick<PendingRow, 'missing'>, wanted: number): number {
  const n = Math.floor(Number.isFinite(wanted) ? wanted : 1);
  return Math.max(1, Math.min(row.missing, n));
}
