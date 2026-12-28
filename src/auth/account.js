// Anmeldung mit Google über die eigene Supabase (htca).
// Benutzen darf die App nur, wen ein Betreiber freigeschaltet hat. Wer freigeschaltet ist, steht in der
// Datenbank (Schema reverse, supabase/htca/001_reverse.sql); die Prüfung macht der Server.
// Nicht freigeschaltete Konten können auf der Anmeldeseite den Zugang anfragen.
// Ohne Netz darf weiterspielen, wer auf diesem Gerät in den letzten 30 Tagen freigeschaltet war.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const CACHE = 'reverse:konto';
const OFFLINE_DAYS = 30;
const POLL_MS = 20000; // wartet auf Freigabe: so oft nachfragen

const $ = (id) => document.getElementById(id);

// Im Entwicklungsserver (npm run dev) und als Datei gibt es keine Anmeldung
export const LOCAL = import.meta.env.DEV || location.protocol === 'file:';

export const account = { mail: '', name: '', bild: '', betreiber: false, vorher: null, local: LOCAL, offline: false };

let sb = null;
let me = null;
let readyCb = null;
let isReady = false;
let pollT = 0;

export function client() { return sb; }

/** frisches Anmelde-Zeichen (null ohne Anmeldung) */
export async function accessToken() {
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data?.session?.access_token || null;
  } catch { return null; }
}

export async function rpc(fn, args = {}) {
  if (!sb) throw Object.assign(new Error('nicht angemeldet'), { code: 'keine-anmeldung' });
  let res;
  try { res = await sb.rpc(fn, args); } catch (e) { throw Object.assign(new Error(e?.message || 'Netz'), { code: 'netz', status: 0 }); }
  const { data, error, status } = res;
  if (error) {
    // eigene Fehler der Datenbank stehen in message ("kein-betreiber", "mail-ungueltig", …); status 0 = kein Netz
    const code = /^[a-z-]+$/.test(error.message || '') ? error.message : error.code || 'netz';
    throw Object.assign(new Error(error.message || code), { code, status: status || 0, raw: error });
  }
  return data;
}

function cacheRead() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || 'null');
    return c && Date.now() - c.at < OFFLINE_DAYS * 864e5 ? c : null;
  } catch { return null; }
}
function cacheWrite(c) {
  try {
    if (c) localStorage.setItem(CACHE, JSON.stringify({ ...c, at: Date.now() }));
    else localStorage.removeItem(CACHE);
  } catch { /* privates Fenster */ }
}

export function when(iso, withDay = true) {
  if (!iso) return 'noch nie';
  try {
    const d = new Date(iso);
    const opts = { hour: '2-digit', minute: '2-digit' };
    const today = new Date(); const yest = new Date(Date.now() - 864e5);
    if (d.toDateString() === today.toDateString()) return `heute, ${d.toLocaleTimeString('de-DE', opts)} Uhr`;
    if (d.toDateString() === yest.toDateString()) return `gestern, ${d.toLocaleTimeString('de-DE', opts)} Uhr`;
    return d.toLocaleString('de-DE', { ...(withDay ? { weekday: 'short' } : {}), day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric', ...opts }) + ' Uhr';
  } catch { return ''; }
}

// ---------------------------------------------------------------- Anmeldeseite
const STATES = ['laden', 'login', 'anfrage', 'wartet', 'fehler'];
function gate(state, info = {}) {
  clearInterval(pollT);
  const el = $('gate');
  el.classList.remove('hidden');
  el.dataset.state = state;
  for (const s of STATES) $(`gate-${s}`).classList.toggle('hidden', s !== state);
  if (state === 'laden') $('gate-laden-text').textContent = info.text || 'Einen Moment …';
  if (state === 'login') $('gate-login-error').textContent = info.error || '';
  if (state === 'anfrage') {
    $('gate-anfrage-mail').textContent = info.mail || '';
    if (!$('gate-name').value) $('gate-name').value = info.name || '';
    $('gate-anfrage-error').textContent = '';
  }
  if (state === 'wartet') {
    $('gate-wartet-mail').textContent = info.mail || '';
    $('gate-wartet-at').textContent = info.at ? `Angefragt ${when(info.at)}.` : '';
    // freigeschaltet? Dann geht es von selbst weiter
    pollT = setInterval(() => { if (me && !document.hidden) check(me, true); }, POLL_MS);
  }
  if (state === 'fehler') $('gate-fehler-text').textContent = info.text || 'Das hat nicht geklappt.';
}
function hideGate() { clearInterval(pollT); $('gate').classList.add('hidden'); }

function authMessage(e) {
  const m = e?.message || '';
  if (/network|fetch/i.test(m)) return 'Keine Verbindung. Bitte Internet prüfen und noch einmal versuchen.';
  if (/redirect/i.test(m)) return `Diese Adresse (${location.hostname}) ist für die Anmeldung noch nicht freigegeben.`;
  return m || 'Anmeldung nicht möglich.';
}

async function signIn() {
  $('gate-login-error').textContent = '';
  const btn = $('btnGoogle');
  btn.disabled = true;
  // die Anmeldung läuft über eine Weiterleitung zu Google und zurück
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname + location.search, queryParams: { prompt: 'select_account' } },
  });
  if (error) { btn.disabled = false; $('gate-login-error').textContent = authMessage(error); }
}

