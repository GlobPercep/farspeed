import { Tracker, estimate, summarize } from './tracker.js';
import { Lock } from './lock.js';
import { DemoScene } from './demo.js';
import { findWide, focalOf, squareUp } from './lens.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const on = (el, yes) => el.setAttribute('aria-pressed', !!yes);
const FT = 0.3048;
const UNITS = {
  mph: { k: 2.236936, len: 'ft', m: FT }, 'km/h': { k: 3.6, len: 'm', m: 1 }, 'm/s': { k: 1, len: 'm', m: 1 },
};
// Typical real size in metres, how much it varies (one standard deviation, as a
// fraction), which side it describes, the top of the speed scale in m/s, and how
// deep it is compared with its length.
const KINDS = {
  Car: { size: 4.6, sizeErr: 0.06, dim: 'along', max: 45, depth: 0.32 },
  Truck: { size: 6.2, sizeErr: 0.2, dim: 'along', max: 45, depth: 0.3 },
  Bus: { size: 11.8, sizeErr: 0.08, dim: 'along', max: 45, depth: 0.2 },
  Motorbike: { size: 2.1, sizeErr: 0.06, dim: 'along', max: 45, depth: 0.2 },
  Bike: { size: 1.75, sizeErr: 0.04, dim: 'along', max: 18, depth: 0.15 },
  Person: { size: 1.7, sizeErr: 0.05, dim: 'height', max: 12 },
  Dog: { size: 0.9, sizeErr: 0.25, dim: 'along', max: 18, depth: 0.2 },
  Horse: { size: 2.4, sizeErr: 0.08, dim: 'along', max: 22, depth: 0.2 },
  Ball: { size: 0.22, sizeErr: 0.3, dim: 'across', max: 45 },
  Plane: { size: 37, sizeErr: 0.25, dim: 'along', max: 280 },
  Boat: { size: 7, sizeErr: 0.35, dim: 'along', max: 30 },
  Other: { size: 2, sizeErr: 0.02, dim: 'along', max: 45 },
};
const CHOICES = ['Anything', 'Car', 'Bike', 'Person', 'Ball', 'Truck', 'Motorbike', 'Other', 'Timer'];
const SET_ERR = 0.01; // uncertainty left once someone enters the real size

// ---------- saved state ----------
const store = { unit: /^en-(US|GB)$/.test(navigator.language) ? 'mph' : 'km/h', pick: 'Anything', sizes: {}, dist: 30.48, log: [] };
try { Object.assign(store, JSON.parse(localStorage.getItem('farspeed'))); } catch {}
if (!UNITS[store.unit]) store.unit = 'mph';
if (!CHOICES.includes(store.pick) || store.pick === 'Timer') store.pick = 'Anything';
const save = () => { try { localStorage.setItem('farspeed', JSON.stringify(store)); } catch {} };
const spec = (kind) => {
  const k = KINDS[kind], own = store.sizes[kind];
  return own ? { ...k, size: own, sizeErr: SET_ERR } : k;
};

// ---------- readout ----------
let shown = { mps: 0, err: 0, max: 45 };
// Show a decimal only when the reading is good enough to deserve one.
const fine = (mps, err) => { const k = UNITS[store.unit].k; return mps * k < 19.95 || (err > 0 && err * k < 0.5); };
const fmt = (mps, err = 0) => { const v = mps * UNITS[store.unit].k; return fine(mps, err) ? v.toFixed(1) : String(Math.round(v)); };
const fmtErr = (r) => {
  if (!r.err) return '';
  const v = r.err * UNITS[store.unit].k;
  return `±${fine(r.mps, r.err) ? Math.max(0.1, v).toFixed(1) : Math.max(1, Math.round(v))}`;
};
function show(r, note, live = false) {
  shown = { max: 45, err: 0, ...r };
  $('#speed').textContent = shown.mps ? fmt(shown.mps, shown.err) : '0';
  $('#err').textContent = shown.mps ? fmtErr(shown) : '';
  const k = UNITS[store.unit].k, top = [10, 20, 40, 60, 100, 160, 200, 300, 400, 700, 1200].find((n) => n >= shown.max * k * 0.98) || 1200;
  $('#fill').style.clipPath = `inset(0 ${100 - Math.min(100, ((shown.mps * k) / top) * 100)}% 0 0)`;
  if ($('#scale').dataset.top !== String(top)) {
    $('#scale').dataset.top = top;
    $('#scale').replaceChildren(...[0, 1, 2, 3, 4].map((n) => { const s = document.createElement('span'); s.textContent = (top * n) / 4; return s; }));
  }
  $('#panel').classList.toggle('live', live);
  if (note != null) $('#note').textContent = note;
}
const idle = () => show({ mps: 0 }, 'Best side-on, with all of it in view');
function addReading(r, what) {
  store.log.unshift({ mps: r.mps, err: r.err || 0, what, at: Date.now() });
  store.log.length = Math.min(store.log.length, 50);
  save(); renderLog();
}
function renderLog() {
  $('#count').textContent = store.log.length;
  for (const p of $$('.empty')) p.hidden = !!store.log.length; $('#clear').hidden = !store.log.length;
  for (const ol of $$('.list')) ol.replaceChildren(...store.log.map((r) => {
    const li = document.createElement('li'), [b, s, t] = ['b', 'span', 'time'].map((n) => document.createElement(n));
    b.textContent = `${fmt(r.mps, r.err)} ${store.unit}`; s.textContent = `${fmtErr(r)} ${r.what}`.trim();
    t.textContent = new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    li.append(b, s, t); return li;
  }));
}

