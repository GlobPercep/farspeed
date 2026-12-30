import test from 'node:test';
import { check } from './sim.js';

test('shaky hands', () => check({ pxPerSec: 160, camera: (f) => [5 * Math.sin(f / 4), 3 * Math.cos(f / 5)] }, 2.5));
test('slow pan', () => check({ pxPerSec: 160, camera: (f) => [f * 0.7, 0] }, 2.5));
test('grainy low light', () => check({ pxPerSec: 160, noise: 14 }, 3));
