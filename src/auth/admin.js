// Admin-Bereich: nur für Konten mit Admin-Recht (der Server prüft das bei jedem Aufruf).
// Hier legst du fest, wer sich mit welchem Google-Konto anmelden darf: Anfragen zulassen oder
// ablehnen, Konten von Hand eintragen, entfernen, Admin-Recht geben. Bei jedem Konto steht,
// wann es zuletzt angemeldet war.
import { rpc, account, when } from './account.js';

const $ = (id) => document.getElementById(id);
const MAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const face = (bild, name) => bild && /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(bild)
  ? `<img src="${esc(bild)}" alt="" referrerpolicy="no-referrer">`
  : `<span class="adm-face">${esc((name || '?').trim().charAt(0).toUpperCase() || '?')}</span>`;

const FEHLER = {
  'kein-betreiber': 'Dieses Konto hat kein Admin-Recht.',
  'mail-ungueltig': 'Das ist keine gültige E-Mail-Adresse.',
  'betreiber-bleibt': 'Dieses Konto kann hier nicht geändert werden.',
};

function msg(t, bad = false) {
  const el = $('admMsg');
  el.textContent = t;
  el.classList.toggle('err', bad);
}

let busy = false;
async function act(fn, args, done) {
  if (busy) return false;
  busy = true;
  msg('Einen Moment …');
  try {
    await rpc(fn, args);
    await load(true);
    msg(done);
    return true;
  } catch (e) {
    msg(FEHLER[e.code] || (e.status ? `Fehler: ${e.code}` : 'Keine Verbindung. Bitte noch einmal versuchen.'), true);
    return false;
  } finally { busy = false; }
}

function renderWait(list) {
  $('admWaitCount').textContent = list.length ? `(${list.length})` : '';
  $('btnAdmin').dataset.badge = list.length || '';
  $('admWait').innerHTML = list.length
    ? list.map((a) => `<li class="adm-card" data-mail="${esc(a.mail)}" data-name="${esc(a.name)}">
        <div class="adm-who">${face(a.bild, a.name)}
          <div><b>${esc(a.name || 'Ohne Namen')}</b><span>${esc(a.mail)}</span>
          ${a.nachricht ? `<q>${esc(a.nachricht)}</q>` : ''}<small>angefragt ${esc(when(a.at))}</small></div></div>
        <div class="adm-actions"><button class="btn mini primary" type="button" data-do="zulassen">Zulassen</button>
          <button class="btn mini" type="button" data-do="ablehnen">Ablehnen</button></div>
      </li>`).join('')
    : '<li class="adm-empty">Niemand wartet. Wer sich mit Google anmeldet und den Zugang anfragt, erscheint hier.</li>';
}

function renderOk(list) {
  $('admOkCount').textContent = `(${list.length})`;
  $('admOk').innerHTML = list.map((k) => {
    const self = k.mail === account.mail;
    const tools = k.fest || self ? '' : `<div class="adm-actions">
        <button class="btn mini" type="button" data-do="betreiber">${k.betreiber ? 'Admin-Recht nehmen' : 'Zum Admin machen'}</button>
        <button class="btn mini danger" type="button" data-do="entfernen">Entfernen</button></div>`;
    return `<li class="adm-card" data-mail="${esc(k.mail)}" data-name="${esc(k.name)}" data-betreiber="${k.betreiber ? 1 : 0}">
      <div class="adm-who">${face(k.bild, k.name || k.mail)}
        <div><b>${esc(k.name || k.mail)}</b>${k.betreiber ? ' <em>Admin</em>' : ''}${self ? ' <em class="me">Du</em>' : ''}<span>${esc(k.mail)}</span>
        <small>Letzte Anmeldung: ${esc(when(k.zuletzt))}${k.anmeldungen ? ` · ${k.anmeldungen}× angemeldet` : ''}</small>
        <small>freigeschaltet ${esc(when(k.angelegt, false))}${k.von && k.von !== 'fest' ? ` von ${esc(k.von)}` : ''}</small></div></div>
      ${tools}
    </li>`;
  }).join('');
}

export async function load(quiet = false) {
  if (!quiet) msg('Lade …');
  try {
    const r = await rpc('betreiber_liste');
    renderWait(r.anfragen || []);
    renderOk(r.konten || []);
    if (!quiet) msg('');
  } catch (e) {
    msg(FEHLER[e.code] || 'Keine Verbindung. Bitte später noch einmal versuchen.', true);
  }
}

export function openAdmin() {
  $('admin').classList.remove('hidden');
  load();
}

let inited = false;
export function initAdmin() {
  if (inited) return;
  inited = true;
  $('btnAdmin').addEventListener('click', (e) => { e.stopPropagation(); openAdmin(); });
  $('btnAdmClose').addEventListener('click', () => $('admin').classList.add('hidden'));
  $('btnAdmReload').addEventListener('click', () => load());
  $('admWait').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-do]');
    if (!b) return;
    const li = b.closest('li');
    const mail = li.dataset.mail, name = li.dataset.name || mail;
    if (b.dataset.do === 'zulassen') act('zulassen', { p_mail: mail }, `${name} ist freigeschaltet.`);
    else if (confirm(`Anfrage von ${name} ablehnen?`)) act('ablehnen', { p_mail: mail }, 'Anfrage gelöscht.');
  });
  $('admOk').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-do]');
    if (!b) return;
    const li = b.closest('li');
    const mail = li.dataset.mail, name = li.dataset.name || mail;
    if (b.dataset.do === 'entfernen') {
      if (confirm(`${name} (${mail}) wirklich entfernen? Danach kann sich dieses Konto nicht mehr anmelden.`)) act('entfernen', { p_mail: mail }, `${name} ist entfernt.`);
    } else if (b.dataset.do === 'betreiber') {
      const an = li.dataset.betreiber !== '1';
      if (!an || confirm(`${name} zum Admin machen? Admins können andere freischalten und entfernen.`)) {
        act('betreiber_setzen', { p_mail: mail, p_an: an }, an ? `${name} ist jetzt Admin.` : `${name} ist kein Admin mehr.`);
      }
    }
  });
  $('admAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const mail = $('admMail').value.trim().toLowerCase();
    const name = $('admName').value.trim();
    if (!MAIL.test(mail)) { msg('Bitte eine gültige Google-Adresse eingeben.', true); return; }
    act('zulassen', { p_mail: mail, p_name: name }, `${name || mail} ist freigeschaltet und kann sich jetzt mit Google anmelden.`).then((ok) => {
      if (!ok) return;
      $('admMail').value = '';
      $('admName').value = '';
    });
  });
}
