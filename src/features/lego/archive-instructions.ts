/**
 * Fallback source of building instructions: the Internet Archive's collection of LEGO manuals.
 *
 * Used when the official list (Brickset, through the Worker) is not set up or has nothing for a set. Items are
 * named `lego-building-instructions-<number>` (newer uploads: `<number>-<name>-building-instructions`), and hold
 * the PDFs LEGO publishes, one per language for recent sets. The Archive's API is public and sends CORS headers,
 * so the app calls it directly: no Worker route, no key.
 *
 * Measured coverage (20 sample sets): good for retired sets from ~2007 to 2022, none before 2000, and the newest
 * sets can be missing. It is a community upload, so the UI says plainly that it is a copy.
 */
import { baseSetNum } from './instructions.ts';

const ARCHIVE = 'https://archive.org';
const TIMEOUT_MS = 12_000;

export interface ArchiveManual {
  /** Direct PDF address on archive.org. */
  url: string;
  fileName: string;
  /** Language code taken from the file name ("ES", "ESMX", "ZHSI"), null for LEGO's language-neutral originals. */
  langCode: string | null;
  /** Book number when the set has several (BK1, BK2, _01_), else null. */
  book: number | null;
  sizeMb: number | null;
}

/** `code` is "network" when archive.org could not be reached or took too long. */
export class ArchiveError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

interface ArchiveFile {
  name?: unknown;
  source?: unknown;
  format?: unknown;
  size?: unknown;
}

/** Reads language and book out of a LEGO PDF name. Numeric names ("6446845.pdf") are LEGO's neutral originals. */
export function parseFileName(fileName: string): { langCode: string | null; book: number | null } {
  const stem = fileName.replace(/\.pdf$/i, '');
  let langCode: string | null = null;
  const underscored = stem.match(/(?:^|_)([A-Z]{2,4})_BI(?:_|$)/); // 10271_DE_BI_Info_Booklet
  const dashed = stem.match(/\s-\s([A-Z]{2,4})$/); //                  21046_A_Digital Booklet - DE
  if (underscored) langCode = underscored[1];
  else if (dashed) langCode = dashed[1];
  const bk = stem.match(/BK(\d+)/i) ?? stem.match(/_(\d{2})_BI/); // 10305_DE_BI_BK2_..., 10497_02_BI_...
  return { langCode, book: bk ? parseInt(bk[1], 10) : null };
}

