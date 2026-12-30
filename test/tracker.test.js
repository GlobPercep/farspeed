import test from 'node:test';
import assert from 'node:assert/strict';
import { Tracker, speedOf } from '../tracker.js';

const W = 256, H = 160;
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// Smooth random texture, sampled with sub-pixel camera offsets.
const TW = 512, TH = 256, tex = new Float32Array(TW * TH);
for (let k = 0; k < 500; k++) {
  const cx = rnd() * TW, cy = rnd() * TH, r = 4 + rnd() * 22, v = rnd() * 80 - 40;
  for (let y = Math.max(0, cy - r | 0); y < Math.min(TH, cy + r); y++)
    for (let x = Math.max(0, cx - r | 0); x < Math.min(TW, cx + r); x++) tex[y * TW + x] += v;
}
const sample = (x, y) => {
  const i = x | 0, j = y | 0, a = x - i, b = y - j, q = (u, v) => tex[v * TW + u];
  return 120 + (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b;
};

function run({ pxPerSec, ow = 40, oh = 16, camera = () => [0, 0], frames = 150, noise = 4, wobble = false }) {
  const tr = new Tracker(W, H), img = new Uint8ClampedArray(W * H * 4), done = [];
  let live = 0;
  for (let f = 0; f < frames; f++) {
    const t = f * 33.333, [cx, cy] = camera(f);
    const left = wobble ? 120 + 3 * Math.sin(f) : pxPerSec * (t / 1000 - 0.5) - ow, top = 80;
    for (let y = 0, p = 0; y < H; y++)
      for (let x = 0; x < W; x++, p += 4) {
        const wx = x + cx, wy = y + cy;
        const c = Math.max(0, Math.min(1, wx + 1 - left, left + ow - wx)) * (wy >= top && wy < top + oh ? 1 : 0);
        const b = sample(wx + 100, wy + 40), n = (rnd() - 0.5) * 2 * noise;
        img[p] = b * (1 - c) + 235 * c + n; img[p + 1] = b * (1 - c) + 40 * c + n; img[p + 2] = b * (1 - c) + 30 * c + n;
      }
    const r = tr.process(img, t);
    if (r.target) live++;
    done.push(...r.finished);
  }
  return { done: [...done, ...tr.tracks.filter((t) => t.confirmed)], live };
}
const check = (o, tol) => {
  const { done } = run(o);
  const best = done.sort((a, b) => b.good.length - a.good.length)[0];
  assert.ok(best, 'object was tracked');
  const got = speedOf(best.good, 'along', 4.5).mps, want = (o.pxPerSec / (o.ow || 40)) * 4.5;
  console.log(`  true ${want.toFixed(2)} m/s, measured ${got.toFixed(2)}`);
  assert.ok(Math.abs(got / want - 1) < tol, `expected ${want}, got ${got}`);
};

test('camera on a tripod', () => check({ pxPerSec: 100 }, 0.05));
test('fast object', () => check({ pxPerSec: 280 }, 0.07));
test('small, far away object', () => check({ pxPerSec: 60, ow: 16, oh: 7 }, 0.1));
test('shaky hands', () => check({ pxPerSec: 100, camera: (f) => [3 * Math.sin(f / 4), 2 * Math.cos(f / 5)] }, 0.07));
test('slow pan', () => check({ pxPerSec: 100, camera: (f) => [f * 0.5, 0] }, 0.08));
test('empty scene gives no reading', () => assert.equal(run({ pxPerSec: 0, ow: 0, camera: (f) => [2 * Math.sin(f / 4), 0] }).done.length, 0));
test('something waving in place gives no reading', () => assert.equal(run({ pxPerSec: 0, wobble: true, ow: 14 }).done.length, 0));
