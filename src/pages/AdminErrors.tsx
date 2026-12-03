import { useCallback, useEffect, useState } from 'react';
import { Copy, Check, RefreshCw, Trash2, FlaskConical } from 'lucide-react';

import { API_BASE } from '@/config/api';
import { authHeaders } from '@/lib/session-token';
import { reportError } from '@/lib/error-reporter';

export interface AppErrorRow {
  id: number;
  source: 'client' | 'worker';
  kind: string;
  message: string;
  detail: string | null;
  route: string | null;
  version: string | null;
  user_id: number | null;
  context: Record<string, unknown> | null;
  count: number;
  first_seen: string;
  last_seen: string;
}

type Filter = 'all' | 'client' | 'worker';

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** One error as plain text. Compact but complete: this is what gets pasted into the chat. */
export function formatError(e: AppErrorRow): string {
  const head = `[${e.source === 'worker' ? 'SERVIDOR' : 'APP'} · ${e.kind}] ×${e.count} · ${when(e.last_seen)}`;
  const meta = [e.route && `ruta ${e.route}`, e.version && `versión ${e.version}`, e.user_id && `usuario ${e.user_id}`].filter(Boolean).join(' · ');
  const ctx = e.context && Object.keys(e.context).length ? `contexto: ${JSON.stringify(e.context)}` : '';
  return [head, e.message, meta, ctx, e.detail ? `\`\`\`\n${e.detail}\n\`\`\`` : ''].filter(Boolean).join('\n');
}

export function formatAll(rows: AppErrorRow[]): string {
  if (!rows.length) return 'Sin errores registrados.';
  return `## Errores de CollectIQ (${rows.length})\n\n${rows.map(formatError).join('\n\n---\n\n')}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard blocked (some webviews): fall back to a temporary textarea
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function AdminErrors() {
  const [rows, setRows] = useState<AppErrorRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState<number | 'all' | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/admin-errors${filter === 'all' ? '' : `?source=${filter}`}`, { headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error === 'table_unavailable' ? 'La tabla app_errors no está disponible en Supabase.' : `No se pudo cargar (${res.status}).`);
        setRows([]);
      } else {
        setRows(data.errors ?? []);
      }
    } catch {
      setError('Sin conexión con el servidor.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  const flash = (which: number | 'all', ok: boolean) => {
    setCopied(ok ? which : null);
    if (!ok) setError('El navegador bloqueó el portapapeles.');
    setTimeout(() => setCopied(null), 2000);
  };

  const clear = async (id?: number) => {
    if (id === undefined && !window.confirm('¿Borrar todos los errores?')) return;
    await fetch(`${API_BASE}/admin-errors`, { method: 'POST', headers: authHeaders(), body: JSON.stringify(id === undefined ? { action: 'clear' } : { action: 'clear', id }) }).catch(() => undefined);
    await load();
  };

  const test = async () => {
    reportError({ kind: 'manual', message: `Error de prueba ${new Date().toISOString()}`, detail: 'Generado desde el panel de administración para comprobar que el registro funciona.' });
    setTimeout(() => void load(), 1500);
  };

  const list = rows ?? [];
  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'Todos' },
    { key: 'client', label: 'App' },
    { key: 'worker', label: 'Servidor' },
  ];

  return (
    <div className="space-y-3">
      <div className="bg-[#111118] border border-white/8 rounded-2xl p-3 space-y-3">
        <div className="flex gap-1.5">
          {filters.map((f) => (
            <button key={f.key} onClick={() => setFilter(f.key)}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold ${filter === f.key ? 'bg-white/15 text-white' : 'bg-white/5 text-gray-400'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button onClick={async () => flash('all', await copyText(formatAll(list)))} disabled={!list.length}
            className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 active:scale-95">
            {copied === 'all' ? <Check size={13} /> : <Copy size={13} />} {copied === 'all' ? 'Copiado' : `Copiar todo (${list.length})`}
          </button>
          <button onClick={() => void load()} aria-label="Recargar" className="px-3 rounded-xl bg-white/10 text-gray-300 active:scale-95">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
          <button onClick={test} aria-label="Generar error de prueba" title="Generar error de prueba" className="px-3 rounded-xl bg-white/10 text-gray-300 active:scale-95">
            <FlaskConical size={14} />
          </button>
          <button onClick={() => void clear()} disabled={!list.length} aria-label="Borrar todos" className="px-3 rounded-xl bg-white/10 text-gray-300 disabled:opacity-40 active:scale-95">
            <Trash2 size={14} />
          </button>
        </div>
        <p className="text-[10px] text-gray-500 leading-relaxed">
          Pulsa «Copiar todo» y pégalo en el chat. Los errores repetidos se agrupan (×N) y se borran solos a los 14 días. No se guardan claves ni tokens.
        </p>
      </div>

      {error && <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3 text-xs text-red-300">{error}</div>}
      {rows && !list.length && !error && <div className="text-center py-8 text-gray-500 text-sm">Sin errores. Todo en orden.</div>}

      {list.map((e) => (
        <div key={e.id} className="bg-[#111118] border border-white/8 rounded-2xl p-3 space-y-1.5">
          <div className="flex items-center gap-2 text-[10px]">
            <span className={`px-1.5 py-0.5 rounded font-bold ${e.source === 'worker' ? 'bg-orange-500/20 text-orange-300' : 'bg-blue-500/20 text-blue-300'}`}>
              {e.source === 'worker' ? 'SERVIDOR' : 'APP'}
            </span>
            <span className="text-gray-500">{e.kind}</span>
            {e.count > 1 && <span className="px-1.5 py-0.5 rounded bg-white/10 text-gray-300 font-bold">×{e.count}</span>}
            <span className="ml-auto text-gray-500">{when(e.last_seen)}</span>
          </div>
          <p className="text-xs text-white break-words">{e.message}</p>
          {(e.route || e.version) && <p className="text-[10px] text-gray-500 break-all">{[e.route, e.version && `v ${e.version}`].filter(Boolean).join(' · ')}</p>}
          {open === e.id && e.detail && <pre className="text-[10px] text-gray-400 bg-black/30 rounded-lg p-2 overflow-x-auto whitespace-pre-wrap break-all">{e.detail}</pre>}
          <div className="flex gap-3 pt-1 text-[11px]">
            <button onClick={async () => flash(e.id, await copyText(formatError(e)))} className="text-red-300 font-bold flex items-center gap-1">
              {copied === e.id ? <Check size={11} /> : <Copy size={11} />} {copied === e.id ? 'Copiado' : 'Copiar'}
            </button>
            {e.detail && <button onClick={() => setOpen(open === e.id ? null : e.id)} className="text-gray-400">{open === e.id ? 'Ocultar detalle' : 'Ver detalle'}</button>}
            <button onClick={() => void clear(e.id)} className="text-gray-500 ml-auto">Borrar</button>
          </div>
        </div>
      ))}
    </div>
  );
}
