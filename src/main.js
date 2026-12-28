// Reverse: das Rückwärts-Sprechspiel.
//
// Ablauf einer Runde (ein Handy, das herumgereicht wird):
//   1 geheim      Der Vorgeber nimmt heimlich ein Wort oder einen kurzen Satz auf. Die App dreht es um.
//   2 raten       Die Mitspieler hören nur die umgedrehte Aufnahme (beliebig oft), sprechen sie nach und hören
//                 ihre eigene Aufnahme rückwärts: so wird das Wort verständlich. Neu aufnehmen geht beliebig oft.
//   3 aufloesung  Das Original wird vorwärts abgespielt, richtige Tipps bekommen Punkte.
//
// Aufnahmen bleiben nur im Speicher dieses Geräts, bis die Seite neu geladen wird. Gespeichert werden
// nur die Namen und Punkte der Spieler (localStorage).
import '@fontsource/unbounded/600.css';
import '@fontsource/unbounded/800.css';
import './style.css';
import { startAccount, signOut } from './auth/account.js';
import { initAdmin } from './auth/admin.js';
import { record, play, stop, onPlayback, playing, canRecord, audioCtx, MAX_SEC } from './audio.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------------------------------------------------------------- Zustand
const SPEICHER = 'reverse:spiel';
const S = {
  spieler: [],          // { name, punkte }
  runde: 0,
  vorgeber: 0,          // Index in spieler
  schritt: 'start',     // start | geheim | raten | aufloesung | ende
  original: null,       // Clip: die Aufnahme des Vorgebers (die Mitspieler hören sie nur rückwärts)
  versuche: [],         // { id, name, clip, tipp }, je Spieler höchstens einer (neu aufnehmen ersetzt ihn)
  wer: '',              // wer nimmt gerade einen Versuch auf
  loesung: '',          // was war der Satz (tippt der Vorgeber bei der Auflösung)
  richtig: new Set(),   // Namen mit richtigem Tipp
  langsam: false,       // Rätsel anhören: 0,8-fache Geschwindigkeit
  schleife: false,      // Rätsel anhören: endlos wiederholen
  hilfe: false,
  laut: false,          // laute Umgebung: Sprachfilter des Browsers an (gespeichert)
};
const clips = new Map(); // id -> Clip
let aufnahme = null;     // { ziel, handle, sek }

function laden() {
  try {
    const d = JSON.parse(localStorage.getItem(SPEICHER) || 'null');
    if (d && Array.isArray(d.spieler)) {
      S.spieler = d.spieler.filter((p) => p && typeof p.name === 'string').map((p) => ({ name: p.name.slice(0, 24), punkte: Number(p.punkte) || 0 }));
      S.runde = Number(d.runde) || 0;
      S.vorgeber = Number(d.vorgeber) || 0;
      S.laut = !!d.laut;
    }
  } catch { /* privates Fenster */ }
}
function sichern() {
  try { localStorage.setItem(SPEICHER, JSON.stringify({ spieler: S.spieler, runde: S.runde, vorgeber: S.vorgeber, laut: S.laut })); } catch { /* egal */ }
}

const vorgeberName = () => S.spieler[S.vorgeber]?.name || 'Vorgeber';
const mitspieler = () => S.spieler.filter((_, i) => i !== S.vorgeber).map((p) => p.name);

// ---------------------------------------------------------------- Hinweise
let toastT = 0;
function toast(text, bad = false) {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.classList.remove('hidden');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.add('hidden'), 3800);
}

// Bildschirm anlassen, solange eine Runde läuft
let wake = null;
async function wachHalten(an) {
  try {
    if (an && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    if (!an && wake) { await wake.release(); wake = null; }
  } catch { /* nicht unterstützt */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.schritt !== 'start' && S.schritt !== 'ende') wachHalten(true); });

// ---------------------------------------------------------------- Bausteine
const ICON = {
  rec: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 1 0-7 0v5A3.5 3.5 0 0 0 12 15Zm6-3.5a6 6 0 0 1-12 0H4.5a7.5 7.5 0 0 0 6.75 7.46V21h1.5v-2.04a7.5 7.5 0 0 0 6.75-7.46H18Z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  vor: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5Z"/></svg>',
  rueck: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.5 6v12L3 12l8.5-6Zm9.5 0v12l-8.5-6L21 6Z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6 6.4 5Z"/></svg>',
};

