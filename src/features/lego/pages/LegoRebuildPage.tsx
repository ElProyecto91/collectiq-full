import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Loader2, SkipForward, Undo2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { RoutePaths } from '@/config';
import { useUserStore } from '@/store';
import { LegoImage } from '../components/LegoImage';
import { LegoPctBar } from '../components/LegoPctBar';
import { LegoValueCard } from '../components/LegoValueCard';
import { clampFound, groupByColor, missingCost, pickNext } from '../rebuild';
import { computePending, freeInventory, planAllocation, type PendingRow } from '../services/lego-allocation';
import { fetchCanonMap, fetchSet, fetchSetParts } from '../services/lego-catalog';
import { priceKey, type PriceRequest } from '../services/lego-prices';
import { markFound, reserveFree, undoFound } from '../services/lego-rebuild';
import { listAllocations, listUserParts, listUserSets, updateUserSet } from '../services/lego-user';
import { useColorName } from '../use-color-name';
import { useLegoPrices } from '../use-lego-prices';
import { unitPrice } from '../value';
import type { LegoPartItem } from '../types';

type Msg = { kind: 'ok' | 'error'; text: string };

/**
 * Guided rebuild of an incomplete set copy: what to look for next, grouped by color like a sorting session, with a
 * quick "found" that puts the pieces in the inventory AND reserves them for this copy (so they cannot count for another
 * set), an undo, and what the missing pieces would cost. Missing = missing from what is RESERVED for this copy.
 */