// ---------- settings ----------
const toLen = (m) => { const v = m / UNITS[store.unit].m; return String(+v.toFixed(v < 10 ? 2 : 1)); };
function render() {
  const auto = !KINDS[store.pick], u = UNITS[store.unit];
  $('#unit').textContent = store.unit;
  $('#what-name').textContent = timing ? 'Timer' : store.pick;
  $('#size-unit').textContent = $('#dist-unit').textContent = u.len;
  $('#auto-note').hidden = !auto || timing; $('#size-row').hidden = auto || timing;
  if (!auto) {
    $('#size-name').textContent = { height: 'Real height', across: 'Real width' }[KINDS[store.pick].dim] || 'Real length';
    $('#size').value = toLen(spec(store.pick).size);
  }
  $('#dist').value = toLen(store.dist);
  for (const b of $$('.chips button')) on(b, b.textContent === (timing ? 'Timer' : store.pick));
}
let timing = false;
for (const name of CHOICES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => {
    if (name !== 'Timer') { store.pick = name; save(); }
    setTiming(name === 'Timer'); render();
  };
  $('.chips').append(b);
}
$('#unit').onclick = () => {
  const k = Object.keys(UNITS);
  store.unit = k[(k.indexOf(store.unit) + 1) % k.length];
  save(); render(); renderLog(); show(shown, null, $('#panel').classList.contains('live'));
};
const readLen = (input) => { const v = parseFloat(input.value); return v > 0 ? v * UNITS[store.unit].m : null; };
const setSize = (m) => { if (m) store.sizes[store.pick] = m; save(); render(); };
const setDist = (m) => { if (m) store.dist = m; save(); render(); };
$('#size').onchange = (e) => setSize(readLen(e.target));
$('#dist').onchange = (e) => setDist(readLen(e.target));
for (const b of $$('[data-size]')) b.onclick = () => setSize(spec(store.pick).size * (b.dataset.size > 0 ? 1.03 : 1 / 1.03));
for (const b of $$('[data-dist]')) b.onclick = () => {
  const m = UNITS[store.unit].m;
  setDist(Math.max(1, Math.round(store.dist / m) + (b.dataset.dist > 0 ? 5 : -5)) * m);
};
$('#clear').onclick = () => { store.log = []; save(); renderLog(); };
$('#what').onclick = () => $('#what-sheet').showModal();
$('#open-log').onclick = () => $('#log-sheet').showModal();
for (const d of $$('dialog')) d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };

