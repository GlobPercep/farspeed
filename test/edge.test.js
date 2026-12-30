import test from 'node:test';
import assert from 'node:assert/strict';
import { estimate, summarize } from '../tracker.js';
import { ms, rnd, run } from './sim.js';

test('empty scene gives no reading', () => assert.equal(run({ pxPerSec: 0, ow: 0, camera: (f) => [3 * Math.sin(f / 4), 0] }).done.length, 0));
test('something waving in place gives no reading', () => assert.equal(run({ pxPerSec: 0, wobble: true, ow: 20 }).done.length, 0));

test('coming closer while crossing, with bad frames', () => {
  // Real speed 10 m/s; apparent length grows from 30 to 60 px.
  const s = []; let x = 0;
  for (let i = 0; i < 60; i++) {
    const w = 30 + i / 2;
    x += (10 / 4.5) * w / 30;
    const bad = i % 11 === 5;
    s.push({ t: i * 33.33, x: x + (bad ? 9 : 0) + rnd() - 0.5, y: 0, w: w * (bad ? 0.5 : 1) + 0.5, h: 20 });
  }
  const e = estimate(s, { ...ms, focal: 340 });
  assert.ok(Math.abs(e.mps / 10 - 1) < 0.03, `got ${e.mps}`);
  assert.ok(e.angled);
});

test('someone who walks there and back gets their walking speed, not zero', () => {
  const s = [];
  for (let i = 0; i < 240; i++) {
    const d = i < 120 ? i : 240 - i;
    s.push({ t: i * 33.33, x: d * 1.4 + rnd() - 0.5, y: rnd() - 0.5, w: 18 + 6 * Math.sin(i / 4), h: 52 + rnd() });
  }
  const want = (1.4 * 30 / 51.5) * 1.72, got = summarize(s, { dim: 'height', size: 1.72 });
  assert.ok(Math.abs(got.mps / want - 1) < 0.04, `want ${want}, got ${got.mps}`);
});