export function LegoRebuildPage() {
  const navigate = useNavigate();
  const { t, tr } = useI18n();
  const cn = useColorName();
  const qc = useQueryClient();
  const { copyId } = useParams();
  const tid = useUserStore((s) => s.telegramUser?.id);

  const setsQuery = useQuery({ queryKey: ['user-lego-sets', tid], queryFn: () => listUserSets(tid!), enabled: tid != null });
  const copy = useMemo(() => (setsQuery.data ?? []).find((c) => c.id === copyId) ?? null, [setsQuery.data, copyId]);
  const setNum = copy?.set_num ?? '';
  const setQuery = useQuery({ queryKey: ['lego-set', setNum], queryFn: () => fetchSet(setNum), enabled: !!setNum });
  const partsQuery = useQuery({ queryKey: ['lego-set-parts', setNum], queryFn: () => fetchSetParts(setNum), enabled: !!setNum, staleTime: Infinity });
  const invQuery = useQuery({ queryKey: ['user-lego-parts', tid], queryFn: () => listUserParts(tid!), enabled: tid != null });
  const allocsQuery = useQuery({ queryKey: ['user-lego-allocs', tid], queryFn: () => listAllocations(tid!), enabled: tid != null });

  const parts = partsQuery.data;
  const rawInventory = invQuery.data ?? [];
  const allocs = allocsQuery.data ?? [];
  const partNums = useMemo(() => [...new Set([...(parts ?? []).map((p) => p.part_num), ...rawInventory.map((i) => i.part_num), ...allocs.map((a) => a.part_num)])].sort(), [parts, rawInventory, allocs]);
  const canonQuery = useQuery({
    queryKey: ['lego-canon', partNums.join(',')], queryFn: () => fetchCanonMap(partNums),
    enabled: !!parts && invQuery.isSuccess && allocsQuery.isSuccess, staleTime: Infinity,
  });
  const canon = canonQuery.data;

  const pending = useMemo(() => {
    if (!copy || !parts || !canon) return null;
    return computePending(parts, allocs.filter((a) => a.user_set_id === copy.id), canon);
  }, [copy, parts, canon, allocs]);
  const groups = useMemo(() => groupByColor(pending?.rows ?? []), [pending]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const next = useMemo(() => pickNext(groups, skipped), [groups, skipped]);

  // free pieces that would fit but are not reserved yet (e.g. added to the inventory before this copy existed)
  const reservable = useMemo(() => {
    if (!copy || !parts || !canon || !pending) return 0;
    const plan = planAllocation(parts, freeInventory(rawInventory, allocs, copy.id), canon);
    return Math.max(0, plan.reduce((n, i) => n + i.quantity, 0) - pending.assigned);
  }, [copy, parts, canon, pending, rawInventory, allocs]);

  // what the missing pieces would cost: prices already saved; fetching the rest is the person's call (it uses the daily quota)
  const [fetchPrices, setFetchPrices] = useState(false);
  const requests = useMemo<PriceRequest[]>(() => (pending?.rows ?? []).map((r) => ({ kind: 'part', num: r.part.part_num, color_id: r.part.color_id })), [pending]);
  const pricing = useLegoPrices(requests, fetchPrices);
  const cost = useMemo(
    () => missingCost(pending?.rows ?? [], (r) => unitPrice(pricing.prices.get(priceKey('part', r.part.part_num, r.part.color_id))).price),
    [pending, pricing.prices],
  );

  const [msg, setMsg] = useState<Msg | null>(null);
  const [last, setLast] = useState<{ item: LegoPartItem } | null>(null);
  const refresh = () => Promise.all(['user-lego-parts', 'user-lego-allocs', 'user-lego-sets'].map((k) => qc.invalidateQueries({ queryKey: [k, tid] })));
  const fail = () => setMsg({ kind: 'error', text: t.lego.rebError });
  const ctx = () => ({ copy: { id: copy!.id, set_num: copy!.set_num }, parts: parts! });

  const found = useMutation({
    mutationFn: async (v: { row: PendingRow; qty: number }) => {
      const item: LegoPartItem = { part_num: v.row.part.part_num, color_id: v.row.part.color_id, quantity: clampFound(v.row, v.qty) };
      await markFound(tid!, ctx().copy, ctx().parts, item);
      return { item, row: v.row };
    },
    onSuccess: async ({ item, row }) => {
      await refresh(); // show the result only once the numbers on screen are the new ones
      setLast({ item });
      setMsg({ kind: 'ok', text: tr('lego.rebFoundDone', { count: item.quantity, part: row.part.part_num, color: cn(row.part.color_name) }) });
    },
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: async () => { await undoFound(tid!, ctx().copy, ctx().parts, last!.item); },
    onSuccess: async () => { await refresh(); setLast(null); setMsg({ kind: 'ok', text: t.lego.rebUndone }); },
    onError: fail,
  });
  const reserve = useMutation({
    mutationFn: async () => reserveFree(tid!, ctx().copy, ctx().parts),
    onSuccess: async (n) => { await refresh(); setLast(null); setMsg({ kind: 'ok', text: tr('lego.rebReserved', { count: n }) }); },
    onError: fail,
  });
  const close = useMutation({
    mutationFn: async () => updateUserSet(tid!, copy!.id, { status: 'open_complete' }),
    onSuccess: async () => { await refresh(); setMsg({ kind: 'ok', text: t.lego.rebMarkedComplete }); },
    onError: fail,
  });
  const busy = found.isPending || undo.isPending || reserve.isPending || close.isPending;

  const loading = setsQuery.isLoading || partsQuery.isLoading || invQuery.isLoading || allocsQuery.isLoading || canonQuery.isLoading;
  const done = pending !== null && pending.rows.length === 0 && pending.total > 0;
  const rowRow = (r: PendingRow) => (
    <li key={r.key} className="flex items-center gap-3 bg-white/[0.04] border border-white/8 rounded-xl p-2">
      <LegoImage src={r.part.img_url} alt={r.part.part_name} className="w-12 h-12 rounded-lg shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-[11px] text-red-300 font-semibold">{r.part.part_num}</p>
        <p className="text-xs leading-tight line-clamp-2">{r.part.part_name}</p>
      </div>
      <div className="text-right shrink-0 space-y-1">
        <p className="text-[11px] font-bold text-red-300">{tr('lego.rebMissingN', { count: r.missing })}</p>
        <div className="flex gap-1">
          <button disabled={busy} onClick={() => found.mutate({ row: r, qty: 1 })} className="rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold disabled:opacity-40">+1</button>
          {r.missing > 1 && <button disabled={busy} onClick={() => found.mutate({ row: r, qty: r.missing })} className="rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold disabled:opacity-40">{tr('lego.rebFoundAll', { count: r.missing })}</button>}
        </div>
      </div>
    </li>
  );

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white pb-24">
      <div className="px-4 pt-5 pb-3 flex items-center gap-3">
        <button onClick={() => navigate(`${RoutePaths.LegoMySets}?tab=pending`)} aria-label={t.lego.back}
          className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center"><ArrowLeft className="w-4 h-4" /></button>
        <div className="min-w-0">
          <h1 className="text-lg font-black">{t.lego.rebTitle}</h1>
          <p className="text-xs text-white/50 truncate">{setQuery.data ? `${setQuery.data.set_num} · ${setQuery.data.name}` : t.lego.rebDesc}</p>
        </div>
      </div>

      <div className="px-4 space-y-4">
        {tid == null && <p className="text-sm text-white/60">{t.lego.needLogin}</p>}
        {loading && <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-white/40" /></div>}
        {setsQuery.isSuccess && !copy && <p className="text-sm text-white/60" role="alert">{t.lego.rebNotFound}</p>}
        {(partsQuery.isError || canonQuery.isError) && <p className="text-sm text-white/60">{t.lego.loadError}</p>}

        {copy && pending && (
          <>
            <p className="text-[11px] text-white/45 rounded-xl bg-white/[0.04] border border-white/8 p-3">{t.lego.rebHelp}</p>
            <div className="space-y-1.5">
              <LegoPctBar value={pending.pct} label={tr('lego.rebProgress', { assigned: pending.assigned, total: pending.total })} />
              {!done && <p className="text-[11px] text-white/45">{tr('lego.rebKindsLeft', { kinds: pending.rows.length })}</p>}
              {pending.assigned === 0 && !done && <p className="text-[11px] text-white/45">{t.lego.rebNothingYet}</p>}
            </div>

            {msg && (
              <div className="flex items-center justify-between gap-3" role={msg.kind === 'ok' ? 'status' : 'alert'}>
                <p className={`text-xs ${msg.kind === 'ok' ? 'text-green-300' : 'text-yellow-200/90'}`}>{msg.text}</p>
                {last && <button disabled={busy} onClick={() => undo.mutate()} className="text-xs underline text-white/70 shrink-0 flex items-center gap-1"><Undo2 className="w-3 h-3" />{t.lego.rebUndo}</button>}
              </div>)}

            {reservable > 0 && !done && (
              <div className="rounded-xl bg-white/[0.05] border border-white/10 p-3 flex items-center gap-3">
                <p className="flex-1 text-xs text-white/75">{tr('lego.rebFreeFound', { count: reservable })}</p>
                <button disabled={busy} onClick={() => reserve.mutate()} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold disabled:opacity-40">{t.lego.rebReserveFree}</button>
              </div>)}

            {done && (
              <div className="rounded-2xl bg-green-500/10 border border-green-400/30 p-4 space-y-3">
                <p className="text-sm font-bold text-green-200">{t.lego.rebComplete}</p>
                {copy.status === 'incomplete'
                  ? <button disabled={busy} onClick={() => close.mutate()} className="w-full rounded-xl bg-red-600 py-2.5 text-sm font-bold disabled:opacity-40">{t.lego.rebMarkComplete}</button>
                  : null}
              </div>)}

            {next && (
              <section className="rounded-2xl bg-white/[0.05] border border-red-400/30 p-4 space-y-3" aria-label={t.lego.rebNextTitle}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-red-300">{t.lego.rebNextTitle}</p>
                <div className="flex gap-3">
                  <LegoImage src={next.part.img_url} alt={next.part.part_name} className="w-24 h-24 rounded-xl shrink-0" />
                  <div className="min-w-0 space-y-1">
                    <p className="text-[11px] text-red-300 font-semibold">{next.part.part_num}</p>
                    <p className="text-sm font-bold leading-tight line-clamp-3">{next.part.part_name}</p>
                    <p className="text-xs text-white/70 flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded-full border border-white/20 inline-block" style={{ background: next.part.color_rgb ? `#${next.part.color_rgb}` : 'transparent', opacity: next.part.color_is_trans ? 0.6 : 1 }} />
                      {cn(next.part.color_name)}
                    </p>
                    <p className="text-xs font-bold text-red-300">{tr('lego.rebMissingN', { count: next.missing })}</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button disabled={busy} onClick={() => found.mutate({ row: next, qty: 1 })} className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-40">
                    {found.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}{t.lego.rebFoundOne}
                  </button>
                  {next.missing > 1 && <button disabled={busy} onClick={() => found.mutate({ row: next, qty: next.missing })} className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-bold disabled:opacity-40">{tr('lego.rebFoundAll', { count: next.missing })}</button>}
                  <button disabled={busy} onClick={() => setSkipped((s) => new Set(s).add(next.key))} className="rounded-xl bg-white/10 px-3 py-2.5 disabled:opacity-40" aria-label={t.lego.rebSkip}><SkipForward className="w-4 h-4" /></button>
                </div>
              </section>)}

            {!done && (
              <div className="space-y-2">
                {(cost.priced > 0 || pricing.progress || pricing.error) && (
                  <LegoValueCard title={t.lego.rebCostTitle} tot={{ total: cost.total, priced: cost.priced, count: cost.count }} progress={pricing.progress} error={pricing.error} onRetry={pricing.retry} compact />)}
                {!fetchPrices && pricing.missing > 0 && (
                  <button onClick={() => setFetchPrices(true)} className="w-full rounded-xl bg-white/10 py-2 text-xs font-semibold">{t.lego.rebFetchPrices} ({pricing.missing})</button>)}
              </div>)}

            {groups.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold">{t.lego.rebByColor}</h2>
                {groups.map((g) => (
                  <section key={g.colorId} className="space-y-2" aria-label={cn(g.colorName)}>
                    <p className="text-xs font-semibold text-white/80 flex items-center gap-2">
                      <span className="w-3.5 h-3.5 rounded-full border border-white/20 inline-block" style={{ background: g.colorRgb ? `#${g.colorRgb}` : 'transparent', opacity: g.isTrans ? 0.6 : 1 }} />
                      {cn(g.colorName)} <span className="text-white/40 font-normal">· {tr('lego.rebMissingN', { count: g.missing })}</span>
                    </p>
                    <ul className="space-y-2">{g.rows.map(rowRow)}</ul>
                  </section>))}
              </div>)}
          </>)}
      </div>
    </div>
  );
}