// ---------- recognition ----------
let brain = null, brainReady = false, asking = null, askId = 0;
const eye = document.createElement('canvas'), eg = eye.getContext('2d');
eye.width = eye.height = 320;
function loadBrain() {
  if (brain) return;
  try {
    brain = new Worker('recognizer.js', { type: 'module' });
    brain.onerror = () => { brainReady = false; };
    brain.onmessage = ({ data }) => {
      if (data.ready) brainReady = true;
      else if (data.failed) brainReady = false;
      else if (asking && data.id === asking.id) { const q = asking; asking = null; if (q.lock) answered(q, data.found); else learnKind(q, data.found); }
    };
  } catch { brain = {}; }
}
/** Send a close-up of the tracked object, cut from the full-resolution image. */
function ask(tr, c, t) {
  const s = tr.samples.at(-1), k = c[2] / small.width;
  if (!brainReady || asking || s.edge || t - (tr.askedAt || -1e9) < (tr.votes?.n >= 4 ? 700 : 200)) return;
  tr.askedAt = t;
  const side = Math.max(s.w, s.h) * 1.7 * k, x = c[0] + s.vx * k - side / 2, y = c[1] + s.vy * k - side / 2;
  eg.fillStyle = '#808080'; eg.fillRect(0, 0, 320, 320);
  eg.drawImage(source, x, y, side, side, 0, 0, 320, 320);
  const q = (asking = { id: ++askId, tr, w: (s.w * k * 320) / side, h: (s.h * k * 320) / side });
  createImageBitmap(eye).then((image) => brain.postMessage({ id: q.id, image }, [image]), () => { asking = null; });
}
/** Look closely around the locked object, or under the finger when it was just touched. */
function askLock(x, y, t, finger) {
  if (!brainReady || (asking && !finger)) return;
  const b = lock.box, k = lastCrop[2] / small.width;
  const side = Math.max(2.4 * Math.max(b.w, b.h), 0.36 * Math.max(small.width, small.height));
  const x0 = x - side / 2, y0 = y - side / 2;
  eg.fillStyle = '#808080'; eg.fillRect(0, 0, 320, 320);
  eg.drawImage(source, lastCrop[0] + x0 * k, lastCrop[1] + y0 * k, side * k, side * k, 0, 0, 320, 320);
  lock.askedAt = t; lock.asked = true;
  const q = (asking = { id: ++askId, lock, finger, from: { x: lock.x, y: lock.y }, off: { ...tracker.off }, x0, y0, z: side / 320 });
  createImageBitmap(eye).then((image) => brain.postMessage({ id: q.id, image }, [image]), () => { asking = null; });
}
function answered(q, found) {
  if (q.lock !== lock || lock.state === 'gone') return;
  // A rider and their bike are one object.
  let list = found;
  for (const bike of found.filter((f) => /ike$/.test(f.kind))) list = list.map((f) => {
    if (f.kind !== 'Person' || f.x > bike.x + bike.w || f.x + f.w < bike.x || f.y > bike.y + bike.h || f.y + f.h < bike.y) return f;
    const x = Math.min(f.x, bike.x), y = Math.min(f.y, bike.y);
    return { ...bike, x, y, w: Math.max(f.x + f.w, bike.x + bike.w) - x, h: Math.max(f.y + f.h, bike.y + bike.h) - y };
  });
  // When just touched, the finger is at the middle of the picture.
  const finger = q.finger && { x: q.x0 + 160 * q.z + q.off.x, y: q.y0 + 160 * q.z + q.off.y };
  const f = lock.sees(list.map((f) => ({ kind: f.kind, score: f.score, x: q.x0 + (f.x + f.w / 2) * q.z + q.off.x,
    y: q.y0 + (f.y + f.h / 2) * q.z + q.off.y, w: f.w * q.z, h: f.h * q.z })), q.from, lastT, finger);
  if (!f) return;
  const v = (lock.track.votes ||= { n: 0, score: {}, wr: [], hr: [] });
  v.n++; v.score[f.kind] = (v.score[f.kind] || 0) + f.score;
  if (lock.outlined) { v.wr.push(f.w / lock.w); v.hr.push(f.h / lock.h); }
}
function learnKind({ tr, w, h }, found) {
  const v = (tr.votes ||= { n: 0, score: {}, wr: [], hr: [] });
  v.n++;
  // Keep boxes that agree with what is actually moving.
  const hits = found.map((f) => {
    const ix = Math.min(f.x + f.w, 160 + w / 2) - Math.max(f.x, 160 - w / 2);
    const iy = Math.min(f.y + f.h, 160 + h / 2) - Math.max(f.y, 160 - h / 2);
    const o = ix > 0 && iy > 0 ? (ix * iy) / (f.w * f.h + w * h - ix * iy) : 0;
    return { ...f, o };
  }).filter((f) => f.o > 0.35);
  // Someone on a bike is a bike, even though the rider is the clearer shape.
  const ride = hits.find((f) => f.kind === 'Bike' || f.kind === 'Motorbike') ||
    found.find((f) => (f.kind === 'Bike' || f.kind === 'Motorbike') && f.o === undefined && f.w > 0.5 * w && hits.some((p) => p.kind === 'Person'));
  const best = ride || hits.sort((a, b) => b.score * b.o - a.score * a.o)[0];
  if (!best) return;
  v.score[best.kind] = (v.score[best.kind] || 0) + best.score;
  if (best.o > 0.35) { v.wr.push(best.w / w); v.hr.push(best.h / h); }
}
const mid = (a) => [...a].sort((p, q) => p - q)[a.length >> 1];