/** The PDFs of an archive.org item's metadata, as manuals. Empty when the item has none (or is dark). */
export function manualsFromMetadata(identifier: string, meta: unknown): ArchiveManual[] {
  const m = meta as { files?: unknown; is_dark?: unknown } | null;
  if (!m || m.is_dark || !Array.isArray(m.files)) return [];
  const pdfs = (m.files as ArchiveFile[]).filter(
    (f) => typeof f.name === 'string' && /\.pdf$/i.test(f.name) && !/_text\.pdf$/i.test(f.name),
  );
  // Originals are what LEGO published; derivatives are the Archive's own conversions (the only PDF of some old uploads).
  const originals = pdfs.filter((f) => f.source === 'original');
  const chosen = originals.length ? originals : pdfs;
  const out: ArchiveManual[] = chosen.map((f) => {
    const fileName = f.name as string;
    const bytes = Number(f.size);
    return {
      url: `${ARCHIVE}/download/${encodeURIComponent(identifier)}/${encodeURIComponent(fileName)}`,
      fileName,
      ...parseFileName(fileName),
      sizeMb: Number.isFinite(bytes) && bytes > 0 ? Math.max(1, Math.round(bytes / 1_048_576)) : null,
    };
  });
  return sortManuals(out);
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Language-coded files first (they are the small digital booklets), then LEGO's neutral originals; books in order. */
export function sortManuals(list: ArchiveManual[]): ArchiveManual[] {
  return [...list].sort((a, b) => {
    if ((a.langCode === null) !== (b.langCode === null)) return a.langCode === null ? 1 : -1;
    if (a.langCode !== b.langCode) return natural(a.langCode ?? '', b.langCode ?? '');
    if (a.book !== b.book) return (a.book ?? 0) - (b.book ?? 0);
    return natural(a.fileName, b.fileName);
  });
}

/** Does this language code belong to the interface language? ("es" -> ES, ESMX; "en" -> EN, ENGB). */
export function matchesLocale(langCode: string | null, locale: string): boolean {
  return langCode !== null && langCode.slice(0, 2).toLowerCase() === locale.slice(0, 2).toLowerCase();
}

/**
 * Manuals worth showing first for a locale: those in that language plus the neutral ones. Everything else is
 * "other languages". If nothing matches the language, the neutral ones alone would hide real options, so then
 * the caller shows all.
 */
export function splitByLocale(list: ArchiveManual[], locale: string): { primary: ArchiveManual[]; others: ArchiveManual[] } {
  const primary = list.filter((m) => m.langCode === null || matchesLocale(m.langCode, locale));
  const others = list.filter((m) => !primary.includes(m));
  return { primary, others };
}

/** Readable language name for a code from a file name, in the interface language. Falls back to the code. */
export function languageLabel(langCode: string, locale: string): string {
  const code = langCode.toUpperCase();
  const special: Record<string, string> = { ZHSI: 'zh-Hans', ZHTR: 'zh-Hant', ZHTW: 'zh-Hant', ZH: 'zh' };
  const tag = special[code] ?? (code.length === 4 ? `${code.slice(0, 2).toLowerCase()}-${code.slice(2)}` : code.toLowerCase());
  try {
    const names = new Intl.DisplayNames([locale], { type: 'language' });
    // an unknown language comes back as an ugly echo ("Xx (QQ)"): only trust the name when the base language exists
    const base = tag.split('-')[0];
    const baseName = names.of(base);
    if (!baseName || baseName.toLowerCase() === base) return code;
    const name = names.of(tag) ?? baseName;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    /* unknown tag or no Intl.DisplayNames: use the code */
  }
  return code;
}

async function getJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new ArchiveError('http');
    return await res.json();
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError('network');
  } finally {
    clearTimeout(timer);
  }
}

/** Set numbers are letters and digits only; anything else never reaches a URL or a search query. */
const SAFE_BASE = /^[A-Za-z0-9]{1,12}$/;

/**
 * The Archive's PDFs for a set ("75192-1" -> the item for 75192). First the predictable identifier, then a title
 * search for the uploads named differently. A search hit only counts if its title starts with the exact set
 * number: a loose match would hand someone another set's manual.
 */
export async function fetchArchiveManuals(setNum: string, fetchImpl: typeof fetch = (i, o) => fetch(i, o)): Promise<ArchiveManual[]> {
  const base = baseSetNum(setNum.trim());
  if (!SAFE_BASE.test(base)) return [];

  const direct = `lego-building-instructions-${base}`;
  const first = manualsFromMetadata(direct, await getJson(`${ARCHIVE}/metadata/${encodeURIComponent(direct)}`, fetchImpl));
  if (first.length) return first;

  const q = `title:("${base}") AND title:("building instructions")`;
  const search = (await getJson(
    `${ARCHIVE}/advancedsearch.php?q=${encodeURIComponent(q)}&fl%5B%5D=identifier&fl%5B%5D=title&rows=5&output=json`,
    fetchImpl,
  )) as { response?: { docs?: { identifier?: unknown; title?: unknown }[] } } | null;
  const startsWithSet = new RegExp(`^${base}\\s*-`, 'i');
  const hit = (search?.response?.docs ?? []).find(
    (d) => typeof d.identifier === 'string' && d.identifier !== direct && typeof d.title === 'string' && startsWithSet.test(d.title),
  );
  if (!hit) return [];
  const id = hit.identifier as string;
  return manualsFromMetadata(id, await getJson(`${ARCHIVE}/metadata/${encodeURIComponent(id)}`, fetchImpl));
}
