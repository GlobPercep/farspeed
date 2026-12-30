import test from 'node:test';
import assert from 'node:assert/strict';
import { Tracker, summarize } from '../tracker.js';
import { Lock } from '../lock.js';
import { sample, rnd } from './sim.js';

const W = 400, H = 220;
const RED = [225, 45, 35], BLUE = [40, 70, 190], WHITE = [240, 240, 235], DARK = [30, 32, 40];

/** objs: { x(t), y, w, h, color } drawn in order, so later ones are in front. */
function play(objs, { touch, touchAt = 1, seconds = 4, shake = false, box = null }) {
  const tr = new Tracker(W, H), img = new Uint8ClampedArray(W * H * 4);
  let lock = null;
  for (let f = 0; f < seconds * 30; f++) {
    const t = f * 33.333, s = t / 1000, cx = shake ? 4 * Math.sin(f / 4) : 0;
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 4) {
      let c = [0, 0, 0].fill(sample(x + cx + 100, y + 40));
      for (const o of objs) {
        const l = o.x(s), wx = x + cx;
        if (wx >= l && wx < l + o.w && y >= o.y && y < o.y + o.h)
          // A darker band gives each object some structure.
          c = (wx - l) / o.w > 0.3 && (wx - l) / o.w < 0.6 && y < o.y + o.h * 0.4 ? o.color.map((q) => q * 0.5) : o.color;
      }
      for (let k = 0; k < 3; k++) img[p + k] = c[k] + (rnd() - 0.5) * 8;
    }
    const r = tr.process(img, t);
    if (!lock && s >= touchAt) {
      const o = objs[touch], vx = o.x(s) - cx + o.w / 2, vy = o.y + o.h / 2;
      const b = r.blobs.find((q) => Math.abs(q.vx - vx) < q.w / 2 && Math.abs(q.vy - vy) < q.h / 2);
      lock = box ? new Lock(tr, { vx, vy, w: o.w, h: o.h }, t)
        : b ? new Lock(tr, b, t) : new Lock(tr, { vx, vy, w: 40, h: 40 }, t, false);
    } else if (lock) lock.update(t, r.blobs);
  }
  return { lock, end: seconds - 1 / 30 };
}
function speed({ lock }, want, w, tol = 3) {
  const got = summarize(lock.track.good, { dim: 'along', size: 4.5 }), real = (want / w) * 4.5;
  const off = (got.mps / real - 1) * 100;
  console.log(`true ${real.toFixed(2)}, measured ${got.mps.toFixed(2)} ±${got.err.toFixed(2)} (${off.toFixed(1)}%)`);
  assert.ok(Math.abs(off) < tol, `off by ${off.toFixed(1)}%`);
}
const at = ({ lock, end }, o) => assert.ok(Math.abs(lock.x - (o.x(end) + o.w / 2)) < 6, `ended at ${lock.x}, object at ${o.x(end) + o.w / 2}`);

test('ignores a bigger, faster object nearby', () => {
  const o = [{ x: (s) => 20 + 60 * s, y: 60, w: 44, h: 18, color: RED }, { x: (s) => 380 - 180 * s, y: 130, w: 100, h: 50, color: WHITE }];
  const r = play(o, { touch: 0, shake: true }); at(r, o[0]); speed(r, 60, 44);
});
test('stays on when another object crosses in front', () => {
  const o = [{ x: (s) => 20 + 75 * s, y: 90, w: 50, h: 20, color: RED }, { x: (s) => 330 - 75 * s, y: 94, w: 56, h: 24, color: BLUE }];
  const r = play(o, { touch: 0 }); at(r, o[0]); speed(r, 75, 50);
});
test('follows one of two moving side by side', () => {
  const o = [{ x: (s) => 20 + 70 * s, y: 90, w: 50, h: 22, color: RED }, { x: (s) => 40 + 70 * s, y: 112, w: 50, h: 22, color: DARK }];
  const r = play(o, { touch: 0, box: true }); at(r, o[0]); speed(r, 70, 50, 4);
});
test('finds it again after it goes behind something', () => {
  const o = [{ x: (s) => 20 + 80 * s, y: 90, w: 44, h: 20, color: RED }, { x: () => 180, y: 70, w: 60, h: 60, color: DARK }];
  const r = play(o, { touch: 0 }); assert.equal(r.lock.state, 'on'); at(r, o[0]); speed(r, 80, 44);
});
test('waits on something still, then follows when it sets off', () => {
  const go = (s) => 60 + (s > 2 ? 70 * (s - 2) : 0);
  const o = [{ x: go, y: 60, w: 44, h: 20, color: RED }, { x: (s) => 380 - 90 * s, y: 130, w: 60, h: 26, color: WHITE }];
  const r = play(o, { touch: 0, box: true, seconds: 5 }); at(r, o[0]); assert.ok(r.lock.track.confirmed);
});
test('ends when it leaves, without jumping to something else', () => {
  const o = [{ x: (s) => 200 + 110 * s, y: 80, w: 44, h: 20, color: RED }, { x: (s) => 380 - 80 * s, y: 84, w: 44, h: 20, color: BLUE }];
  const r = play(o, { touch: 0, touchAt: 0.5 }); assert.equal(r.lock.state, 'gone');
});
test('a partial outline does not shrink the object, but one of a group is picked out', () => {
  const tr = new Tracker(W, H); tr.process(new Uint8ClampedArray(W * H * 4).fill(90), 0);
  const make = () => new Lock(tr, { vx: 100, vy: 100, w: 60, h: 24 }, 0);
  const from = { x: 100, y: 100 }, left = { x: 85, y: 100, w: 28, h: 22 }, right = { x: 116, y: 100, w: 28, h: 22 };
  let l = make(); l.sees([left], from, 0, { x: 85, y: 100 }); assert.equal(l.w, 60);
  l = make(); l.sees([left, right], from, 0, { x: 85, y: 100 }); assert.equal(l.w, 28); assert.equal(l.x, 85);
});
