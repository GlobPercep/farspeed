import test from 'node:test';
import { check } from './sim.js';

test('slow', () => check({ pxPerSec: 45, frames: 200 }, 2));
test('small and far away', () => check({ pxPerSec: 80, ow: 22, oh: 9 }, 5));
test('walking pace', () => check({ pxPerSec: 24, ow: 30, oh: 60, frames: 260 }, 3));
