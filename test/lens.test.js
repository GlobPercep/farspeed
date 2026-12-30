import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../tracker.js';
import { findWide, focalOf, squareUp } from '../lens.js';

const track = (label, settings, caps) => ({ label, getSettings: () => settings, getCapabilities: () => caps });
const cam = (label, deviceId) => ({ kind: 'videoinput', label, deviceId });

test('finds the ultra-wide lens however the phone offers it', () => {
  const all = [cam('Front Ultra Wide Camera', 'f'), cam('Back Camera', 'b'), cam('Back Ultra Wide Camera', 'u')];
  assert.equal(findWide(track('Back Camera', { zoom: 1 }, { zoom: { min: 1, max: 4 } }), all).id, 'u');
  assert.deepEqual(findWide(track('Back Triple Camera', { zoom: 1 }, { zoom: { min: 0.5, max: 4 } }), all), { k: 0.5, zoom: 0.5, main: 1 });
  assert.equal(findWide(track('Back Dual Wide Camera', { zoom: 2 }, { zoom: { min: 1, max: 4 } }), []).k, 0.5);
  assert.equal(findWide(track('Rückkamera', {}, {}), [cam('Ultra-Weitwinkelkamera auf der Rückseite', 'u')]).id, 'u');
  assert.equal(findWide(track('Back Camera', {}, {}), [cam('Front Ultra Wide Camera', 'f')]), null);
  assert.equal(findWide({ label: '' }, []), null);
});

test('a box-shaped car crossing a very wide view reads its true speed', () => {
  // Real 3D geometry: 4.6 m long, 1.5 m deep, 25 m away, 20 m/s, through a 0.5x lens.
  const focal = focalOf(540, 405, 0.5), L = 4.6, D = 1.5, Z = 25, s = [];
  for (let t = 0; t < 1900; t += 33.3) {
    const X = -19 + 0.02 * t, px = [Z, Z + D].flatMap((z) => [X - L / 2, X + L / 2].map((x) => (x / z) * focal));
    const a = Math.min(...px), b = Math.max(...px);
    s.push({ t, x: (a + b) / 2, y: 0, vx: 270 + (a + b) / 2, w: b - a, h: 12 });
  }
  const spec = { dim: 'along', size: L }, raw = summarize(s, spec).mps;
  const got = summarize(squareUp(s, { depth: 0.32, focal, middle: 270 }).samples, spec).mps;
  console.log(`true 20, uncorrected ${raw.toFixed(2)}, corrected ${got.toFixed(2)}`);
  assert.ok(Math.abs(got / 20 - 1) < 0.015, `got ${got}`);
  assert.ok(Math.abs(raw / 20 - 1) > Math.abs(got / 20 - 1));
});