/** Everything known about a track: what it is, and how to measure it. */
function read(tr, samples, measure = estimate) {
  if (samples.length < 5) return null;
  let kind = store.pick, sure = true;
  if (!KINDS[kind]) {
    const top = Object.entries(tr.votes?.score || {}).sort((a, b) => b[1] - a[1])[0];
    if (top) kind = top[0];
    else { // Not recognized: judge by shape and say so.
      const s = tr.good.length ? tr.good : samples, r = mid(s.map((q) => q.w / q.h));
      kind = r > 1.6 ? 'Car' : r < 0.75 ? 'Person' : 'Bike'; sure = false;
    }
  }
  const m = { ...spec(kind) };
  if (!sure) m.sizeErr = Math.max(0.25, m.sizeErr);
  // The recognizer's outline can leave out a shadow, but can also miss part of the object.
  // Shadows on the ground mostly add height, so correct only that. Otherwise admit the doubt.
  const flat = Math.abs(samples.at(-1).x - samples[0].x) >= Math.abs(samples.at(-1).y - samples[0].y);
  const useH = m.dim === 'height' || (m.dim === 'along') !== flat, ratios = tr.votes && (useH ? tr.votes.hr : tr.votes.wr);
  if (ratios?.length >= 3) {
    const q = mid(ratios);
    if (m.dim === 'height' && q > 0.7 && q < 0.9) m.scale = q;
    else if (q < 0.85) m.sizeErr = Math.hypot(m.sizeErr, Math.min(0.15, (1 - q) / 2));
  }
  const focal = lastCrop ? (focalOf(...sourceSize(), lens) * small.width) / lastCrop[2] : 0;
  if (m.dim === 'along' && flat && !demo) {
    const q = squareUp(samples, { depth: m.depth, focal, middle: small.width / 2 });
    samples = q.samples; m.sizeErr = Math.hypot(m.sizeErr, q.doubt);
  }
  const r = measure(samples, { ...m, focal });
  return r && { ...r, kind, sure, max: m.max };
}

// ---------- camera ----------
const view = $('#view'), vg = view.getContext('2d'), video = $('#video');
const small = document.createElement('canvas'), sg = small.getContext('2d', { willReadFrequently: true });
let source = null, demo = null, tracker = null, zoom = 1, session = 0, wake = null, startedAt = 0;
let dots = 1; // canvas pixels per screen pixel
let slower = 0, load = 0, lastT = -1e9;
// `lens` is what the camera itself is giving: 1, or about 0.5 through the ultra-wide lens.
let lens = 1, wide = null, wanted = 0.5, switching = false;
const sourceSize = () => (demo ? [demo.width, demo.height] : [video.videoWidth, video.videoHeight]);
let lock = null, lockedAt = 0, rezoom = null, lastBlobs = [], lastCrop = null;

function layout() {
  const r = $('#stage').getBoundingClientRect();
  if (!r.width || !r.height) return;
  const d = Math.min(2, devicePixelRatio || 1);
  view.width = Math.round(r.width * d); view.height = Math.round(r.height * d);
  dots = view.width / r.width;
  // Everything is smaller in the wide view, so look at it in more detail.
  const k = ((lens < 1 ? 540 : 400) - slower) / Math.max(r.width, r.height);
  const w = Math.max(100, Math.round(r.width * k)), h = Math.max(100, Math.round(r.height * k));
  if (!tracker || w !== small.width || h !== small.height) { small.width = w; small.height = h; tracker = new Tracker(w, h); setLock(null); }
}
new ResizeObserver(layout).observe($('#stage'));

/** The part of the source image that fills the view at this zoom. */
function crop(sw, sh) {
  const a = view.width / view.height;
  let w = sw, h = sw / a;
  if (h > sh) { h = sh; w = sh * a; }
  const z = Math.max(1, zoom / lens);
  w /= z; h /= z;
  return [(sw - w) / 2, (sh - h) / 2, w, h];
}

