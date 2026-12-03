// ── ERROR LOG: what went wrong, for the admin panel ───────────────────────────────
// The app reports its errors (route log-error); the Worker also records its own exceptions and cron problems. One row
// per distinct error per window (repeats only raise `count`), so a loop cannot flood the table. The admin panel reads
// them (route admin-errors, admin only). Everything is scrubbed first: no tokens, keys, JWTs or query strings.
// Table: see supabase/migrations/20261203100000_app_errors.sql
import { jsonResponse } from '../lib/cors.js';
import { sbFetch } from '../lib/supabase.js';
import { sessionUserId } from '../lib/session.js';
import { ADMIN_ID } from '../lib/telegram.js';

var DEDUPE_MS = 6 * 3600 * 1000;      // the same error within 6 h only bumps its counter
var HOUR_MS = 3600 * 1000;
var CAP_LOGGED_IN = 300;              // new rows per hour
var CAP_ANONYMOUS = 30;               // errors before login (e.g. a login loop) are kept, but tightly capped
var MAX_BODY = 8000;

// Removes what must never be stored: bearer tokens, JWTs, key/token query values, long hex strings, key-like words.
export function scrub(value, max) {
  var s = String(value == null ? '' : value);
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer [x]')
       .replace(/eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[jwt]')
       .replace(/([?&;](?:key|apikey|api_key|token|secret|access_token|auth|password)=)[^&\s"']+/gi, '$1[x]')
       .replace(/("(?:key|apikey|api_key|token|secret|password|authorization)"\s*:\s*")[^"]*"/gi, '$1[x]"')
       .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[hex]')
       .replace(/\b(?:sk|pk|sb_secret|sb_publishable)_[A-Za-z0-9_-]{8,}/g, '[key]');
  return s.slice(0, max || 500);
}

// Same error -> same fingerprint: numbers/ids are blanked so "boid 123-45" and "boid 678-90" group together.
export function fingerprint(source, kind, message, route) {
  var base = [source, kind, route || '', String(message).replace(/[0-9a-f-]{6,}|\d+/gi, '#').slice(0, 160)].join('|');
  var h = 5381;
  for (var i = 0; i < base.length; i++) h = ((h << 5) + h + base.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

var CONTEXT_KEYS = ['status', 'method', 'path', 'component', 'step'];

function cleanContext(ctx) {
  var out = {};
  if (ctx && typeof ctx === 'object') {
    CONTEXT_KEYS.forEach(function (k) {
      var v = ctx[k];
      if (typeof v === 'number') out[k] = v;
      else if (typeof v === 'string') out[k] = scrub(v, 120);
    });
  }
  return out;
}

// Never throws: logging must not break the thing that is failing.
export async function recordError(e) {
  try {
    var message = scrub(e.message, 500) || '(sin mensaje)';
    var route = scrub(e.route || '', 80) || null;
    var fp = fingerprint(e.source, e.kind, message, route);
    var since = new Date(Date.now() - DEDUPE_MS).toISOString();
    var ex = await sbFetch('/app_errors?fingerprint=eq.' + fp + '&last_seen=gte.' + encodeURIComponent(since) + '&select=id,count&order=last_seen.desc&limit=1');
    var now = new Date().toISOString();
    if (ex.ok && Array.isArray(ex.data) && ex.data[0]) {
      await sbFetch('/app_errors?id=eq.' + ex.data[0].id, { method: 'PATCH', body: { count: (ex.data[0].count || 1) + 1, last_seen: now } });
      return { deduped: true };
    }
    var ins = await sbFetch('/app_errors', { method: 'POST', prefer: 'return=minimal', body: {
      fingerprint: fp, source: e.source, kind: scrub(e.kind, 30) || 'error', message: message,
      detail: e.detail ? scrub(e.detail, 2500) : null, route: route, version: e.version ? scrub(e.version, 20) : null,
      user_id: e.user_id || null, context: cleanContext(e.context),
    } });
    return { saved: !!ins.ok };
  } catch (err) { return { failed: true }; }
}

export async function pruneErrors(days) {
  try {
    var before = new Date(Date.now() - (days || 14) * 24 * 3600 * 1000).toISOString();
    await sbFetch('/app_errors?last_seen=lt.' + encodeURIComponent(before), { method: 'DELETE', prefer: 'return=minimal' });
  } catch (e) { /* best effort */ }
}

// POST { kind, message, detail?, route?, version?, context? } from the app. Session optional (login problems are
// the ones you most want to see) but anonymous reports are capped much harder.
export async function handleLogError(request) {
  if (request.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405);
  var text = '';
  try { text = await request.text(); } catch (e) { return jsonResponse({ error: 'bad_body' }, 400); }
  if (text.length > MAX_BODY) return jsonResponse({ error: 'too_large' }, 413);
  var body = null;
  try { body = JSON.parse(text); } catch (e) { return jsonResponse({ error: 'bad_json' }, 400); }
  if (!body || typeof body.message !== 'string' || !body.message) return jsonResponse({ error: 'bad_error' }, 400);

  var uid = await sessionUserId(request);
  var since = new Date(Date.now() - HOUR_MS).toISOString();
  var cap = uid ? CAP_LOGGED_IN : CAP_ANONYMOUS;
  var recent = await sbFetch('/app_errors?select=id&source=eq.client&last_seen=gte.' + encodeURIComponent(since) + (uid ? '' : '&user_id=is.null') + '&limit=' + (cap + 1));
  if (recent.ok && Array.isArray(recent.data) && recent.data.length > cap) return jsonResponse({ ok: false, dropped: 'rate_limited' }, 429);

  var kind = typeof body.kind === 'string' ? body.kind : 'error';
  var out = await recordError({ source: 'client', kind: kind, message: body.message, detail: body.detail, route: body.route, version: body.version, user_id: uid ? Number(uid) : null, context: body.context });
  return jsonResponse({ ok: !out.failed });
}

// Admin only. GET [?source=client|worker] -> { errors, summary }.  POST { action: 'clear', id? } -> deletes one or all.
export async function handleAdminErrors(request) {
  var uid = await sessionUserId(request);
  if (!uid || Number(uid) !== Number(ADMIN_ID)) return jsonResponse({ error: 'unauthorized' }, 401);

  if (request.method === 'POST') {
    var b = {};
    try { b = await request.json(); } catch (e) { return jsonResponse({ error: 'bad_json' }, 400); }
    if (!b || b.action !== 'clear') return jsonResponse({ error: 'bad_action' }, 400);
    if (b.id != null && !Number.isInteger(Number(b.id))) return jsonResponse({ error: 'bad_id' }, 400);
    var q = b.id != null ? '?id=eq.' + Number(b.id) : '?id=gt.0';
    var del = await sbFetch('/app_errors' + q, { method: 'DELETE', prefer: 'return=minimal' });
    return del.ok ? jsonResponse({ ok: true }) : jsonResponse({ error: 'db_error' }, 502);
  }
  if (request.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405);

  var source = new URL(request.url).searchParams.get('source');
  var filter = source === 'client' || source === 'worker' ? '&source=eq.' + source : '';
  var res = await sbFetch('/app_errors?select=*&order=last_seen.desc&limit=200' + filter);
  if (!res.ok || !Array.isArray(res.data)) return jsonResponse({ error: 'table_unavailable' }, 502);
  var day = Date.now() - 24 * 3600 * 1000;
  var summary = { distinct: res.data.length, total: 0, last24h: 0 };
  res.data.forEach(function (r) { summary.total += r.count || 1; if (new Date(r.last_seen).getTime() >= day) summary.last24h += 1; });
  return jsonResponse({ errors: res.data, summary: summary });
}
