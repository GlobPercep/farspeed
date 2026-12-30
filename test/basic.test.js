import test from 'node:test';
import { check } from './sim.js';

test('tripod', () => check({ pxPerSec: 160 }, 2));
test('fast', () => check({ pxPerSec: 440, frames: 60 }, 2.5));