function sek(t) { return `${t.toFixed(1).replace('.', ',')} s`; }

function schritte() {
  const liste = [['geheim', 'Aufnehmen'], ['raten', 'Nachsprechen'], ['aufloesung', 'Auflösung']];
  const pos = liste.findIndex(([k]) => k === S.schritt);
  return `<ol class="steps" aria-label="Ablauf der Runde">${liste.map(([k, t], i) =>
    `<li class="${i < pos ? 'done' : i === pos ? 'now' : ''}" ${i === pos ? 'aria-current="step"' : ''}><span>${i + 1}</span>${t}</li>`).join('')}</ol>`;
}

function kopf() {
  return `<header class="round-head">
    <div><small>Runde ${S.runde}</small><b>${esc(vorgeberName())}</b><small>gibt vor</small></div>
    <button class="icon-btn" data-act="abbrechen" aria-label="Runde abbrechen">${ICON.x}</button>
  </header>${schritte()}`;
}

/** großer Aufnahmeknopf für ziel ('original' | 'versuch') */
function recKnopf(ziel, text) {
  const an = aufnahme?.ziel === ziel;
  return `<div class="rec-wrap">
    <button class="rec ${an ? 'on' : ''}" data-act="rec" data-ziel="${ziel}" aria-label="${an ? 'Aufnahme beenden' : esc(text)}">
      <span class="rec-ring"></span>${an ? ICON.stop : ICON.rec}
    </button>
    <p class="rec-label" id="rec-label-${ziel}">${an ? `Aufnahme läuft … <b>${sek(aufnahme.sek || 0)}</b>` : esc(text)}</p>
    ${an ? '' : `<button class="chip small ${S.laut ? 'on' : ''}" data-act="laut" aria-pressed="${S.laut}">Laute Umgebung: ${S.laut ? 'an' : 'aus'}</button>`}
    ${an ? `<button class="btn ghost mini" data-act="rec-abbrechen">Verwerfen</button>` : ''}
  </div>`;
}

/**
 * Karte für einen Clip mit Wellenform und Knöpfen. haupt: welcher Knopf groß ist ('rueck' | 'vor').
 * nur: nur diese Richtung anbieten (das Rätsel gibt es für die Mitspieler nur rückwärts), mit eigener Beschriftung.
 * neu: HTML eines Knopfs zum Neuaufnehmen.
 */
function clipKarte(clip, { titel = '', haupt = 'rueck', neu = '', klein = false, nur = '', nurText = '' } = {}) {
  clips.set(clip.id, clip);
  const p = playing();
  const an = (d) => p && p.id === clip.id && p.richtung === d;
  const knopf = (d, gross, text) => {
    const icon = nur ? 'vor' : d; // das Rätsel zeigt ein schlichtes Abspielen-Zeichen
    return `<button class="play ${d} ${gross ? 'big' : ''} ${an(d) ? 'on' : ''}" data-act="play" data-clip="${clip.id}" data-dir="${d}" data-icon="${icon}">
      ${an(d) ? ICON.pause : ICON[icon]}<span>${text || (d === 'rueck' ? 'Rückwärts' : 'Normal')}</span></button>`;
  };
  const knoepfe = nur ? knopf(nur, true, nurText)
    : haupt === 'rueck' ? knopf('rueck', true) + knopf('vor', false) : knopf('vor', true) + knopf('rueck', false);
  return `<div class="clip ${klein ? 'small' : ''}" data-clipcard="${clip.id}">
    ${titel ? `<div class="clip-title"><b>${titel}</b><small>${sek(clip.dauer)}</small></div>` : ''}
    <canvas class="wave" data-wave="${clip.id}" ${nur === 'rueck' ? 'data-gespiegelt="1"' : ''} height="64" aria-hidden="true"></canvas>
    <div class="clip-btns">${knoepfe}</div>
    ${neu}
  </div>`;
}
const neuKnopf = (attr) => `<button class="btn ghost mini" ${attr}>Neu aufnehmen</button>`;

