import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, RefreshCw, Telescope } from 'lucide-react';
import { useI18n } from '@/i18n';
import { RoutePaths } from '@/config';
import { useUserStore } from '@/store';
import { LegoDetectiveEvidence } from '../components/LegoDetectiveEvidence';
import { LegoImage } from '../components/LegoImage';
import { inventorySig } from '../inventory-sig';
import { arrangeCandidates, DETECTIVE, type Candidate, type CandidateState, type EvidenceLevel } from '../detective';
import { fetchDetectiveSets } from '../services/lego-catalog';
import { freeInventory } from '../services/lego-allocation';
import { loadCandidateStates, saveCandidateState, type CandidateStore } from '../services/lego-candidates';
import { confirmCandidate } from '../services/lego-detective';
import { listAllocations, listUserParts, listUserSets } from '../services/lego-user';

type Shown = 'high' | 'medium' | 'low';
const SHOWN_STEP = 20;
// the minimum evidence level is the person's setting: remembered between visits (never required for the page to work)
const MIN_KEY = 'collectiq-detective-min';
const readMin = (): Shown => { try { const v = localStorage.getItem(MIN_KEY); return v === 'high' || v === 'low' || v === 'medium' ? v : 'medium'; } catch { return 'medium'; } };
const BADGE: Record<EvidenceLevel, string> = {
  high: 'bg-green-500/20 text-green-200 border-green-400/30',
  medium: 'bg-yellow-500/15 text-yellow-100 border-yellow-400/30',
  low: 'bg-white/5 text-white/50 border-white/10',
};