function frame(t) {
  if (t - lastT < 24) return; // 30 measurements a second is plenty, and saves battery
  lastT = t;
  if (demo) demo.draw(t);
  const [sw, sh] = sourceSize();
  if (switching || !sw || !tracker || !view.width) return;
  const c = (lastCrop = crop(sw, sh)), W = small.width, H = small.height;
  vg.drawImage(source, ...c, 0, 0, view.width, view.height);
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(source, ...c, 0, 0, W, H);
  const px = sg.getImageData(0, 0, W, H).data, t0 = performance.now();
  const out = tracker.process(px, t);
  load += 0.05 * (performance.now() - t0 - load);

  lastBlobs = out.blobs;
  if (rezoom) { setLock(new Lock(tracker, rezoom.box, t, true, rezoom.track)); lock.asked = true; lock.askedAt = t; rezoom = null; }
  if (lock) return follow(t, c, out);
  for (const tr of out.finished) finish(tr);
  const tgt = out.target;
  if (tgt) { tgt.seen = true; ask(tgt, c, t); }
  const rest = tracker.tracks.filter((q) => q !== tgt && q.confirmed && !q.missed);
  for (const q of rest) corners(q.samples.at(-1), view.width / W, '#ffffff', 1.5);
  const r = tgt && read(tgt, tgt.live || []);
  if (r && r.err < r.mps * 0.4) {
    show(r, rest.length ? 'Touch the one you want' : truth(tgt.samples.at(-1), c) ||
      (r.px < 14 ? 'Zoom in for a more precise reading'
      : r.angled ? 'At an angle, so really faster' : `${name(r)} moving ${r.dir > 0 ? 'right' : 'left'}`), true);
    mark(tgt.samples, r);
    status(r.sure ? r.kind : 'Identifying');
  } else {
    $('#panel').classList.remove('live');
    status(!out.steady && t - startedAt > 500 ? 'Hold still' : tgt ? 'Locking on' : 'Watching');
  }
  // On slower devices, trade some detail for smoothness, but never mid-measurement.
  if (load > 20 && slower < 140 && !lock && !tracker.tracks.some((q) => q.confirmed) && t - startedAt > 2500) { slower += 70; load = 0; layout(); }
}
/** In the demo, say how fast the car really is. */
function truth(s, c) {
  const v = demo?.speedAt(c[0] + (s.vx * c[2]) / small.width, c[1] + (s.vy * c[3]) / small.height);
  return v ? `Demo car is really doing ${fmt(v)} ${store.unit}` : '';
}

// ---------- focus on one touched object ----------
function setLock(next) {
  if (lock && !lock.saved && lock.track.confirmed) finish(lock.track);
  lock = next; $('#release').hidden = !lock;
}
function touch(x, y) {
  const inside = (b) => Math.max(0, Math.abs(b.vx - x) - b.w / 2) + Math.max(0, Math.abs(b.vy - y) - b.h / 2);
  const b = lastBlobs.filter((q) => inside(q) < 10).sort((p, q) => inside(p) - inside(q) || p.area - q.area)[0];
  const tr = b && tracker.tracks.find((q) => q.samples.at(-1) === b);
  setLock(new Lock(tracker, b || { vx: x, vy: y, w: 34, h: 34 }, lastT, !!b, tr));
  if (tr) tr.seen = false; // it now belongs to the lock, so it is saved once
  lockedAt = performance.now();
  askLock(x, y, lastT, true);
}
/** One frame with a lock on: measure that object and ignore everything else. */
function follow(t, c, out) {
  const state = lock.update(t, out.blobs), tr = lock.track, s = tr.samples.at(-1);
  if (state === 'gone') {
    if (!lock.saved) {
      if (tr.confirmed) finish(tr);
      lock.saved = true; $('#panel').classList.remove('live');
    }
    status('Out of view');
    $('#note').textContent = 'It left the view. Touch another object.';
    return;
  }
  if (!lock.asked) askLock(lock.box.vx, lock.box.vy, t, true);
  else if (t - lock.askedAt > (state === 'on' && lock.outlined && tr.votes?.n > 3 ? 500 : 150)) askLock(lock.box.vx, lock.box.vy, t, false);
  const top = Object.entries(tr.votes?.score || {}).sort((a, b) => b[1] - a[1])[0];
  const what = KINDS[store.pick] && store.pick !== 'Other' ? store.pick : top ? top[0] : 'Object';
  status(state === 'searching' ? 'Searching' : `Locked: ${what}`);
  const r = tr.confirmed && read(tr, tr.live), slow = !tr.vel || Math.hypot(tr.vel.vx, tr.vel.vy) < 0.06 * Math.max(lock.w, lock.h);
  const box = { ...lock.box };
  if (state === 'searching') {
    $('#note').textContent = 'Hidden. Still looking for it.';
    mark(tr.samples.concat({ ...box, x: lock.x, y: lock.y }), null);
  } else if (!tr.confirmed || (slow && tr.live.length >= 5)) {
    show({ mps: 0 }, tr.confirmed ? `${what} has stopped` : 'Locked on. Waiting for it to move.');
    mark([{ ...box, x: lock.x, y: lock.y }], null);
  } else {
    const ok = r && r.err < r.mps * 0.4;
    if (ok) show(r, truth(s, c) || (r.px < 14 ? 'Zoom in for a more precise reading' : r.angled ? 'At an angle, so really faster' : `${name(r)} moving ${r.dir > 0 ? 'right' : 'left'}`), true);
    mark(tr.samples, ok ? r : null);
  }
}
const name = (r) => (r.kind === 'Other' ? 'Object' : r.sure ? r.kind : `Unrecognized, sized like a ${r.kind.toLowerCase()},`);
function finish(tr) {
  if (!tr.seen || tr.good.length < 8) return;
  const r = read(tr, tr.good, summarize);
  if (!r || r.px < 8 || r.err > r.mps * 0.4 || r.lengths < 0.5) return;
  // Not recognized: save it with a question mark, but only if it clearly went somewhere.
  if (!r.sure && r.lengths < 1.5) return;
  const label = r.sure ? r.kind : `${r.kind}?`;
  show(r, r.angled ? `Last: ${label}, at an angle so really faster` : `Last: ${label}, typical speed`);
  addReading(r, demo ? `${label}, demo` : label);
}
const status = (text) => { if ($('#status').textContent !== text) $('#status').textContent = text; };

