/**
 * "Detective LEGO": which sets could a pile of loose pieces come from?
 *
 * Provenance is NOT completion. This never says "these pieces are from set X": it lists candidates and says how
 * much each is worth trusting, with the evidence one can open. The confidence level is a rule over two numbers,
 * not a probability (a probability would need real data to validate it; see the calibration note below).
 *
 * Pure functions, no network: the ranking comes from detectiveSetsStmt (SQL), the rest is decided here.
 *
 * ── Calibration note ───────────────────────────────────────────────────────────────────────────────────────────
 * The thresholds come from simulated piles with KNOWN sources over a synthetic catalog (6,000 sets, Zipf part
 * popularity, theme-specific parts, lookalike variants, alternate molds, 10-30% unrelated noise):
 *   high   (wpct >= 20% and >= 3 distinctive part+colors)                       100% of candidates were real (145)
 *   medium (wpct >= 10% and >= 3 distinctive, or wpct >= 20% and >= 1)           95% were real (100)
 *   low    (everything else the search returns)                                  1.5% were real (3,301)
 * high+medium found every true source that had at least 20% of its pieces in the pile. Below ~10% weighted coverage
 * nothing separated real sources from chance, whatever the number of distinctive pieces. A synthetic catalog is not
 * the real one, so these are starting values (kept in one place on purpose), not a guarantee.
 */
import type { DetectiveSet, LegoPartItem, LegoSetPart } from './types';

export const DETECTIVE = {
  /** A part+color is "distinctive" when at most this many sets contain it. */
  maxSets: 5,
  /** The search returns candidates with at least this many distinctive part+colors and pieces in common. */
  minDistinctive: 1,
  minCovered: 3,
  limit: 400,
  high: { wpct: 0.2, distinctive: 3 },
  mediumA: { wpct: 0.1, distinctive: 3 },
  mediumB: { wpct: 0.2, distinctive: 1 },
} as const;

export type EvidenceLevel = 'high' | 'medium' | 'low';
const RANK: Record<EvidenceLevel, number> = { low: 0, medium: 1, high: 2 };
export const EVIDENCE_LEVELS: readonly EvidenceLevel[] = ['high', 'medium', 'low'];

export function evidenceLevel(c: { wpct: number; distinctive: number }): EvidenceLevel {
  if (c.wpct >= DETECTIVE.high.wpct && c.distinctive >= DETECTIVE.high.distinctive) return 'high';
  if (
    (c.wpct >= DETECTIVE.mediumA.wpct && c.distinctive >= DETECTIVE.mediumA.distinctive) ||
    (c.wpct >= DETECTIVE.mediumB.wpct && c.distinctive >= DETECTIVE.mediumB.distinctive)
  ) return 'medium';
  return 'low';
}

export const meetsLevel = (level: EvidenceLevel, min: EvidenceLevel): boolean => RANK[level] >= RANK[min];

/** What the person decided about a candidate. No record = still an open candidate. */
export type CandidateState = 'kept' | 'dismissed';

export interface Candidate extends DetectiveSet {
  level: EvidenceLevel;
  state: CandidateState | null;
}

export interface Arranged {
  /** What to show: kept candidates first, then the open ones at or above the minimum level, in search order. */
  shown: Candidate[];
  /** Open candidates below the minimum level (not shown). */
  hiddenByLevel: number;
  /** Candidates the person dismissed (hidden unless asked for). */
  dismissed: number;
  /** Open candidates per level, to label the filter. */
  perLevel: Record<EvidenceLevel, number>;
}

/**
 * Decides what the list shows. Sets already in the collection are not candidates (they are known). A kept candidate
 * stays visible whatever its level (the person asked to follow it). Dismissed ones are out unless `showDismissed`.
 */
export function arrangeCandidates(
  found: DetectiveSet[],
  opts: { states: Map<string, CandidateState>; owned: Set<string>; minLevel: EvidenceLevel; showDismissed: boolean },
): Arranged {
  const perLevel: Record<EvidenceLevel, number> = { high: 0, medium: 0, low: 0 };
  const kept: Candidate[] = [];
  const open: Candidate[] = [];
  const dismissedList: Candidate[] = [];
  let hiddenByLevel = 0;
  for (const s of found) {
    if (opts.owned.has(s.set_num)) continue;
    const c: Candidate = { ...s, level: evidenceLevel(s), state: opts.states.get(s.set_num) ?? null };
    if (c.state === 'dismissed') { dismissedList.push(c); continue; }
    perLevel[c.level]++;
    if (c.state === 'kept') kept.push(c);
    else if (meetsLevel(c.level, opts.minLevel)) open.push(c);
    else hiddenByLevel++;
  }
  const byWpct = (a: Candidate, b: Candidate) => b.wpct - a.wpct;
  return {
    shown: [...kept.sort(byWpct), ...open, ...(opts.showDismissed ? dismissedList : [])],
    hiddenByLevel,
    dismissed: dismissedList.length,
    perLevel,
  };
}