function uebenLeiste() {
  return `<div class="toggles">
    <button class="chip ${S.langsam ? 'on' : ''}" data-act="langsam" aria-pressed="${S.langsam}">Langsam 0,8×</button>
    <button class="chip ${S.schleife ? 'on' : ''}" data-act="schleife" aria-pressed="${S.schleife}">Endlos</button>
  </div>`;
}

// ---------------------------------------------------------------- Bildschirme
function startSeite() {
  const liste = S.spieler.map((p, i) => `<li><span class="avatar" style="--h:${(i * 67) % 360}">${esc(p.name.charAt(0).toUpperCase())}</span>
      <b>${esc(p.name)}</b><em>${p.punkte} P</em>
      <button class="icon-btn small" data-act="spieler-weg" data-i="${i}" aria-label="${esc(p.name)} entfernen">${ICON.x}</button></li>`).join('');
  return `<section class="start">
    <div class="logo" aria-label="Reverse"><span>REVERSE</span><span aria-hidden="true">REVERSE</span></div>
    <p class="tagline">Sprich rückwärts. Hör vorwärts. <b>Rate, was es war.</b></p>

    <div class="card">
      <h2>Wer spielt mit?</h2>
      <form class="add" data-form="spieler" autocomplete="off">
        <input id="neuName" type="text" maxlength="24" placeholder="Name" aria-label="Name" />
        <button class="btn" type="submit">Dazu</button>
      </form>
      ${S.spieler.length ? `<ul class="players">${liste}</ul>` : '<p class="muted">Tragt eure Namen ein. Ab zwei Leuten macht es richtig Spaß.</p>'}
      ${S.spieler.some((p) => p.punkte) ? '<button class="btn ghost mini" data-act="punkte-null">Punkte auf 0</button>' : ''}
    </div>

    <div class="card setting">
      <div><b>Laute Umgebung</b><p class="muted">An: Der Browser filtert Hintergrundlärm und Echo heraus, etwa bei Musik oder vielen Leuten. Aus: natürlicher Klang, rückwärts deutlich besser.</p></div>
      <button class="switch ${S.laut ? 'on' : ''}" data-act="laut" role="switch" aria-checked="${S.laut}" aria-label="Laute Umgebung"><i></i></button>
    </div>

    <button class="btn primary huge" data-act="runde" ${S.spieler.length ? '' : 'disabled'}>Runde starten</button>
    ${S.spieler.length ? `<p class="muted center">Als Nächstes gibt <b>${esc(S.spieler[S.vorgeber % S.spieler.length].name)}</b> vor.</p>` : ''}

    <details class="card how" ${S.hilfe ? 'open' : ''}>
      <summary>So geht's</summary>
      <ol>
        <li><b>Aufnehmen:</b> Wer vorgibt, nimmt heimlich ein Wort oder einen kurzen Satz auf. Die App dreht die Aufnahme um.</li>
        <li><b>Anhören:</b> Das Handy geht reihum. Die anderen hören nur die umgedrehte Aufnahme, so oft sie wollen.</li>
        <li><b>Nachsprechen:</b> Jeder spricht das Rückwärts-Kauderwelsch nach. Die App spielt die eigene Aufnahme rückwärts ab, und plötzlich wird das Wort verständlich. Neu aufnehmen geht beliebig oft.</li>
        <li><b>Auflösung:</b> Das Original wird abgespielt. Richtiger Tipp: 2 Punkte. Der Vorgeber bekommt 1 Punkt, wenn jemand richtig lag.</li>
      </ol>
      <p class="muted">Aufnahmen bleiben nur auf diesem Handy und sind nach dem Neuladen weg. Nichts wird hochgeladen.</p>
    </details>
  </section>`;
}

function geheimSeite() {
  return `${kopf()}<section class="step">
    <p class="kicker">Psst … nur für ${esc(vorgeberName())}</p>
    <h1>Nimm heimlich ein Wort oder einen kurzen Satz auf.</h1>
    <p class="muted">Die anderen bekommen deine Aufnahme nur rückwärts zu hören. Kurz ist leichter, zum Beispiel „Bananenbrot“ oder „Guten Morgen“.</p>
    ${S.original
      ? `${clipKarte(S.original, { titel: 'Deine Aufnahme', haupt: 'rueck', neu: neuKnopf('data-act="neu-original"') })}
         <p class="hint">So hören es die anderen: <b>Rückwärts</b>.</p>
         <button class="btn primary huge" data-act="weiter" data-zu="raten">Fertig, Handy weitergeben</button>`
      : recKnopf('original', 'Tippen und heimlich aufnehmen')}
  </section>`;
}

