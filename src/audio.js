// Aufnehmen, umdrehen, abspielen. Alles bleibt im Speicher des Geräts, nichts wird hochgeladen.
//
// Ein Clip: { id, vor, rueck, dauer, peaks }
//   vor    AudioBuffer wie aufgenommen (Stille am Anfang und Ende abgeschnitten, Lautstärke angeglichen)
//   rueck  derselbe Ton rückwärts
//   peaks  Lautstärke in 160 Abschnitten (0..1) für die Wellenform

export const MAX_SEC = 20;          // längste Aufnahme
export const BITRATE = 128000;     // bit/s, mehr als genug für Sprache
const ZIEL_SPITZE = 0.89;          // Lautstärke angleichen: lauteste Stelle auf etwa -1 dB
const MAX_VERSTAERKUNG = 12;       // höchstens 12-fach (+21,6 dB) anheben, sonst wird Rauschen laut

let ctx = null;
export function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg;codecs=opus'];
  for (const m of opts) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* alt */ } }
  return '';
}

let clipNr = 0;

/**
 * Startet eine Aufnahme. onLevel(0..1) meldet laufend die Lautstärke, onTime(sek) die Dauer.
 * laut: laute Umgebung. Dann bleiben die Sprachfilter des Browsers an (Echo- und Rauschunterdrückung,
 * automatische Lautstärke). Sonst sind sie aus: Die Filter schneiden leise Silbenanfänge und Ausklänge ab,
 * und das klingt rückwärts abgehackt. Die Lautstärke gleicht die App danach selbst an.
 * Rückgabe: { stop(): Promise<Clip|null>, cancel() }. Nach MAX_SEC hört sie von selbst auf (onAutoStop).
 */
export async function record({ onLevel, onTime, onAutoStop, laut = false } = {}) {
  const ac = audioCtx();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: laut, noiseSuppression: laut, autoGainControl: laut, channelCount: 1 },
  });
  const mime = pickMime();
  let rec;
  try { rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: BITRATE }); }
  catch { rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };

  const src = ac.createMediaStreamSource(stream);
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const t0 = performance.now();
  let raf = 0;
  let stopped = false;
  const tick = () => {
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    onLevel?.(Math.min(1, Math.sqrt(s / buf.length) * 4));
    const sec = (performance.now() - t0) / 1000;
    onTime?.(sec);
    if (sec >= MAX_SEC && !stopped) { onAutoStop?.(); return; }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const done = new Promise((res) => { rec.onstop = () => res(); });
  rec.start(100);

  const cleanup = () => {
    cancelAnimationFrame(raf);
    try { src.disconnect(); } catch { /* egal */ }
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    async stop() {
      if (stopped) return null;
      stopped = true;
      if (rec.state !== 'inactive') rec.stop();
      await done;
      cleanup();
      const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
      return makeClip(await decode(blob));
    },
    cancel() {
      if (stopped) return;
      stopped = true;
      try { if (rec.state !== 'inactive') rec.stop(); } catch { /* egal */ }
      cleanup();
    },
  };
}

async function decode(blob) {
  const ab = await blob.arrayBuffer();
  const ac = audioCtx();
  // ältere Safari kennen nur die Fassung mit Rückruf
  return new Promise((res, rej) => {
    const p = ac.decodeAudioData(ab, res, rej);
    if (p && p.then) p.then(res, rej);
  });
}

/** Stille am Anfang und Ende abschneiden (sonst beginnt die Rückwärts-Fassung mit einer Pause) */
function trim(buffer) {
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const win = Math.max(1, Math.round(sr * 0.01));
  let peak = 0;
  for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  const thr = Math.max(0.01, peak * 0.06);
  const rms = (i) => { let s = 0; const end = Math.min(ch.length, i + win); for (let j = i; j < end; j++) s += ch[j] * ch[j]; return Math.sqrt(s / (end - i || 1)); };
  let a = 0;
  while (a < ch.length && rms(a) < thr) a += win;
  let b = ch.length - win;
  while (b > a && rms(b) < thr) b -= win;
  const pad = Math.round(sr * 0.12);
  a = Math.max(0, a - pad);
  b = Math.min(ch.length, b + win + pad);
  if (b - a < sr * 0.2) return buffer; // fast nur Stille: so lassen
  const out = audioCtx().createBuffer(buffer.numberOfChannels, b - a, sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).subarray(a, b));
  return out;
}

/** Lautstärke angleichen: lauteste Stelle auf ZIEL_SPITZE, höchstens MAX_VERSTAERKUNG-fach, nie leiser machen */
function angleichen(buffer) {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  }
  if (peak < 1e-4) return buffer;
  const g = Math.min(MAX_VERSTAERKUNG, ZIEL_SPITZE / peak);
  if (g <= 1.02) return buffer;
  const out = audioCtx().createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c), dst = out.getChannelData(c);
    for (let i = 0; i < src.length; i++) dst[i] = src[i] * g;
  }
  return out;
}

function reversed(buffer) {
  const out = audioCtx().createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0, n = src.length; i < n; i++) dst[i] = src[n - 1 - i];
  }
  return out;
}

function peaksOf(buffer, n = 160) {
  const ch = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / n));
  const out = new Array(n).fill(0);
  let max = 0;
  for (let k = 0; k < n; k++) {
    let m = 0;
    const end = Math.min(ch.length, (k + 1) * step);
    for (let i = k * step; i < end; i++) { const a = Math.abs(ch[i]); if (a > m) m = a; }
    out[k] = m;
    if (m > max) max = m;
  }
  return out.map((v) => (max ? v / max : 0));
}

function makeClip(raw) {
  const vor = angleichen(trim(raw));
  return { id: `c${++clipNr}`, vor, rueck: reversed(vor), dauer: vor.duration, peaks: peaksOf(vor) };
}

// ---------------------------------------------------------------- Abspielen
// Es läuft immer nur ein Ton. listeners bekommen { id, richtung, anteil } bzw. null am Ende.
let now = null; // { src, id, richtung, start, dauer, rate, loop }
const listeners = new Set();
export function onPlayback(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(v) { listeners.forEach((fn) => fn(v)); }

let raf = 0;
function loop() {
  if (!now) return;
  const ac = audioCtx();
  let t = (ac.currentTime - now.start) * now.rate;
  if (now.loop) t %= now.dauer;
  emit({ id: now.id, richtung: now.richtung, anteil: Math.min(1, t / now.dauer) });
  raf = requestAnimationFrame(loop);
}

export function stop() {
  cancelAnimationFrame(raf);
  if (now) { try { now.src.onended = null; now.src.stop(); } catch { /* schon aus */ } }
  now = null;
  emit(null);
}

/** richtung: 'vor' oder 'rueck'. Gleicher Knopf noch einmal = Stopp. */
export function play(clip, richtung, { rate = 1, loop: wiederholen = false } = {}) {
  if (now && now.id === clip.id && now.richtung === richtung) { stop(); return false; }
  stop();
  const ac = audioCtx();
  const src = ac.createBufferSource();
  src.buffer = richtung === 'rueck' ? clip.rueck : clip.vor;
  src.playbackRate.value = rate;
  src.loop = wiederholen;
  src.connect(ac.destination);
  src.onended = () => { if (now?.src === src) stop(); };
  src.start();
  now = { src, id: clip.id, richtung, start: ac.currentTime, dauer: clip.dauer, rate, loop: wiederholen };
  raf = requestAnimationFrame(loop);
  return true;
}

export const playing = () => (now ? { id: now.id, richtung: now.richtung } : null);