function corners(s, k, color, weight, grow = 1) {
  const u = dots, p = 9 * u;
  const w = (s.w * k + 2 * p) * grow, h = (s.h * k + 2 * p) * grow, x = s.vx * k - w / 2, y = s.vy * k - h / 2, c = Math.min(w, h) * 0.28;
  vg.beginPath();
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
    vg.moveTo(cx + dx * c, cy); vg.lineTo(cx, cy); vg.lineTo(cx, cy + dy * c);
  }
  vg.strokeStyle = '#0c1424'; vg.lineWidth = (weight + 3) * u; vg.stroke();
  vg.strokeStyle = color; vg.lineWidth = weight * u; vg.stroke();
  return { x, y, w, h };
}
/** Draw the measured object: trail, brackets and its speed. With a lock, dim the rest. */
function mark(samples, r) {
  const s = samples.at(-1), k = view.width / small.width, u = dots;
  const since = Math.min(1, (performance.now() - lockedAt) / 240), snap = lock ? 1 + 0.9 * (1 - since) ** 3 : 1;
  if (lock) {
    const w = s.w * k + 18 * u, h = s.h * k + 18 * u;
    vg.beginPath(); vg.rect(0, 0, view.width, view.height); vg.rect(s.vx * k - w / 2, s.vy * k - h / 2, w, h);
    vg.fillStyle = `rgba(12,20,36,${0.5 * since})`; vg.fill('evenodd');
  }
  vg.fillStyle = '#e2ff3b';
  samples.slice(-45).forEach((q, i, a) => {
    if (i % 3) return;
    const x = (q.x - s.x + s.vx) * k, y = (q.y - s.y + s.vy + s.h / 2) * k + 15 * u, z = (1 + (3 * i) / a.length) * u;
    vg.fillRect(x - z / 2, y, z, z * 2.4);
  });
  const b = corners(s, k, '#e2ff3b', lock ? 4 : 3, snap);
  if (!r) return;
  const text = `${fmt(r.mps, r.err)} ${store.unit}`, size = 17 * u, ph = 30 * u, cut = 8 * u;
  vg.font = `800 ${size}px Oxanium, sans-serif`; vg.textBaseline = 'middle';
  const tw = vg.measureText(text).width + 22 * u;
  const x = Math.max(8 * u, Math.min(view.width - tw - 8 * u, b.x)), y = b.y - ph - 8 * u > 52 * u ? b.y - ph - 8 * u : b.y + b.h + 22 * u;
  vg.beginPath(); vg.moveTo(x + cut, y); vg.lineTo(x + tw, y); vg.lineTo(x + tw, y + ph - cut); vg.lineTo(x + tw - cut, y + ph); vg.lineTo(x, y + ph); vg.lineTo(x, y + cut);
  vg.fillStyle = '#e2ff3b'; vg.fill(); vg.fillStyle = '#0c1424'; vg.fillText(text, x + 11 * u, y + ph / 2 + u);
}

