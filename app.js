import { Tracker, speedOf } from './tracker.js';
import { DemoScene } from './demo.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const FT = 0.3048;
const UNITS = {
  mph: { k: 2.236936, len: 'ft', m: FT }, 'km/h': { k: 3.6, len: 'm', m: 1 },
  'm/s': { k: 1, len: 'm', m: 1 },
};
// size in metres; max is the top of the speed scale in m/s
const OBJECTS = {
  Car: { size: 4.5, dim: 'along', name: 'Real length', max: 45 },
  Bike: { size: 1.75, dim: 'along', name: 'Real length', max: 18 },
  Person: { size: 1.72, dim: 'height', name: 'Real height', max: 12 },
  Ball: { size: 0.22, dim: 'across', name: 'Real width', max: 45 },
  Other: { size: 2, dim: 'along', name: 'Real length', max: 45 },
};

// ---------- saved state ----------
const store = {
  unit: /^en-(US|GB)$/.test(navigator.language) ? 'mph' : 'km/h',
  object: 'Car', sizes: {}, dist: 30.48, log: [],
};
try { Object.assign(store, JSON.parse(localStorage.getItem('farspeed'))); } catch {}
if (!UNITS[store.unit]) store.unit = 'mph';
if (!OBJECTS[store.object]) store.object = 'Car';
const save = () => { try { localStorage.setItem('farspeed', JSON.stringify(store)); } catch {} };
const obj = () => ({ ...OBJECTS[store.object], size: store.sizes[store.object] || OBJECTS[store.object].size });

// ---------- readout ----------
let shown = 0, scale = 45;
const fmt = (mps) => {
  const v = mps * UNITS[store.unit].k;
  return v < 9.95 ? v.toFixed(1) : String(Math.round(v));
};
function show(mps, note, live = false, max = 45) {
  shown = mps; scale = max;
  $('#speed').textContent = mps ? fmt(mps) : '0';
  $('#fill').style.clipPath = `inset(0 ${100 - Math.min(100, (mps / max) * 100)}% 0 0)`;
  $('#readout').classList.toggle('live', live);
  if (note != null) $('#note').textContent = note;
}
function addReading(mps, what) {
  store.log.unshift({ mps, what, at: Date.now() });
  store.log.length = Math.min(store.log.length, 50);
  save(); renderLog();
}
function renderLog() {
  $('#log').hidden = !store.log.length;
  $('#list').replaceChildren(...store.log.map((r) => {
    const li = document.createElement('li'), b = document.createElement('b'),
      s = document.createElement('span'), t = document.createElement('time');
    b.textContent = `${fmt(r.mps)} ${store.unit}`; s.textContent = r.what;
    t.textContent = new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    li.append(b, s, t); return li;
  }));
}

// ---------- settings ----------
const toLen = (m) => { const v = m / UNITS[store.unit].m; return String(+v.toFixed(v < 10 ? 2 : 1)); };
function renderSettings() {
  const u = UNITS[store.unit], o = obj();
  $('#unit').textContent = store.unit;
  $('#size-unit').textContent = $('#dist-unit').textContent = u.len;
  $('#size-name').textContent = o.name;
  $('#size').value = toLen(o.size); $('#dist').value = toLen(store.dist);
  for (const b of $$('.chips button')) b.setAttribute('aria-pressed', b.textContent === store.object);
}
for (const name of Object.keys(OBJECTS)) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => { store.object = name; save(); renderSettings(); };
  $('.chips').append(b);
}
$('#unit').onclick = () => {
  const k = Object.keys(UNITS);
  store.unit = k[(k.indexOf(store.unit) + 1) % k.length];
  save(); renderSettings(); renderLog(); show(shown, null, false, scale);
};
const readLen = (input) => { const v = parseFloat(input.value); return v > 0 ? v * UNITS[store.unit].m : null; };
const setSize = (m) => { if (m) store.sizes[store.object] = m; save(); renderSettings(); };
const setDist = (m) => { if (m) store.dist = m; save(); renderSettings(); };
$('#size').onchange = (e) => setSize(readLen(e.target));
$('#dist').onchange = (e) => setDist(readLen(e.target));
for (const b of $$('[data-size]')) b.onclick = () => setSize(obj().size * (b.dataset.size > 0 ? 1.05 : 1 / 1.05));
for (const b of $$('[data-dist]')) b.onclick = () => {
  const m = UNITS[store.unit].m;
  setDist(Math.max(1, Math.round(store.dist / m) + (b.dataset.dist > 0 ? 5 : -5)) * m);
};
$('#clear').onclick = () => { store.log = []; save(); renderLog(); };