function ratenSeite() {
  const namen = mitspieler();
  const alle = [...namen, 'Gast'];
  if (!alle.includes(S.wer)) S.wer = namen[0] || 'Gast';
  const hat = (n) => S.versuche.some((v) => v.name === n);
  const chips = alle.map((n) => `<button class="chip ${S.wer === n ? 'on' : ''}" data-act="wer" data-name="${esc(n)}" aria-pressed="${S.wer === n}">${esc(n)}${hat(n) ? ' ✓' : ''}</button>`).join('');
  const versuche = S.versuche.map((v) => `<li class="attempt">
      <div class="attempt-head"><b>${esc(v.name)}</b>
        <button class="icon-btn small" data-act="versuch-weg" data-id="${v.id}" aria-label="Aufnahme von ${esc(v.name)} löschen">${ICON.x}</button></div>
      ${clipKarte(v.clip, { haupt: 'rueck', klein: true, neu: neuKnopf(`data-act="neu-versuch" data-name="${esc(v.name)}"`) })}
      <input class="tipp" data-tipp="${v.id}" type="text" maxlength="80" placeholder="Was verstehst du?" value="${esc(v.tipp)}" aria-label="Tipp von ${esc(v.name)}" />
    </li>`).join('');
  return `${kopf()}<section class="step">
    <p class="kicker">Rätsel von ${esc(vorgeberName())}</p>
    <h1>Hör gut hin und sprich es nach.</h1>
    ${clipKarte(S.original, { titel: 'Das Rätsel', nur: 'rueck', nurText: 'Rätsel anhören' })}
    ${uebenLeiste()}
    <div class="card">
      <h2>Wer ist dran?</h2>
      <div class="chips" role="group" aria-label="Wer spricht nach?">${chips}</div>
      ${recKnopf('versuch', hat(S.wer) ? `${S.wer}: neu aufnehmen` : `${S.wer}: nachsprechen`)}
      <p class="muted center">Deine Aufnahme wird gleich danach rückwärts abgespielt. So wird das Wort verständlich.</p>
    </div>
    ${S.versuche.length ? `<ul class="attempts">${versuche}</ul>` : ''}
    <button class="btn primary huge" data-act="weiter" data-zu="aufloesung">Auflösen</button>
  </section>`;
}

function aufloesungSeite() {
  const namen = mitspieler();
  const chips = namen.map((n) => `<button class="chip ${S.richtig.has(n) ? 'on good' : ''}" data-act="richtig" data-name="${esc(n)}" aria-pressed="${S.richtig.has(n)}">${esc(n)}</button>`).join('');
  const tipps = S.versuche.filter((v) => v.tipp.trim()).map((v) => `<li><b>${esc(v.name)}:</b> ${esc(v.tipp)}</li>`).join('');
  return `${kopf()}<section class="step">
    <p class="kicker">Auflösung</p>
    <h1>Das war das Original:</h1>
    ${clipKarte(S.original, { titel: `${esc(vorgeberName())}, vorwärts`, haupt: 'vor' })}
    <input class="loesung" data-loesung type="text" maxlength="100" placeholder="Satz eintippen (freiwillig)" value="${esc(S.loesung)}" aria-label="Lösung" />
    ${tipps ? `<div class="card"><h2>Eure Tipps</h2><ul class="tipps">${tipps}</ul></div>` : ''}
    ${namen.length ? `<div class="card">
      <h2>Wer lag richtig?</h2>
      <div class="chips" role="group" aria-label="Wer lag richtig?">${chips}</div>
      <p class="muted">Richtig: 2 Punkte. ${esc(vorgeberName())} bekommt 1 Punkt, wenn jemand richtig lag.</p>
    </div>` : ''}
    <button class="btn primary huge" data-act="naechste">Punkte eintragen und nächste Runde</button>
    <button class="btn ghost" data-act="ende">Spiel beenden</button>
  </section>`;
}