function loop(id) {
  const useVideo = !demo && 'requestVideoFrameCallback' in video;
  let seen = -1;
  const step = (now, meta) => {
    if (id !== session) return;
    next();
    // Without per-frame callbacks, skip repeats of the same video frame.
    if (demo || useVideo || video.currentTime !== seen) { seen = video.currentTime; frame(meta?.captureTime ?? now); }
  };
  const next = () => (useVideo ? video.requestVideoFrameCallback(step) : requestAnimationFrame(step));
  next();
}

const openCamera = (which) => navigator.mediaDevices.getUserMedia({ audio: false, video: {
  // 4:3 uses the whole sensor. 16:9 would cut a quarter off the width of an upright phone.
  ...which, width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 }, frameRate: { ideal: 30, min: 10 } } });
const BACK = { facingMode: { ideal: 'environment' } };
const release = () => { video.srcObject?.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
/** Show a camera stream. False if the user stopped in the meantime. */
async function attach(stream, id) {
  if (id !== session) { stream.getTracks().forEach((t) => t.stop()); return false; }
  video.srcObject = stream;
  stream.getVideoTracks()[0].onended = () => { if (id === session) { stop(); fail('The camera stopped. Start it again.'); } };
  try { await video.play(); } catch {}
  return id === session;
}
/** Use the lens that suits the chosen zoom. Falls back to the normal one if the wide one won't open. */
async function fitLens(id) {
  if (switching || !wide || demo) return;
  const goWide = zoom < 1, to = goWide ? wide.k : 1;
  if (to === lens || (lens < 1 && lock)) return; // with a lock on, enlarge the picture instead of losing the object
  switching = true; setLock(null); status('Changing lens');
  try {
    if (wide.zoom) await video.srcObject.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: goWide ? wide.zoom : wide.main }] });
    else {
      release(); // phones open one camera at a time
      if (!(await attach(await openCamera(goWide ? { deviceId: { exact: wide.id } } : BACK), id))) return;
    }
    if (id !== session) return;
    lens = to;
  } catch {
    if (id !== session) return;
    wide = null; lens = 1; zoom = Math.max(1, zoom);
    try { if (!video.srcObject && !(await attach(await openCamera(BACK), id))) return; } catch { if (id === session) { stop(); fail('The camera didn’t open. Start it again.'); } return; }
  } finally { if (id === session) switching = false; }
  lastT = -1e9; startedAt = performance.now(); layout(); tracker.reset(); showZoom();
  fitLens(id); // the zoom may have been changed again meanwhile
}