export async function signOut() {
  cacheWrite(null);
  try { await sb?.auth.signOut(); } catch { /* ohne Netz: lokal abgemeldet */ }
  location.reload();
}

function googleName(user) {
  const m = user?.user_metadata || {};
  return String(m.full_name || m.name || '').trim().slice(0, 80);
}
function googleBild(user) {
  const u = String(user?.user_metadata?.avatar_url || user?.user_metadata?.picture || '');
  return /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(u) ? u : null;
}

function ready() {
  hideGate();
  const first = !isReady;
  isReady = true;
  renderAccountLine();
  readyCb?.(account, first);
}

async function check(user, quiet = false) {
  if (!quiet) gate('laden', { text: 'Konto wird geprüft …' });
  const mail = (user.email || '').toLowerCase();
  let r;
  try {
    r = await rpc('start', { p_name: googleName(user), p_bild: googleBild(user) });
  } catch (e) {
    if (quiet) return; // Nachfragen im Hintergrund: einfach beim nächsten Mal
    const c = cacheRead();
    if (!e.status && c && c.mail === mail) {
      // kein Netz: wer hier schon freigeschaltet war, spielt weiter (die App braucht sonst kein Internet)
      Object.assign(account, { mail, name: c.name, bild: c.bild || '', betreiber: !!c.betreiber, vorher: c.vorher || null, offline: true });
      ready();
      return;
    }
    let text = 'Keine Verbindung zum Server. Bitte Internet prüfen und noch einmal versuchen.';
    if (e.code === 'PGRST106' || e.code === 'PGRST202' || e.code === '42883' || e.code === '3F000') text = 'Die Anmeldung ist auf dem Server noch nicht eingerichtet. Bitte dem Betreiber Bescheid sagen.';
    else if (e.status) text = `Die Anmeldung wurde nicht angenommen (${e.code}). Bitte abmelden und noch einmal versuchen.`;
    gate('fehler', { text });
    return;
  }
  if (!r.frei) {
    cacheWrite(null);
    if (r.angefragt) gate('wartet', { mail: r.mail, at: r.angefragt });
    else if (!quiet) gate('anfrage', { mail: r.mail, name: r.name });
    return;
  }
  Object.assign(account, { mail: r.mail, name: r.name || googleName(user), bild: googleBild(user) || '', betreiber: !!r.betreiber, vorher: r.vorher || null, offline: false });
  cacheWrite({ mail: account.mail, name: account.name, bild: account.bild, betreiber: account.betreiber, vorher: account.vorher });
  ready();
}

