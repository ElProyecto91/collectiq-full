/**
 * Error reporter: sends what goes wrong in the app to the Worker (route log-error) so the admin can read it in
 * Perfil → Panel de administración → Errores.
 *
 * Never throws and never blocks the app: it is fire-and-forget, throttled and de-duplicated here, and the Worker
 * scrubs and caps again. Only the pathname is sent: the URL hash/query can hold Telegram init data.
 */
import { API_BASE } from '@/config/api';
import { authHeaders } from '@/lib/session-token';

const MAX_PER_SESSION = 15;
const nativeFetch = typeof window !== 'undefined' ? window.fetch.bind(window) : undefined;
const sent = new Set<string>();
let installed = false;

// Browser noise that says nothing about our code.
const IGNORED = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /chrome-extension:|moz-extension:|safari-extension:/i,
  /\bAbortError\b/i,
  /The operation was aborted/i,
];

export interface ErrorReport {
  kind: 'error' | 'promise' | 'react' | 'http' | 'manual';
  message: string;
  detail?: string;
  context?: { status?: number; method?: string; path?: string; component?: string; step?: string };
}

function currentRoute(): string {
  try { return window.location.pathname; } catch { return ''; }
}

export function reportError(report: ErrorReport): void {
  try {
    if (!nativeFetch) return;
    const message = (report.message || '').trim();
    if (!message || IGNORED.some((re) => re.test(message) || re.test(report.detail ?? ''))) return;
    const key = `${report.kind}|${message.slice(0, 160)}`;
    if (sent.has(key) || sent.size >= MAX_PER_SESSION) return;
    sent.add(key);
    void nativeFetch(`${API_BASE}/log-error`, {
      method: 'POST',
      headers: authHeaders(),
      keepalive: true,
      body: JSON.stringify({
        kind: report.kind,
        message: message.slice(0, 500),
        detail: report.detail?.slice(0, 2500),
        route: currentRoute(),
        version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined,
        context: report.context,
      }),
    }).catch(() => undefined);
  } catch {
    /* reporting must never break the app */
  }
}

function describe(reason: unknown): { message: string; detail?: string } {
  if (reason instanceof Error) return { message: `${reason.name}: ${reason.message}`, detail: reason.stack };
  if (typeof reason === 'string') return { message: reason };
  try { return { message: JSON.stringify(reason) }; } catch { return { message: String(reason) }; }
}

function isOurBackend(url: string): boolean {
  return (url.startsWith(API_BASE) || url.startsWith('/api/')) && !url.includes('/log-error');
}

/** Call once at startup. Idempotent. */
export function installErrorReporter(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (ev) => {
    // resource load errors (img/script) have no message: skip, they are not exceptions
    if (!ev.message) return;
    const where = ev.filename ? `${ev.filename.split('/').pop()}:${ev.lineno}:${ev.colno}` : undefined;
    reportError({ kind: 'error', message: ev.message, detail: ev.error instanceof Error ? ev.error.stack : where });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const d = describe(ev.reason);
    reportError({ kind: 'promise', message: `Promesa rechazada: ${d.message}`, detail: d.detail });
  });

  // Our own backend answering 5xx is an error the person sees as "something failed": keep it.
  if (nativeFetch) {
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await nativeFetch(input, init);
      try {
        if (res.status >= 500) {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (isOurBackend(url)) {
            const path = url.replace(API_BASE, '').split('?')[0];
            reportError({ kind: 'http', message: `HTTP ${res.status} en ${path}`, context: { status: res.status, method: init?.method ?? 'GET', path } });
          }
        }
      } catch { /* ignore */ }
      return res;
    };
  }
}

/** Test helper: forgets what was already sent. */
export function _resetReporter(): void { sent.clear(); }