// ── the evidence behind one candidate ──────────────────────────────────────────────────────────────────────────

export interface Rarity {
  weight: number;
  sets_count: number;
}

export interface EvidenceRow {
  key: string;
  /** A representative row of the group (name, color, image). */
  part: LegoSetPart;
  need: number;
  have: number;
  /** min(need, have): what counts towards the set. */
  covered: number;
  weight: number;
  /** How many sets contain this part+color (null when the rarity table has no row for it). */
  setsCount: number | null;
  distinctive: boolean;
  exclusive: boolean;
}

export interface Explanation {
  /** Present in the pile, rarest first. */
  found: EvidenceRow[];
  /** Subset of `found`: the part+colors few sets contain (the reason a candidate is worth looking at). */
  distinctiveFound: EvidenceRow[];
  /** Distinctive part+colors of the set that the pile does NOT have: the most telling absences first. */
  distinctiveMissing: EvidenceRow[];
  /** Everything the set has that the pile lacks. */
  missing: EvidenceRow[];
  /** The pile has MORE of a part+color than one copy of the set holds: it cannot all come from this one copy. */
  surplus: (EvidenceRow & { extra: number })[];
  totals: {
    covered: number;
    total: number;
    pct: number;
    wpct: number;
    matched: number;
    groups: number;
    distinctive: number;
    distinctiveInSet: number;
    exclusive: number;
    evidence: number;
  };
}

const gkey = (part: string, color: number) => `${part}|${color}`;

/**
 * Lays out why a set is (or is not) a good candidate for the pieces: per part+color (interchangeable molds merged,
 * spares ignored), how many the set needs, how many the pile has, how rare that part+color is. The totals follow the
 * same definitions as detectiveSetsStmt, so the card and the explanation always agree.
 */
export function explainCandidate(
  parts: LegoSetPart[],
  inventory: LegoPartItem[],
  canon: Map<string, string>,
  rarity: Map<string, Rarity>,
  maxSets: number = DETECTIVE.maxSets,
): Explanation {
  const canonOf = (p: string) => canon.get(p) ?? p;
  const have = new Map<string, number>();
  for (const it of inventory) {
    if (!(it.quantity > 0)) continue;
    const k = gkey(canonOf(it.part_num), it.color_id);
    have.set(k, (have.get(k) ?? 0) + it.quantity);
  }

  const groups = new Map<string, EvidenceRow>();
  for (const p of parts) {
    if (p.is_spare) continue;
    const k = gkey(canonOf(p.part_num), p.color_id);
    const g = groups.get(k);
    if (g) { g.need += p.quantity; continue; }
    const r = rarity.get(k);
    const setsCount = r ? r.sets_count : null;
    groups.set(k, {
      key: k, part: p, need: p.quantity, have: 0, covered: 0, weight: r?.weight ?? 0, setsCount,
      distinctive: setsCount !== null && setsCount <= maxSets, exclusive: setsCount === 1,
    });
  }

  let covered = 0, total = 0, wCov = 0, wNeed = 0, evidence = 0, matched = 0, distinctive = 0, distinctiveInSet = 0, exclusive = 0;
  const found: EvidenceRow[] = [], missing: EvidenceRow[] = [], distinctiveMissing: EvidenceRow[] = [], surplus: (EvidenceRow & { extra: number })[] = [];
  for (const g of groups.values()) {
    g.have = have.get(g.key) ?? 0;
    g.covered = Math.min(g.need, g.have);
    total += g.need; covered += g.covered; wNeed += g.need * g.weight; wCov += g.covered * g.weight;
    if (g.distinctive) distinctiveInSet++;
    if (g.have > 0) {
      matched++; found.push(g);
      if (g.distinctive) { distinctive++; evidence += g.weight * Math.min(1, g.have / g.need); }
      if (g.exclusive) exclusive++;
      if (g.have > g.need) surplus.push({ ...g, extra: g.have - g.need });
    } else {
      missing.push(g);
      if (g.distinctive) distinctiveMissing.push(g);
    }
  }
  const rarest = (a: EvidenceRow, b: EvidenceRow) => (a.setsCount ?? 1e9) - (b.setsCount ?? 1e9) || b.weight - a.weight || b.need - a.need || (a.key < b.key ? -1 : 1);
  found.sort(rarest);
  missing.sort((a, b) => b.weight - a.weight || b.need - a.need || (a.key < b.key ? -1 : 1));
  distinctiveMissing.sort(rarest);
  surplus.sort((a, b) => (b.distinctive ? 1 : 0) - (a.distinctive ? 1 : 0) || b.extra - a.extra || (a.key < b.key ? -1 : 1));

  return {
    found, distinctiveFound: found.filter((g) => g.distinctive), distinctiveMissing, missing, surplus,
    totals: {
      covered, total, pct: total ? covered / total : 0, wpct: wNeed > 0 ? Math.min(1, wCov / wNeed) : 0,
      matched, groups: groups.size, distinctive, distinctiveInSet, exclusive, evidence,
    },
  };
}