// ---------- camera ----------
const view = $('#view'), vg = view.getContext('2d'), video = $('#video');
const small = document.createElement('canvas'), sg = small.getContext('2d', { willReadFrequently: true });
let source = null, demo = null, tracker = null, zoom = 1, session = 0, wake = null, startedAt = 0;

function layout() {
  const r = $('#stage').getBoundingClientRect();
  if (!r.width) return;
  const d = Math.min(2, devicePixelRatio || 1);
  view.width = Math.round(r.width * d); view.height = Math.round(r.height * d);
  const k = 240 / Math.max(r.width, r.height);
  const w = Math.max(60, Math.round(r.width * k)), h = Math.max(60, Math.round(r.height * k));
  if (!tracker || w !== small.width || h !== small.height) {
    small.width = w; small.height = h; tracker = new Tracker(w, h);
  }
}
new ResizeObserver(layout).observe($('#stage'));

/** The part of the source image that fills the view at this zoom. */
function crop(sw, sh) {
  const a = view.width / view.height;
  let w = sw, h = sw / a;
  if (h > sh) { h = sh; w = sh * a; }
  w /= zoom; h /= zoom;
  return [(sw - w) / 2, (sh - h) / 2, w, h];
}

function frame(t) {
  if (demo) demo.draw(t);
  const sw = demo ? demo.width : video.videoWidth, sh = demo ? demo.height : video.videoHeight;
  if (!sw || !tracker || !view.width) return;
  const c = crop(sw, sh), W = small.width, H = small.height;
  vg.drawImage(source, ...c, 0, 0, view.width, view.height);
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(source, ...c, 0, 0, W, H);
  const r = tracker.process(sg.getImageData(0, 0, W, H).data, t);

  for (const tr of r.finished) finish(tr);
  const o = obj(), tgt = r.target;
  const live = tgt && speedOf(tgt.live || [], o.dim, o.size);
  const word = store.object === 'Other' ? 'Object' : store.object;
  if (live) {
    show(live.mps, demo && demo.speed ? `Demo car is really doing ${fmt(demo.speed)} ${store.unit}` : `${word} moving ${live.dir > 0 ? 'right' : 'left'}`, true, o.max);
    bracket(tgt.samples.at(-1), view.width / W);
    status(live.px < 9 ? 'Too small, zoom in' : 'Tracking');
  } else {
    $('#readout').classList.remove('live');
    status(!r.steady ? 'Hold still' : t - startedAt < 6000 ? 'Hold still while something crosses' : 'Watching for movement');
  }
}
function finish(tr) {
  const o = obj(), s = speedOf(tr.good, o.dim, o.size);
  if (!s || tr.good.length < 6 || s.px < 4) return;
  show(s.mps, `Last ${store.object === 'Other' ? 'object' : store.object.toLowerCase()}, average speed`, false, o.max);
  addReading(s.mps, demo ? `${store.object} (demo)` : store.object);
}
const status = (text) => { if ($('#status').textContent !== text) $('#status').textContent = text; };

function bracket(s, k) {
  const p = 8 * (view.width / view.clientWidth), x = (s.vx - s.w / 2) * k - p, y = (s.vy - s.h / 2) * k - p;
  const w = s.w * k + 2 * p, h = s.h * k + 2 * p, c = Math.min(w, h) * 0.32;
  vg.beginPath();
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
    vg.moveTo(cx + dx * c, cy); vg.lineTo(cx, cy); vg.lineTo(cx, cy + dy * c);
  }
  vg.strokeStyle = '#0c1424'; vg.lineWidth = p * 0.9; vg.stroke();
  vg.strokeStyle = '#e2ff3b'; vg.lineWidth = p * 0.5; vg.stroke();
}

function loop(id) {
  const useVideo = !demo && 'requestVideoFrameCallback' in video;
  let lastMedia = -1;
  const step = (now, meta) => {
    if (id !== session) return;
    // Without per-frame callbacks, skip repeats of the same video frame.
    if (demo || useVideo || video.currentTime !== lastMedia) {
      lastMedia = video.currentTime;
      frame(meta?.captureTime ?? now);
    }
    next();
  };
  const next = () => (useVideo ? video.requestVideoFrameCallback(step) : requestAnimationFrame(step));
  next();
}

