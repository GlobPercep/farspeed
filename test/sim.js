import assert from 'node:assert/strict';
import { Tracker, summarize } from '../tracker.js';

const W = 400, H = 260;
let seed = 1;
export const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// Smooth random texture, sampled with sub-pixel camera offsets.
const TW = 700, TH = 400, tex = new Float32Array(TW * TH);
for (let k = 0; k < 900; k++) {
  const cx = rnd() * TW, cy = rnd() * TH, r = 6 + rnd() * 32, v = rnd() * 80 - 40;
  for (let y = Math.max(0, cy - r | 0); y < Math.min(TH, cy + r); y++)
    for (let x = Math.max(0, cx - r | 0); x < Math.min(TW, cx + r); x++) tex[y * TW + x] += v;
}
export const sample = (x, y) => {
  const i = x | 0, j = y | 0, a = x - i, b = y - j, q = (u, v) => tex[v * TW + u];
  return 120 + (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b;
};

export function run({ pxPerSec, ow = 64, oh = 26, camera = () => [0, 0], frames = 150, noise = 4, wobble = false }) {
  const tr = new Tracker(W, H), img = new Uint8ClampedArray(W * H * 4), done = [];
  let live = 0;
  for (let f = 0; f < frames; f++) {
    const t = f * 33.333, [cx, cy] = camera(f);
    const left = wobble ? 120 + 3 * Math.sin(f) : pxPerSec * (t / 1000 - 0.5) - ow, top = 130;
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
export const ms = { dim: 'along', size: 4.5 };
export const check = (o, tol) => {
  const best = run(o).done.sort((a, b) => b.good.length - a.good.length)[0];
  assert.ok(best, 'object was tracked');
  const got = summarize(best.good, ms), want = (o.pxPerSec / (o.ow || 64)) * 4.5;
  const off = (got.mps / want - 1) * 100;
  console.log(`true ${want.toFixed(2)} m/s, measured ${got.mps.toFixed(2)} ±${got.err.toFixed(2)} (${off.toFixed(1)}%)`);
  assert.ok(Math.abs(off) < tol, `off by ${off.toFixed(1)}%`);
  assert.ok(Math.abs(got.mps - want) < 2 * got.err, 'true speed is inside the stated range');
};