export function LegoDetectivePage() {
  const navigate = useNavigate();
  const { t, tr } = useI18n();
  const qc = useQueryClient();
  const tid = useUserStore((s) => s.telegramUser?.id);

  const [minLevel, setMinLevel] = useState<Shown>(readMin);
  const [onlyFree, setOnlyFree] = useState(true);
  const [showDismissed, setShowDismissed] = useState(false);
  const [limit, setLimit] = useState(SHOWN_STEP);
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const partsQuery = useQuery({ queryKey: ['user-lego-parts', tid], queryFn: () => listUserParts(tid!), enabled: tid != null });
  const allocsQuery = useQuery({ queryKey: ['user-lego-allocs', tid], queryFn: () => listAllocations(tid!), enabled: tid != null });
  const ownedQuery = useQuery({ queryKey: ['user-lego-sets', tid], queryFn: () => listUserSets(tid!), enabled: tid != null });
  const statesQuery = useQuery({ queryKey: ['lego-detective-states', tid], queryFn: () => loadCandidateStates(tid!), enabled: tid != null, staleTime: 5 * 60_000 });

  const rawInventory = partsQuery.data ?? [];
  const allocs = allocsQuery.data ?? [];
  // pieces reserved for sets already in the collection already have an origin: they are not evidence for another set
  const inventory = useMemo(() => (onlyFree ? freeInventory(rawInventory, allocs) : rawInventory), [onlyFree, rawInventory, allocs]);
  const sig = useMemo(() => inventorySig(inventory), [inventory]);
  const owned = useMemo(() => new Set((ownedQuery.data ?? []).map((c) => c.set_num)), [ownedQuery.data]);

  const searchQuery = useQuery({
    queryKey: ['lego-detective', sig],
    queryFn: () => fetchDetectiveSets({ inventory, maxSets: DETECTIVE.maxSets, minDistinctive: DETECTIVE.minDistinctive, minCovered: DETECTIVE.minCovered, limit: DETECTIVE.limit }),
    enabled: inventory.length > 0 && allocsQuery.isSuccess,
    staleTime: 10 * 60_000, // each search reads a lot of catalog rows: recalculate on demand
    gcTime: 30 * 60_000,
  });

  const store = statesQuery.data;
  const arranged = useMemo(
    () => arrangeCandidates(searchQuery.data ?? [], { states: store?.states ?? new Map(), owned, minLevel, showDismissed }),
    [searchQuery.data, store, owned, minLevel, showDismissed],
  );

  const setState = useMutation({
    mutationFn: async (v: { setNum: string; state: CandidateState | null }) => saveCandidateState(tid!, v.setNum, v.state, store?.mode ?? 'db'),
    onSuccess: (mode, v) => {
      setMsg(null);
      qc.setQueryData<CandidateStore>(['lego-detective-states', tid], (cur) => {
        const states = new Map(cur?.states ?? []);
        if (v.state === null) states.delete(v.setNum); else states.set(v.setNum, v.state);
        return { states, mode };
      });
    },
    onError: () => setMsg({ kind: 'error', text: t.lego.detSaveError }),
  });

  const confirm = useMutation({
    mutationFn: async (setNum: string) => {
      const r = await confirmCandidate(tid!, setNum, rawInventory, allocs);
      // it is a known set now: its follow/dismiss record is no longer needed
      await saveCandidateState(tid!, setNum, null, store?.mode ?? 'db').catch(() => undefined);
      return r;
    },
    onSuccess: (r) => {
      setConfirming(null); setOpen(null);
      setMsg({ kind: r.reserveFailed ? 'error' : 'ok', text: r.reserveFailed ? t.lego.detConfirmReserveFailed : r.reserved > 0 ? tr('lego.detConfirmDone', { count: r.reserved }) : t.lego.detConfirmNoParts });
      for (const k of ['user-lego-sets', 'user-lego-allocs', 'lego-detective-states']) qc.invalidateQueries({ queryKey: [k, tid] });
    },
    onError: (e) => { setConfirming(null); setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); },
  });

  const chooseMin = (v: Shown) => {
    setMinLevel(v); setLimit(SHOWN_STEP);
    try { localStorage.setItem(MIN_KEY, v); } catch { /* storage blocked: the choice just lasts this visit */ }
  };
  const chip = (active: boolean) => `rounded-full px-3 py-1 text-xs border ${active ? 'border-red-400 bg-red-500/20' : 'border-white/10 bg-white/5'}`;
  const errMsg = (searchQuery.error as Error | null)?.message ?? '';
  const needsImport = /no such table|no such column/i.test(errMsg);
  const shown = arranged.shown;
  const stateLabel = (c: Candidate) => (c.state === 'kept' ? t.lego.detStateKept : c.state === 'dismissed' ? t.lego.detStateDismissed : null);
  const counts = { high: arranged.perLevel.high, medium: arranged.perLevel.high + arranged.perLevel.medium, low: arranged.perLevel.high + arranged.perLevel.medium + arranged.perLevel.low };

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white pb-24">
      <div className="px-4 pt-5 pb-3 flex items-center gap-3">
        <button onClick={() => navigate(RoutePaths.LegoHome)} aria-label={t.lego.back}
          className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center"><ArrowLeft className="w-4 h-4" /></button>
        <div>
          <h1 className="text-lg font-black flex items-center gap-2"><Telescope className="w-5 h-5 text-red-300" />{t.lego.detTitle}</h1>
          <p className="text-xs text-white/50">{t.lego.detDesc}</p>
        </div>
      </div>

      <div className="px-4 space-y-4">
        {tid == null && <p className="text-sm text-white/60">{t.lego.needLogin}</p>}
        <p className="text-[11px] text-white/45 rounded-xl bg-white/[0.04] border border-white/8 p-3">{t.lego.detHonesty}</p>
        {partsQuery.isLoading && <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-white/40" /></div>}
        {partsQuery.isError && <p className="text-sm text-white/60">{t.lego.loadError}</p>}

        {partsQuery.isSuccess && rawInventory.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-white/60">{t.lego.needInventory}</p>
            <button onClick={() => navigate(RoutePaths.LegoParts)} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold">{t.lego.goToParts}</button>
          </div>)}

        {rawInventory.length > 0 && (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.lego.detTitle}>
                <button role="radio" aria-checked={minLevel === 'high'} className={chip(minLevel === 'high')} onClick={() => chooseMin('high')}>{tr('lego.detFilterHigh', { count: counts.high })}</button>
                <button role="radio" aria-checked={minLevel === 'medium'} className={chip(minLevel === 'medium')} onClick={() => chooseMin('medium')}>{tr('lego.detFilterMedium', { count: counts.medium })}</button>
                <button role="radio" aria-checked={minLevel === 'low'} className={chip(minLevel === 'low')} onClick={() => chooseMin('low')}>{tr('lego.detFilterAll', { count: counts.low })}</button>
              </div>
              {allocs.length > 0 && (
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.lego.onlyFree}>
                  <button role="radio" aria-checked={onlyFree} className={chip(onlyFree)} onClick={() => { setOnlyFree(true); setLimit(SHOWN_STEP); }}>{t.lego.onlyFree}</button>
                  <button role="radio" aria-checked={!onlyFree} className={chip(!onlyFree)} onClick={() => { setOnlyFree(false); setLimit(SHOWN_STEP); }}>{t.lego.allPieces}</button>
                </div>)}
              {allocs.length > 0 && onlyFree && <p className="text-[11px] text-white/35">{t.lego.detPileOnly}</p>}
              <p className="text-[11px] text-white/35">{t.lego.detLevelsHelp}</p>
            </div>

            <div className="flex items-center justify-between text-xs text-white/50 min-h-5">
              <span>{searchQuery.data ? tr('lego.rankingResults', { count: shown.length }) : ''}</span>
              <button onClick={() => searchQuery.refetch()} disabled={searchQuery.isFetching} className="flex items-center gap-1 text-red-300 disabled:opacity-40">
                <RefreshCw className={`w-3 h-3 ${searchQuery.isFetching ? 'animate-spin' : ''}`} />{t.lego.detRecalc}
              </button>
            </div>

            {msg && <p className={`text-xs ${msg.kind === 'ok' ? 'text-green-300' : 'text-yellow-200/90'}`} role={msg.kind === 'ok' ? 'status' : 'alert'}>{msg.text}</p>}
            {store?.mode === 'local' && <p className="text-[11px] text-white/40">{t.lego.detLocalNote}</p>}
            {(searchQuery.isLoading || statesQuery.isLoading) && <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-white/40" /></div>}
            {searchQuery.isError && (
              <div className="space-y-2">
                <p className="text-sm text-white/60">{needsImport ? t.lego.rankingNeedsImport : t.lego.loadError}</p>
                <p className="text-[11px] text-white/30 break-words">{errMsg}</p>
              </div>)}
            {statesQuery.isError && <p className="text-xs text-yellow-200/90" role="alert">{t.lego.detSaveError}</p>}
            {((searchQuery.isSuccess && statesQuery.isSuccess) || (inventory.length === 0 && allocsQuery.isSuccess)) && shown.length === 0 && <p className="text-sm text-white/50">{t.lego.detNone}</p>}
            {arranged.hiddenByLevel > 0 && minLevel !== 'low' && <p className="text-[11px] text-white/35">{tr('lego.detHiddenLow', { count: arranged.hiddenByLevel })}</p>}

            <ul className="space-y-3">
              {shown.slice(0, limit).map((c) => (
                <li key={c.set_num} className={`bg-white/[0.04] border rounded-2xl p-3 ${c.state === 'dismissed' ? 'border-white/5 opacity-60' : 'border-white/8'}`}>
                  <div className="flex gap-3">
                    <LegoImage src={c.img_url} alt={c.name} className="w-20 h-20 rounded-xl shrink-0" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[11px] text-red-300 font-semibold">{c.set_num}{c.year ? ` · ${c.year}` : ''}</p>
                      <p className="text-sm font-bold leading-tight line-clamp-2">{c.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] font-bold rounded-full border px-2 py-0.5 ${BADGE[c.level]}`} data-level={c.level}>{t.lego[`detLevel_${c.level}` as 'detLevel_high']}</span>
                        {stateLabel(c) && <span className="text-[10px] rounded-full bg-white/10 px-2 py-0.5 text-white/70">{stateLabel(c)}</span>}
                      </div>
                      <p className="text-[11px] text-white/55">{tr('lego.detRareFound', { count: c.distinctive })} · {tr('lego.detCoverage', { pct: Math.round(c.wpct * 100) })}</p>
                      <p className="text-[10px] text-white/35">{tr('lego.rankingCovered', { covered: c.covered, total: c.total })}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 mt-3">
                    <button onClick={() => setOpen(open === c.set_num ? null : c.set_num)} aria-expanded={open === c.set_num} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold">
                      {open === c.set_num ? t.lego.detHideEvidence : t.lego.detShowEvidence}
                    </button>
                    {c.state === 'dismissed' ? (
                      <button disabled={setState.isPending} onClick={() => setState.mutate({ setNum: c.set_num, state: null })} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold">{t.lego.detRestore}</button>
                    ) : (
                      <>
                        <button disabled={setState.isPending} onClick={() => setState.mutate({ setNum: c.set_num, state: c.state === 'kept' ? null : 'kept' })} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold">
                          {c.state === 'kept' ? t.lego.detUnfollow : t.lego.detFollow}
                        </button>
                        <button disabled={setState.isPending} onClick={() => setState.mutate({ setNum: c.set_num, state: 'dismissed' })} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold">{t.lego.detDismiss}</button>
                        <button onClick={() => setConfirming(confirming === c.set_num ? null : c.set_num)} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold">{t.lego.detConfirm}</button>
                      </>)}
                  </div>

                  {confirming === c.set_num && (
                    <div className="mt-3 space-y-2 rounded-xl bg-white/[0.05] border border-white/10 p-3">
                      <p className="text-xs text-white/70">{t.lego.detConfirmHelp}</p>
                      <div className="flex gap-2">
                        <button onClick={() => setConfirming(null)} className="flex-1 rounded-xl bg-white/10 py-2 text-xs">{t.lego.cancel}</button>
                        <button disabled={confirm.isPending} onClick={() => confirm.mutate(c.set_num)} className="flex-1 rounded-xl bg-red-600 py-2 text-xs font-bold flex items-center justify-center gap-2">
                          {confirm.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{t.lego.confirm}
                        </button>
                      </div>
                    </div>)}

                  {open === c.set_num && <LegoDetectiveEvidence setNum={c.set_num} inventory={inventory} />}
                </li>))}
            </ul>
            {shown.length > limit && <button onClick={() => setLimit((l) => l + SHOWN_STEP)} className="w-full rounded-xl bg-white/10 py-2 text-sm">{t.lego.showMore}</button>}
            {arranged.dismissed > 0 && (
              <button onClick={() => setShowDismissed((v) => !v)} className="text-xs font-semibold text-white/50 underline underline-offset-2">
                {showDismissed ? t.lego.detHideDismissed : tr('lego.detShowDismissed', { count: arranged.dismissed })}
              </button>)}
          </>)}

        <p className="text-[11px] text-white/30 pt-4">
          <a href="https://rebrickable.com" target="_blank" rel="noopener noreferrer" className="underline">{t.lego.attribution}</a>
        </p>
      </div>
    </div>
  );
}