async function begin(asDemo) {
  const id = ++session;
  $('#error').hidden = true;
  if (asDemo) {
    demo = new DemoScene(); source = demo.canvas;
    store.object = 'Car'; delete store.sizes.Car; renderSettings();
  } else {
    if (!navigator.mediaDevices?.getUserMedia) return fail('This browser can’t open the camera. Open FarSpeed in Safari or Chrome over https.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60, min: 15 } } });
    } catch (e) {
      return fail(e.name === 'NotAllowedError'
        ? 'Camera access is off. Allow the camera for FarSpeed in your device settings, then try again.'
        : e.name === 'NotFoundError' ? 'No camera found on this device. You can still use Timer.'
        : 'The camera didn’t open. Close other apps using it, then try again.');
    }
    if (id !== session) return stream.getTracks().forEach((t) => t.stop());
    demo = null; source = video; video.srcObject = stream;
    stream.getVideoTracks()[0].onended = () => { if (id === session) { stop(); fail('The camera stopped. Start it again.'); } };
    try { await video.play(); } catch {}
    if (id !== session) return;
  }
  startedAt = performance.now();
  layout(); tracker.reset(); show(0, 'Waiting for movement');
  $('#intro').hidden = true; $('#camtools').hidden = $('#status').hidden = false;
  navigator.wakeLock?.request('screen').then((w) => { if (id === session) wake = w; else w.release(); }).catch(() => {});
  loop(id);
}
function fail(text) { $('#error').textContent = text; $('#error').hidden = false; }
function stop() {
  session++;
  if (tracker) { for (const t of tracker.tracks) if (t.confirmed) finish(t); tracker.reset(); }
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null; demo = null;
  wake?.release().catch(() => {}); wake = null;
  $('#readout').classList.remove('live');
  if ($('#note').textContent === 'Waiting for movement') show(0, 'No reading yet');
  $('#intro').hidden = false; $('#camtools').hidden = $('#status').hidden = true;
}
$('#start').onclick = () => begin(false);
$('#demo').onclick = () => begin(true);
$('#stop').onclick = stop;
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('#camtools').hidden) stop(); });
for (const b of $$('[data-zoom]')) b.onclick = () => {
  zoom = +b.dataset.zoom; tracker?.reset();
  for (const x of $$('[data-zoom]')) x.setAttribute('aria-pressed', x === b);
};
view.onclick = (e) => {
  const r = view.getBoundingClientRect();
  tracker?.lockAt(((e.clientX - r.left) / r.width) * small.width, ((e.clientY - r.top) / r.height) * small.height);
};

// ---------- timer ----------
let t0 = 0;
const tap = $('#tap');
function press(at) {
  if (!t0) {
    t0 = at; tap.classList.add('running'); $('#tap-label').textContent = 'Tap at second landmark';
    show(0, 'Timing');
    const tick = () => { if (t0) { $('#tap-time').textContent = `${(Math.max(0, performance.now() - t0) / 1000).toFixed(2)} s`; requestAnimationFrame(tick); } };
    tick();
  } else {
    const s = (at - t0) / 1000;
    if (s < 0.15) return; // accidental double tap
    resetTimer(); $('#tap-time').textContent = `${s.toFixed(2)} s`;
    const mps = store.dist / s;
    show(mps, `${toLen(store.dist)} ${UNITS[store.unit].len} in ${s.toFixed(2)} s`);
    addReading(mps, 'Timer');
  }
}
function resetTimer() { t0 = 0; tap.classList.remove('running'); $('#tap-label').textContent = 'Tap at first landmark'; $('#tap-time').textContent = '0.00 s'; }
tap.onpointerdown = (e) => { document.activeElement?.blur(); press(e.timeStamp); };
tap.onkeydown = (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(e.timeStamp); } };

function mode(timer) {
  if (timer && !$('#camtools').hidden) stop();
  if (timer === $('#stage').hidden) return;
  resetTimer(); show(0, 'No reading yet');
  $('#stage').hidden = timer; $('#timer').hidden = !timer;
  document.body.classList.toggle('timing', timer);
  $('#mode-camera').setAttribute('aria-pressed', !timer); $('#mode-timer').setAttribute('aria-pressed', timer);
}
$('#mode-camera').onclick = () => mode(false);
$('#mode-timer').onclick = () => mode(true);

// ---------- install ----------
let prompt = null;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('#install').hidden = !!installed;
$(`[data-os=${ios ? 'other' : 'ios'}]`).hidden = true;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
$('#install').onclick = () => { if (prompt) { prompt.prompt(); prompt = null; } else $('#sheet').showModal(); };
$('#sheet-close').onclick = () => $('#sheet').close();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

renderSettings(); renderLog(); layout();
