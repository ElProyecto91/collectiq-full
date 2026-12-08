import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { inventorySig } from '../inventory-sig';
import { loadEvidence } from '../services/lego-detective';
import { useColorName } from '../use-color-name';
import type { EvidenceRow } from '../detective';
import type { LegoPartItem } from '../types';
import { LegoImage } from './LegoImage';

const SHOWN = 6;

/**
 * Why a set is a candidate: the uncommon pieces the pile has, the uncommon pieces it lacks, and the quantities that
 * cannot all come from one copy. Everything shown is a number from the catalog; nothing is guessed.
 */
export function LegoDetectiveEvidence({ setNum, inventory }: { setNum: string; inventory: LegoPartItem[] }) {
  const { t, tr } = useI18n();
  const navigate = useNavigate();
  const cn = useColorName();
  const sig = inventorySig(inventory);
  const q = useQuery({ queryKey: ['lego-detective-evidence', setNum, sig], queryFn: () => loadEvidence(setNum, inventory), staleTime: 10 * 60_000, retry: false });

  if (q.isLoading) return <p className="text-xs text-white/50 flex items-center gap-2 py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />{t.lego.detEvidenceLoading}</p>;
  if (q.isError || !q.data) return <p className="text-xs text-yellow-200/90 py-2" role="alert">{t.lego.detEvidenceError}</p>;
  const ex = q.data;

  const row = (r: EvidenceRow, extra?: string) => (
    <li key={r.key} className="flex items-center gap-2.5">
      <LegoImage src={r.part.img_url} alt={r.part.part_name} className="w-10 h-10 rounded-md shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold leading-tight truncate">{r.part.part_name}</span>
        <span className="block text-[10px] text-white/45 truncate">
          {r.part.part_num} · {cn(r.part.color_name)} · {r.setsCount === 1 ? t.lego.detRareOnly : r.setsCount !== null ? tr('lego.detRareIn', { count: r.setsCount }) : ''}
        </span>
      </span>
      <span className="text-[10px] text-white/60 shrink-0 text-right">{extra ?? tr('lego.detHaveNeed', { have: r.have, need: r.need })}</span>
    </li>
  );
  const section = (title: string, rows: EvidenceRow[], render: (r: EvidenceRow) => React.ReactNode, help?: string) => (
    <div className="space-y-1.5">
      <p className="text-[11px] font-bold text-white/80">{title} <span className="text-white/40 font-normal">({rows.length})</span></p>
      {help && rows.length > 0 && <p className="text-[10px] text-white/40">{help}</p>}
      {rows.length === 0 ? <p className="text-[11px] text-white/35">{t.lego.detNoneHere}</p> : <ul className="space-y-2">{rows.slice(0, SHOWN).map(render)}</ul>}
      {rows.length > SHOWN && <p className="text-[10px] text-white/40">{tr('lego.detMore', { count: rows.length - SHOWN })}</p>}
    </div>
  );

  return (
    <div className="space-y-3 pt-3 border-t border-white/10" data-testid="evidence">
      {section(t.lego.detRareHave, ex.distinctiveFound, (r) => row(r))}
      {section(t.lego.detRareMissing, ex.distinctiveMissing, (r) => row(r, `${r.need}`))}
      {section(t.lego.detSurplus, ex.surplus.filter((r) => r.distinctive), (r) => row(r, `+${(r as EvidenceRow & { extra: number }).extra}`), t.lego.detSurplusHelp)}
      <button onClick={() => navigate(`/lego/sets/${encodeURIComponent(setNum)}?tab=progress`)} className="flex items-center gap-1.5 text-xs font-semibold text-red-300">
        <ExternalLink className="w-3.5 h-3.5" />{t.lego.detOpenSet}
      </button>
    </div>
  );
}