function endeSeite() {
  const rang = [...S.spieler].sort((a, b) => b.punkte - a.punkte);
  const max = rang[0]?.punkte || 0;
  return `<section class="end">
    <div class="logo small" aria-label="Reverse"><span>REVERSE</span><span aria-hidden="true">REVERSE</span></div>
    <h1>${max ? `${esc(rang.filter((p) => p.punkte === max).map((p) => p.name).join(' & '))} gewinnt!` : 'Spiel beendet'}</h1>
    <ol class="ranking">${rang.map((p, i) => `<li class="${p.punkte === max && max ? 'top' : ''}"><span>${i + 1}</span><b>${esc(p.name)}</b><em>${p.punkte} P</em></li>`).join('')}</ol>
    <button class="btn primary huge" data-act="neues-spiel">Neues Spiel</button>
    <button class="btn ghost" data-act="zum-start">Weiterspielen</button>
  </section>`;
}

const SEITEN = { start: startSeite, geheim: geheimSeite, raten: ratenSeite, aufloesung: aufloesungSeite, ende: endeSeite };

function render({ nachOben = false } = {}) {
  const el = $('screen');
  el.dataset.schritt = S.schritt;
  el.innerHTML = SEITEN[S.schritt]();
  zeichneAlle();
  if (nachOben) window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------------------------------------------------------------- Wellenform
function zeichne(canvas, fortschritt = null) {
  const clip = clips.get(canvas.dataset.wave);
  if (!clip) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const grund = css.getPropertyValue('--wave').trim() || '#3b3157';
  const farbe = fortschritt?.richtung === 'rueck' ? css.getPropertyValue('--pink').trim() : css.getPropertyValue('--cyan').trim();
  // das Rätsel zeigt die umgedrehte Welle und läuft von links nach rechts
  const gespiegelt = canvas.dataset.gespiegelt === '1';
  const peaks = gespiegelt ? [...clip.peaks].reverse() : clip.peaks;
  const richtung = gespiegelt ? 'vor' : fortschritt?.richtung;
  const n = peaks.length;
  const bw = w / n;
  for (let i = 0; i < n; i++) {
    // rückwärts läuft der Fortschritt von rechts nach links
    const x = i / n;
    let aktiv = false;
    if (fortschritt) aktiv = richtung === 'rueck' ? x >= 1 - fortschritt.anteil : x <= fortschritt.anteil;
    const v = Math.max(0.06, peaks[i]);
    const bh = v * (h - 6);
    g.fillStyle = aktiv ? farbe : grund;
    g.beginPath();
    const r = Math.min(bw * 0.35, 2.5);
    const bx = i * bw + bw * 0.18, by = (h - bh) / 2, bwi = bw * 0.64;
    if (g.roundRect) g.roundRect(bx, by, bwi, bh, r); else g.rect(bx, by, bwi, bh);
    g.fill();
  }
}
function zeichneAlle() {
  document.querySelectorAll('canvas[data-wave]').forEach((c) => zeichne(c));
}
onPlayback((st) => {
  if (!st) {
    zeichneAlle();
    // Knöpfe zurück auf Abspielen
    document.querySelectorAll('button.play.on').forEach((b) => { b.classList.remove('on'); b.firstElementChild.outerHTML = ICON[b.dataset.icon || b.dataset.dir]; });
    return;
  }
  document.querySelectorAll(`canvas[data-wave="${st.id}"]`).forEach((c) => zeichne(c, st));
});
let rT = 0;
window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(zeichneAlle, 120); });