async function sendRequest(e) {
  e.preventDefault();
  const name = $('gate-name').value.trim();
  const nachricht = $('gate-nachricht').value.trim();
  const err = $('gate-anfrage-error');
  if (!name) { err.textContent = 'Bitte gib deinen Namen ein, damit man weiß, wer du bist.'; return; }
  const btn = $('btnGateAsk');
  btn.disabled = true; err.textContent = '';
  try {
    const r = await rpc('anfrage_stellen', { p_name: name, p_nachricht: nachricht, p_bild: googleBild(me) });
    if (r.frei) await check(me);
    else gate('wartet', { mail: account.mail || me.email, at: r.angefragt });
  } catch (x) {
    err.textContent = x.status ? `Das hat nicht geklappt (${x.code}).` : 'Keine Verbindung. Bitte noch einmal versuchen.';
  } finally { btn.disabled = false; }
}

async function withdraw() {
  try { await rpc('anfrage_zurueckziehen'); } catch { /* egal */ }
  gate('anfrage', { mail: me?.email, name: googleName(me) });
}

// ---------------------------------------------------------------- Zeile im Startmenü
function renderAccountLine() {
  const box = $('acct');
  if (!box) return;
  if (account.local) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  $('acctName').textContent = account.name || account.mail;
  $('acctMail').textContent = account.mail;
  const img = $('acctImg');
  if (account.bild) { img.src = account.bild; img.classList.remove('hidden'); } else img.classList.add('hidden');
  $('acctLast').textContent = account.offline
    ? 'Ohne Internet – du spielst mit der letzten Anmeldung auf diesem Gerät.'
    : account.vorher ? `Letzte Anmeldung: ${when(account.vorher)}` : 'Das ist deine erste Anmeldung. Willkommen!';
  $('btnAdmin').classList.toggle('hidden', !account.betreiber || account.offline);
}

/** onReady(account, first) wird gerufen, sobald gespielt werden darf */
export function startAccount(onReady) {
  readyCb = onReady;
  if (LOCAL) { ready(); return; }
  $('btnGoogle').addEventListener('click', signIn);
  $('gate-anfrage').addEventListener('submit', sendRequest);
  $('btnGateRecheck').addEventListener('click', () => me && check(me));
  $('btnGateWithdraw').addEventListener('click', withdraw);
  $('btnGateRetry').addEventListener('click', () => (me ? check(me) : gate('login')));
  for (const id of ['btnGateSwitch1', 'btnGateSwitch2', 'btnGateSwitch3', 'btnLogout']) $(id)?.addEventListener('click', signOut);

  gate('laden');
  try {
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      db: { schema: 'reverse' },
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'reverse:anmeldung' },
    });
  } catch {
    gate('fehler', { text: 'Die Anmeldung konnte nicht geladen werden. Bitte Seite neu laden.' });
    return;
  }
  // Rückkehr von Google mit Fehler: Meldung zeigen
  const fehler = new URLSearchParams(location.hash.slice(1)).get('error_description') || new URLSearchParams(location.search).get('error_description');
  let lastId = null;
  let gesehen = false;
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
    const user = session?.user || null;
    const id = user?.id || null;
    if (isReady && id !== lastId) { location.reload(); return; } // anderes Konto oder abgemeldet: sauber neu starten
    if (gesehen && id === lastId) return; // Supabase meldet den Start doppelt
    gesehen = true;
    lastId = id;
    me = user;
    // nicht direkt im Rückruf weiterarbeiten: Supabase hält hier noch eine Sperre
    setTimeout(() => {
      if (user) { check(user); return; }
      const c = cacheRead();
      if (c && !navigator.onLine) { // ohne Netz und die Sitzung ließ sich nicht erneuern
        Object.assign(account, { mail: c.mail, name: c.name, bild: c.bild || '', betreiber: !!c.betreiber, vorher: c.vorher || null, offline: true });
        ready();
        return;
      }
      gate('login', fehler ? { error: fehler } : {});
    }, 0);
  });
}
