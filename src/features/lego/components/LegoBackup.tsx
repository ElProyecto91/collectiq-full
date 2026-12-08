import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, Loader2, RotateCcw, Upload } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useUserStore } from '@/store';
import { BACKUP_LIMITS, backupFileName, parseBackup, serializeBackup, type LegoBackup } from '../backup';
import { exportMyBackup, restoreBackup, type RestorePhase, type RestoreResult } from '../services/lego-backup';

type Msg = { kind: 'ok' | 'error' | 'info'; text: string };

/**
 * Backup and restore of the person's own LEGO data (parts, set copies, reservations).
 * Download may not work inside every in-app browser, so the text can also be copied and pasted back.
 * Restoring sets quantities (never adds, never deletes), so repeating it does no harm.
 */
export function LegoBackup() {
  const { t, tr, locale } = useI18n();
  const tid = useUserStore((s) => s.telegramUser?.id);
  const qc = useQueryClient();

  const [exporting, setExporting] = useState(false);
  const [text, setText] = useState('');
  const [exportMsg, setExportMsg] = useState<Msg | null>(null);

  const [paste, setPaste] = useState('');
  const [preview, setPreview] = useState<LegoBackup | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<Msg | null>(null);
  const [restoring, setRestoring] = useState<RestorePhase | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (tid == null) return null;

  const errorText = (code: string, detail?: string) => tr(`lego.backupErr_${code}`, { detail: detail ?? '' });

  async function prepare(): Promise<string | null> {
    setExporting(true);
    setExportMsg({ kind: 'info', text: t.lego.backupPreparing });
    try {
      const b = await exportMyBackup(tid!);
      const json = serializeBackup(b);
      setText(json);
      setExportMsg({ kind: 'ok', text: tr('lego.backupReady', { parts: b.parts.length, sets: b.sets.length, allocs: b.allocations.length }) });
      return json;
    } catch {
      setExportMsg({ kind: 'error', text: t.lego.backupErr_failed });
      return null;
    } finally {
      setExporting(false);
    }
  }

  async function download() {
    const json = text || (await prepare());
    if (!json) return;
    try {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = backupFileName();
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { /* the text below is still there to copy */ }
  }

  async function copy() {
    const json = text || (await prepare());
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      setExportMsg((m) => ({ kind: 'ok', text: `${m?.text ?? ''} ${t.lego.backupCopied}`.trim() }));
    } catch {
      setExportMsg({ kind: 'error', text: t.lego.backupCopyFailed });
    }
  }

  function check(value: string) {
    setPaste(value);
    setRestoreMsg(null);
    if (!value.trim()) { setPreview(null); return; }
    const r = parseBackup(value);
    if (r.ok) setPreview(r.backup);
    else { setPreview(null); setRestoreMsg({ kind: 'error', text: errorText(r.error, r.detail) }); }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > BACKUP_LIMITS.chars) { setPreview(null); setRestoreMsg({ kind: 'error', text: errorText('too_large') }); return; }
    check(await file.text());
    if (fileRef.current) fileRef.current.value = '';
  }

  async function restore() {
    if (!preview) return;
    setRestoreMsg(null);
    setRestoring('parts');
    try {
      const r: RestoreResult = await restoreBackup(tid!, preview, (phase) => setRestoring(phase));
      await Promise.all(['user-lego-parts', 'user-lego-sets', 'user-lego-allocs'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      const lines = [tr('lego.backupRestoreDone', { parts: r.parts, sets: r.sets, allocs: r.allocationRows })];
      if (r.skippedSets > 0) lines.push(tr('lego.backupSkippedSets', { count: r.skippedSets }));
      const trimmed = r.allocationPieces < r.allocationExpectedPieces;
      if (trimmed) lines.push(tr('lego.backupAllocPartial', { done: r.allocationPieces, total: r.allocationExpectedPieces }));
      setRestoreMsg({ kind: r.skippedSets > 0 || trimmed ? 'info' : 'ok', text: lines.join(' ') });
      setPaste(''); setPreview(null);
    } catch {
      setRestoreMsg({ kind: 'error', text: t.lego.backupErr_failed });
    } finally {
      setRestoring(null);
    }
  }

  const tone = (m: Msg) => (m.kind === 'error' ? 'text-yellow-200/90' : m.kind === 'ok' ? 'text-green-300' : 'text-white/60');
  const date = preview ? new Date(preview.exported_at).toLocaleDateString(locale === 'es' ? 'es-ES' : 'en-GB') : '';

  return (
    <details className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 group">
      <summary className="cursor-pointer text-sm font-bold list-none flex items-center gap-2">
        <Download className="w-4 h-4 text-red-300" />{t.lego.backupTitle}
      </summary>
      <div className="mt-3 space-y-4">
        <p className="text-xs text-white/55">{t.lego.backupDesc}</p>

        <div className="space-y-2">
          <div className="flex gap-2">
            <button onClick={() => void download()} disabled={exporting}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-red-600 py-2.5 text-xs font-bold disabled:opacity-40 active:scale-95">
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}{t.lego.backupDownload}
            </button>
            <button onClick={() => void copy()} disabled={exporting}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2.5 text-xs font-bold disabled:opacity-40 active:scale-95">
              <Copy className="w-3.5 h-3.5" />{t.lego.backupCopy}
            </button>
          </div>
          {exportMsg && <p className={`text-[11px] ${tone(exportMsg)}`} role="status">{exportMsg.text}</p>}
          {text && (
            <details>
              <summary className="text-[11px] text-white/45 cursor-pointer">{t.lego.backupShowText}</summary>
              <textarea readOnly value={text} onFocus={(e) => e.currentTarget.select()} aria-label={t.lego.backupShowText}
                className="mt-2 w-full h-24 rounded-lg bg-black/30 border border-white/10 p-2 text-[10px] font-mono text-white/70" />
            </details>)}
        </div>

        <div className="space-y-2 border-t border-white/10 pt-3">
          <p className="text-xs font-semibold flex items-center gap-1.5"><RotateCcw className="w-3.5 h-3.5 text-red-300" />{t.lego.backupRestoreTitle}</p>
          <textarea value={paste} onChange={(e) => check(e.target.value)} placeholder={t.lego.backupPaste} aria-label={t.lego.backupPaste}
            className="w-full h-20 rounded-lg bg-black/30 border border-white/10 p-2 text-[10px] font-mono text-white/80 placeholder-white/30" />
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} aria-label={t.lego.backupChooseFile} />
          <button type="button" onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-bold active:scale-95">
            <Upload className="w-3.5 h-3.5" />{t.lego.backupChooseFile}
          </button>

          {preview && !restoring && (
            <div className="space-y-2 rounded-xl bg-white/[0.05] border border-white/10 p-3">
              <p className="text-xs text-white/80">{tr('lego.backupPreview', { parts: preview.parts.length, sets: preview.sets.length, allocs: preview.allocations.length, date })}</p>
              <p className="text-[11px] text-white/50">{t.lego.backupRestoreNote}</p>
              <button onClick={() => void restore()} className="w-full rounded-xl bg-red-600 py-2.5 text-xs font-bold active:scale-95">{t.lego.backupRestoreConfirm}</button>
            </div>)}
          {restoring && (
            <p className="text-xs text-white/70 flex items-center gap-2" role="status">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />{tr('lego.backupRestoring', { phase: tr(`lego.backupPhase_${restoring}`) })}
            </p>)}
          {restoreMsg && (
            <p className={`text-[11px] flex items-start gap-1.5 ${tone(restoreMsg)}`} role={restoreMsg.kind === 'error' ? 'alert' : 'status'}>
              {restoreMsg.kind === 'ok' && <Check className="w-3.5 h-3.5 shrink-0" />}{restoreMsg.text}
            </p>)}
        </div>
      </div>
    </details>
  );
}