// ---------------------------------------------------------------- Aufnehmen
async function aufnahmeStarten(ziel) {
  if (!canRecord()) { toast('Dieses Gerät oder dieser Browser kann nicht aufnehmen.', true); return; }
  if (!window.isSecureContext) { toast('Aufnehmen geht nur über eine sichere Adresse (https).', true); return; }
  stop();
  audioCtx();
  aufnahme = { ziel, handle: null, sek: 0 };
  render();
  try {
    aufnahme.handle = await record({
      laut: S.laut,
      onLevel: (l) => document.querySelector('.rec.on')?.style.setProperty('--lvl', l.toFixed(3)),
      onTime: (t) => {
        if (!aufnahme) return;
        aufnahme.sek = t;
        const el = $(`rec-label-${ziel}`);
        if (el) el.innerHTML = `Aufnahme läuft … <b>${sek(t)}</b>${t > MAX_SEC - 5 ? ' (gleich Schluss)' : ''}`;
      },
      onAutoStop: () => aufnahmeBeenden(),
    });
  } catch (e) {
    aufnahme = null;
    render();
    const name = e?.name || '';
    toast(name === 'NotAllowedError' || name === 'SecurityError'
      ? 'Das Mikrofon ist nicht erlaubt. Bitte in den Browser-Einstellungen für diese Seite freigeben.'
      : name === 'NotFoundError' ? 'Kein Mikrofon gefunden.' : 'Aufnahme konnte nicht starten.', true);
  }
}

async function aufnahmeBeenden() {
  const a = aufnahme;
  if (!a?.handle) return;
  aufnahme = null;
  const label = $(`rec-label-${a.ziel}`);
  if (label) label.textContent = 'Wird umgedreht …';
  let clip = null;
  try { clip = await a.handle.stop(); } catch { clip = null; }
  if (!clip || clip.dauer < 0.25) {
    render();
    toast('Da war nichts zu hören. Bitte noch einmal, etwas lauter.', true);
    return;
  }
  if (a.ziel === 'original') S.original = clip;
  else if (a.ziel === 'versuch') {
    // je Spieler eine Aufnahme: neu aufnehmen ersetzt die alte, der Tipp bleibt
    const name = S.wer || 'Gast';
    const alt = S.versuche.find((v) => v.name === name);
    S.versuche = S.versuche.filter((v) => v !== alt);
    S.versuche.unshift({ id: clip.id, name, clip, tipp: alt?.tipp || '' });
  }
  render();
  // gleich zum Hören: rückwärts, denn darum geht es
  abspielen(clip, 'rueck');
}

function aufnahmeVerwerfen() {
  aufnahme?.handle?.cancel();
  aufnahme = null;
  render();
}

function abspielen(clip, richtung) {
  audioCtx();
  const ueben = S.schritt === 'raten' && clip === S.original; // Rätsel anhören: langsamer und endlos möglich
  const lief = play(clip, richtung, { rate: ueben && S.langsam ? 0.8 : 1, loop: ueben && S.schleife });
  // Knöpfe dieses Clips umschalten, ohne alles neu zu zeichnen
  document.querySelectorAll('button.play').forEach((b) => {
    const an = lief && b.dataset.clip === clip.id && b.dataset.dir === richtung;
    b.classList.toggle('on', an);
    b.firstElementChild.outerHTML = an ? ICON.pause : ICON[b.dataset.icon || b.dataset.dir];
  });
}

// ---------------------------------------------------------------- Ablauf
function neueRunde() {
  if (!S.spieler.length) return;
  stop();
  S.vorgeber %= S.spieler.length;
  S.runde += 1;
  Object.assign(S, { schritt: 'geheim', original: null, versuche: [], wer: '', loesung: '', richtig: new Set() });
  clips.clear();
  sichern();
  wachHalten(true);
  render({ nachOben: true });
}

function weiter(zu) {
  stop();
  if (zu === 'raten' && !S.original) return;
  S.schritt = zu;
  render({ nachOben: true });
}

function punkteEintragen() {
  const namen = new Set(mitspieler());
  let treffer = 0;
  for (const p of S.spieler) if (namen.has(p.name) && S.richtig.has(p.name)) { p.punkte += 2; treffer++; }
  if (treffer && S.spieler[S.vorgeber]) S.spieler[S.vorgeber].punkte += 1;
  S.vorgeber = (S.vorgeber + 1) % Math.max(1, S.spieler.length);
  sichern();
}

function zumStart() {
  stop();
  aufnahme?.handle?.cancel();
  aufnahme = null;
  Object.assign(S, { schritt: 'start', original: null, versuche: [], richtig: new Set() });
  clips.clear();
  wachHalten(false);
  render({ nachOben: true });
}

