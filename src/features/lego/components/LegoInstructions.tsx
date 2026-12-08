import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { instructionLinks } from '../instructions';
import { InstructionsError, fetchManuals } from '../services/lego-instructions';
import { fetchArchiveManuals, languageLabel, splitByLocale, type ArchiveManual } from '../archive-instructions';

/**
 * Building instructions of a set: how many official manuals exist and which one to open (a big set has
 * several books, and a set can have several versions). When that list is not available (key not set up, service
 * down) or has nothing for the set, it looks for copies in the Internet Archive; the two pages that list the
 * manuals stay as a way out.
 */
export function LegoInstructions({ setNum }: { setNum: string }) {
  const { t, tr, locale } = useI18n();
  const [showOthers, setShowOthers] = useState(false);
  const q = useQuery({
    queryKey: ['lego-instructions', setNum],
    queryFn: () => fetchManuals(setNum),
    staleTime: 24 * 60 * 60_000,
    retry: false,
  });
  const manuals = q.data ?? [];
  const notConfigured = q.error instanceof InstructionsError && q.error.code === 'not_configured';
  const links = instructionLinks(setNum);

  // Fallback: only once the official list is settled and gave nothing (never competes with it)
  const needArchive = !q.isLoading && manuals.length === 0;
  const archive = useQuery({
    queryKey: ['lego-instructions-archive', setNum],
    queryFn: () => fetchArchiveManuals(setNum),
    enabled: needArchive,
    staleTime: 24 * 60 * 60_000,
    retry: false,
  });
  const copies = archive.data ?? [];
  const { primary, others } = splitByLocale(copies, locale);
  // if nothing matches the language there is nothing to "prefer": show every option
  const visibleCopies = showOthers || primary.every((m) => m.langCode === null) ? copies : primary;
  const hiddenCount = copies.length - visibleCopies.length;
  const hasCopies = needArchive && archive.isSuccess && copies.length > 0;
  const archiveBusy = needArchive && archive.isLoading;
  const neutralTotal = copies.filter((m) => m.langCode === null).length;
  const copyTitle = (m: ArchiveManual): string => {
    const book = m.book ? tr('lego.manualBook', { n: m.book }) : '';
    if (m.langCode) return [languageLabel(m.langCode, locale), book].filter(Boolean).join(' · ');
    const idx = copies.filter((c) => c.langCode === null).indexOf(m) + 1;
    return [t.lego.manualsOriginal, book || (neutralTotal > 1 ? String(idx) : '')].filter(Boolean).join(' · ');
  };

  return (
    <section className="bg-white/[0.04] border border-white/8 rounded-2xl p-4 space-y-3">
      <h2 className="text-sm font-bold flex items-center gap-2">
        <BookOpen className="w-4 h-4 text-red-300" />{t.lego.instructions}
        {q.isSuccess && manuals.length > 0 && (
          <span className="ml-auto rounded-full bg-red-500/20 text-red-200 text-[11px] font-bold px-2 py-0.5">
            {tr(manuals.length === 1 ? 'lego.manualsOne' : 'lego.manualsMany', { count: manuals.length })}
          </span>)}
      </h2>

      {q.isLoading && <p className="text-xs text-white/50 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />{t.lego.manualsLoading}</p>}

      {q.isSuccess && manuals.length > 0 && (
        <>
          <p className="text-xs text-white/60">{t.lego.manualsPick}</p>
          <ul className="space-y-2">
            {manuals.map((m, i) => (
              <li key={m.url}>
                <a href={m.url} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-xl bg-white/[0.06] border border-white/10 p-3 active:scale-[0.99] transition-transform">
                  <FileText className="w-6 h-6 text-red-300 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-xs font-semibold leading-snug break-words">{m.title || tr('lego.manualN', { n: i + 1 })}</span>
                    <span className="block text-[10px] text-white/40 mt-0.5">PDF · LEGO</span>
                  </span>
                  <span className="shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold">{t.lego.manualOpen}</span>
                </a>
              </li>))}
          </ul>
          <p className="text-[11px] text-white/40">{t.lego.manualsHelp}</p>
        </>)}

      {/* the official list says nothing (or is off): say so unless the Archive has copies to show instead */}
      {!hasCopies && !archiveBusy && q.isSuccess && manuals.length === 0 && <p className="text-xs text-white/60">{t.lego.manualsNone}</p>}
      {!hasCopies && !archiveBusy && q.isError && <p className="text-xs text-white/50">{notConfigured ? t.lego.manualsNotConfigured : t.lego.manualsError}</p>}

      {archiveBusy && <p className="text-xs text-white/50 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />{t.lego.manualsArchiveLoading}</p>}
      {needArchive && archive.isError && <p className="text-xs text-white/40">{t.lego.manualsArchiveError}</p>}

      {hasCopies && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-white/80">{t.lego.manualsArchiveTitle}
            <span className="ml-2 rounded-full bg-white/10 text-white/70 text-[11px] font-bold px-2 py-0.5">
              {tr(copies.length === 1 ? 'lego.manualsOne' : 'lego.manualsMany', { count: copies.length })}
            </span>
          </p>
          <ul className="space-y-2">
            {visibleCopies.map((m) => (
              <li key={m.url}>
                <a href={m.url} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-xl bg-white/[0.06] border border-white/10 p-3 active:scale-[0.99] transition-transform">
                  <FileText className="w-6 h-6 text-red-300 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-xs font-semibold leading-snug break-words">{copyTitle(m)}</span>
                    <span className="block text-[10px] text-white/40 mt-0.5">{t.lego.manualsSourceArchive}{m.sizeMb ? ` · ${m.sizeMb} MB` : ''}</span>
                  </span>
                  <span className="shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold">{t.lego.manualOpen}</span>
                </a>
              </li>))}
          </ul>
          {others.length > 0 && hiddenCount > 0 && (
            <button type="button" onClick={() => setShowOthers(true)} className="text-xs font-semibold text-red-300 underline underline-offset-2">
              {tr('lego.manualsOtherLangs', { count: hiddenCount })}
            </button>)}
          {showOthers && others.length > 0 && (
            <button type="button" onClick={() => setShowOthers(false)} className="text-xs font-semibold text-white/50 underline underline-offset-2">
              {t.lego.manualsFewerLangs}
            </button>)}
          <p className="text-[11px] text-white/40">{t.lego.manualsArchiveNote}</p>
        </div>)}

      {/* the pages that list them: always there as a way out */}
      {!q.isLoading && !(q.isSuccess && manuals.length > 0) && (
        <div className="flex flex-col gap-2">
          {links.map((l) => (
            <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-sm font-semibold active:scale-[0.99] transition-transform">
              <span>{l.key === 'rebrickable' ? t.lego.instructionsRebrickable : t.lego.instructionsLego}</span>
              <ExternalLink className="w-4 h-4 text-white/50 shrink-0" />
            </a>))}
          <p className="text-[11px] text-white/40">{t.lego.instructionsNote}</p>
        </div>)}
    </section>
  );
}