async function begin(asDemo) {
  const id = ++session;
  $('#error').hidden = true; switching = false; lens = 1; wide = null;
  loadBrain();
  if (asDemo) { demo = new DemoScene(); source = demo.canvas; } else {
    if (!navigator.mediaDevices?.getUserMedia) return fail('This browser can’t open the camera. Open FarSpeed in Safari or Chrome.');
    let stream;
    try { stream = await openCamera(BACK); } catch (e) {
      return fail(e.name === 'NotAllowedError'
        ? 'Camera access is off. Allow the camera for FarSpeed in your device settings, then try again.'
        : e.name === 'NotFoundError' ? 'No camera found on this device.'
        : 'The camera didn’t open. Close other apps using it, then try again.');
    }
    demo = null; source = video;
    if (!(await attach(stream, id))) return;
    // Camera names are only given out once the camera is allowed.
    try { wide = findWide(stream.getVideoTracks()[0], await navigator.mediaDevices.enumerateDevices()); } catch {}
    if (id !== session) return;
    if (wide?.already) lens = wide.k;
  }
  zoom = wanted < 1 ? wide?.k || 1 : wanted;
  document.body.classList.add('running');
  $('#go-label').textContent = 'Stop';
  $('#intro').hidden = true; view.hidden = $('#zoom').hidden = $('#status').hidden = false;
  startedAt = performance.now(); lastT = -1e9; asking = null;
  layout(); tracker.reset(); showZoom(); show({ mps: 0 }, 'Touch an object to lock onto it');
  navigator.wakeLock?.request('screen').then((w) => { if (id === session) wake = w; else w.release(); }).catch(() => {});
  loop(id);
  fitLens(id);
}
function fail(text) { $('#error').textContent = text; $('#error').hidden = false; }
const running = () => document.body.classList.contains('running');
function stop() {
  session++;
  if (tracker) { if (!lock) for (const t of tracker.tracks) if (t.confirmed) finish(t); setLock(null); rezoom = null; tracker.reset(); }
  release(); demo = null; switching = false;
  wake?.release().catch(() => {}); wake = null;
  document.body.classList.remove('running'); $('#panel').classList.remove('live');
  $('#go-label').textContent = 'Start';
  if ($('#note').textContent.startsWith('Touch')) idle();
  $('#intro').hidden = false; view.hidden = $('#zoom').hidden = $('#status').hidden = true;
}
$('#go').onclick = () => { if (timing) { setTiming(false); render(); } else if (running()) stop(); else begin(false); };
$('#demo').onclick = () => { store.pick = 'Car'; delete store.sizes.Car; render(); begin(true); };
document.addEventListener('visibilitychange', () => { if (document.hidden && running()) stop(); });
function showZoom() {
  const w = $('[data-zoom="wide"]');
  w.hidden = !wide; if (wide) w.textContent = `${wide.k.toFixed(1).replace('0.', '.')}×`;
  for (const b of $$('[data-zoom]')) on(b, b === w ? zoom < 1 : +b.dataset.zoom === zoom);
}
for (const b of $$('[data-zoom]')) b.onclick = () => {
  const to = b.dataset.zoom === 'wide' ? wide.k : +b.dataset.zoom, k = to / zoom, W = small.width, H = small.height;
  if (k === 1) return;
  zoom = to; wanted = to < 1 ? 0.5 : to;
  if (lock && zoom >= lens) { // stay on the same object at the new zoom
    const box = Lock.zoomed(lock.box, k, W, H), votes = lock.track.votes, gone = lock.state === 'gone' || !lock.sure;
    if (!gone && box.vx > 0 && box.vx < W && box.vy > 0 && box.vy < H) {
      setLock(null); rezoom = { box, track: { samples: [], good: [], votes } };
      tracker.reset(); showZoom(); return;
    }
  }
  setLock(null); rezoom = null; tracker?.reset(); showZoom(); fitLens(session);
};
// On touch-down rather than release: the object is still moving.
view.onpointerdown = (e) => {
  if (!running() || !tracker || !e.isPrimary) return;
  const r = view.getBoundingClientRect();
  touch(((e.clientX - r.left) / r.width) * small.width, ((e.clientY - r.top) / r.height) * small.height);
};
$('#release').onclick = () => { setLock(null); fitLens(session); show({ mps: 0 }, 'Touch an object to lock onto it'); };

// ---------- timer ----------
let t0 = 0;
const tap = $('#tap');
function press(at) {
  if (!t0) {
    t0 = at; tap.classList.add('running'); $('#tap-label').textContent = 'Tap at second landmark';
    show({ mps: 0 }, 'Timing');
    const tick = () => { if (t0) { $('#tap-time').textContent = `${(Math.max(0, performance.now() - t0) / 1000).toFixed(2)} s`; requestAnimationFrame(tick); } };
    tick();
  } else {
    const s = (at - t0) / 1000;
    if (s < 0.15) return; // accidental double tap
    resetTimer(); $('#tap-time').textContent = `${s.toFixed(2)} s`;
    const mps = store.dist / s, r = { mps, err: mps * (0.07 / s) }; // two taps, about 0.05 s each
    show(r, `${toLen(store.dist)} ${UNITS[store.unit].len} in ${s.toFixed(2)} s`);
    addReading(r, 'Timer');
  }
}
function resetTimer() { t0 = 0; tap.classList.remove('running'); $('#tap-label').textContent = 'Tap at first landmark'; $('#tap-time').textContent = '0.00 s'; }
tap.onpointerdown = (e) => { document.activeElement?.blur(); press(e.timeStamp); };
tap.onkeydown = (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(e.timeStamp); } };
function setTiming(yes) {
  if (yes === timing) return;
  if (running()) stop();
  timing = yes; resetTimer(); idle();
  if (yes) $('#note').textContent = 'Longer distances give better readings';
  document.body.classList.toggle('timing', yes);
  $('#timer').hidden = !yes; $('#intro').hidden = yes;
  $('#go-label').textContent = yes ? 'Camera' : 'Start';
}

// ---------- install ----------
let prompt = null;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('#install').hidden = matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;
$(`[data-os=${ios ? 'other' : 'ios'}]`).hidden = true;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
$('#install').onclick = () => { if (prompt) { prompt.prompt(); prompt = null; } else $('#install-sheet').showModal(); };
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  // Switch to a new version straight away, unless a measurement is under way.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !running() && !t0) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render(); renderLog(); idle(); layout();
setTimeout(loadBrain, 1500); // get recognition ready, and saved for offline use