// ---------------------------------------------------------------- Bedienung
$('screen').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  switch (act) {
    case 'rec':
      if (aufnahme?.ziel === b.dataset.ziel) aufnahmeBeenden();
      else if (!aufnahme) aufnahmeStarten(b.dataset.ziel);
      break;
    case 'rec-abbrechen': aufnahmeVerwerfen(); break;
    case 'play': { const c = clips.get(b.dataset.clip); if (c) abspielen(c, b.dataset.dir); break; }
    case 'neu-original': stop(); S.original = null; render(); break;
    case 'neu-versuch': if (!aufnahme) { S.wer = b.dataset.name; aufnahmeStarten('versuch'); } break;
    case 'laut': S.laut = !S.laut; sichern(); render(); toast(S.laut ? 'Laute Umgebung an: Filter gegen Lärm und Echo sind aktiv.' : 'Laute Umgebung aus: natürlicher Klang.'); break;
    case 'langsam': S.langsam = !S.langsam; stop(); render(); break;
    case 'schleife': S.schleife = !S.schleife; stop(); render(); break;
    case 'weiter': weiter(b.dataset.zu); break;
    case 'wer': S.wer = b.dataset.name; render(); break;
    case 'versuch-weg': S.versuche = S.versuche.filter((v) => v.id !== b.dataset.id); stop(); render(); break;
    case 'richtig': {
      const n = b.dataset.name;
      if (S.richtig.has(n)) S.richtig.delete(n); else S.richtig.add(n);
      b.classList.toggle('on', S.richtig.has(n));
      b.classList.toggle('good', S.richtig.has(n));
      b.setAttribute('aria-pressed', String(S.richtig.has(n)));
      break;
    }
    case 'naechste': punkteEintragen(); neueRunde(); break;
    case 'ende': punkteEintragen(); stop(); S.schritt = 'ende'; wachHalten(false); render({ nachOben: true }); break;
    case 'abbrechen': if (confirm('Runde abbrechen? Die Aufnahmen dieser Runde gehen verloren.')) zumStart(); break;
    case 'runde': neueRunde(); break;
    case 'spieler-weg': {
      const i = Number(b.dataset.i);
      S.spieler.splice(i, 1);
      if (S.vorgeber >= S.spieler.length) S.vorgeber = 0;
      sichern(); render();
      break;
    }
    case 'punkte-null': if (confirm('Alle Punkte auf 0 setzen?')) { S.spieler.forEach((p) => { p.punkte = 0; }); sichern(); render(); } break;
    case 'neues-spiel': S.spieler.forEach((p) => { p.punkte = 0; }); S.runde = 0; S.vorgeber = 0; sichern(); zumStart(); break;
    case 'zum-start': zumStart(); break;
    default: break;
  }
});

$('screen').addEventListener('submit', (e) => {
  if (e.target.dataset.form !== 'spieler') return;
  e.preventDefault();
  const inp = $('neuName');
  const name = inp.value.trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!name) return;
  if (S.spieler.some((p) => p.name.toLowerCase() === name.toLowerCase())) { toast(`${name} spielt schon mit.`); return; }
  S.spieler.push({ name, punkte: 0 });
  sichern();
  render();
  $('neuName')?.focus();
});

$('screen').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.tipp) { const v = S.versuche.find((x) => x.id === t.dataset.tipp); if (v) v.tipp = t.value; }
  if (t.hasAttribute('data-loesung')) S.loesung = t.value;
});
$('screen').addEventListener('toggle', (e) => { if (e.target.classList?.contains('how')) S.hilfe = e.target.open; }, true);

// Konto oben rechts
$('acctBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const p = $('acctPanel');
  p.classList.toggle('hidden');
  $('acctBtn').setAttribute('aria-expanded', String(!p.classList.contains('hidden')));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#acct')) { $('acctPanel').classList.add('hidden'); $('acctBtn').setAttribute('aria-expanded', 'false'); }
});
$('btnLogout').addEventListener('click', signOut);
$('btnAdmin').addEventListener('click', () => $('acctPanel').classList.add('hidden'));

// ---------------------------------------------------------------- Start
if ('serviceWorker' in navigator && !import.meta.env.DEV) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

laden();
startAccount((acc, first) => {
  if (!acc.local) initAdmin();
  $('acct').classList.toggle('hidden', !!acc.local);
  if (first) render();
});
