// FarSpeed motion engine. No DOM access, so it can be tested in Node.
// Finds moving objects in small RGBA frames, cancels out camera shake and
// panning, and reports each object's velocity and size in frame pixels.

const SEARCH = 16;          // largest camera shift handled between frames, px
const LOST_FRAMES = 8;      // frames an object may vanish before its track ends
const FIT_WINDOW = 500;     // ms of history used for the live speed

export function fitVelocity(samples) {
  const n = samples.length;
  if (n < 4) return null;
  let mt = 0, mx = 0, my = 0;
  for (const s of samples) { mt += s.t; mx += s.x; my += s.y; }
  mt /= n; mx /= n; my /= n;
  let tt = 0, tx = 0, ty = 0;
  for (const s of samples) {
    const d = s.t - mt;
    tt += d * d; tx += d * (s.x - mx); ty += d * (s.y - my);
  }
  if (!tt || samples[n - 1].t - samples[0].t < 100) return null;
  return { vx: (tx / tt) * 1000, vy: (ty / tt) * 1000 }; // px per second
}

const median = (a) => {
  const s = [...a].sort((p, q) => p - q), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Keep only samples where the whole object was seen (typical width and height). */
export function consistent(samples) {
  if (samples.length < 4) return samples;
  const w = median(samples.map((s) => s.w)), h = median(samples.map((s) => s.h));
  const ok = (v, m) => Math.abs(v - m) <= Math.max(1.5, 0.25 * m);
  return samples.filter((s) => ok(s.w, w) && ok(s.h, h));
}

/**
 * Turn tracked samples into metres per second.
 * dim says which side of the object the real size describes:
 *   'along'  = its length in the direction of travel (car, bike)
 *   'height' = its height (person)
 *   'across' = its thickness across the travel direction (ball: ignores blur)
 */
export function speedOf(samples, dim, sizeM) {
  samples = consistent(samples);
  const v = fitVelocity(samples);
  if (!v) return null;
  const horizontal = Math.abs(v.vx) >= Math.abs(v.vy);
  const pick = (s) =>
    dim === 'height' ? s.h : (dim === 'along') === horizontal ? s.w : s.h;
  // Partly covered edge pixels make the box about half a pixel too big.
  const px = median(samples.map(pick)) - 0.5;
  return { mps: (Math.hypot(v.vx, v.vy) / px) * sizeM, px, dir: Math.sign(v.vx) };
}

export class Tracker {
  constructor(w, h) {
    this.w = w; this.h = h;
    const n = w * h;
    this.ch = [0, 1].map(() => ({
      cur: new Float32Array(n), bg: new Float32Array(n), last: new Float32Array(n),
      lo: new Float32Array(n), hi: new Float32Array(n), tmp: new Float32Array(n),
      tmp2: new Float32Array(n),
    }));
    this.still = new Uint8Array(n);
    this.mask = new Uint8Array(n);
    this.clean = new Uint8Array(n);
    this.fat = new Uint8Array(n);
    this.stack = new Int32Array(n);
    this.reset();
  }

  reset() {
    this.ready = false;
    this.origin = { x: 0, y: 0 };
    this.tracks = [];
    this.targetId = null;
    this.nextId = 1;
  }

  /** Lock onto whatever is moving at this point of the frame. */
  lockAt(x, y) {
    let best = null, bd = this.w * 0.15;
    for (const t of this.tracks) {
      const s = t.samples[t.samples.length - 1];
      const d = Math.hypot(Math.max(0, Math.abs(x - s.vx) - s.w / 2),
                           Math.max(0, Math.abs(y - s.vy) - s.h / 2));
      if (d < bd) { bd = d; best = t; }
    }
    if (best) this.targetId = best.id;
    return !!best;
  }

  /** Feed one frame. Returns { target, finished, steady }. */
  process(rgba, t) {
    const { w, h } = this, n = w * h, [Y, C] = this.ch;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      Y.cur[i] = 0.3 * r + 0.59 * g + 0.11 * b;
      C.cur[i] = (r - b) / 2;
    }
    if (!this.ready) return this.rebuild();

    const reg = this.register();
    if (reg.cost > 24) return this.rebuild(); // scene changed completely
    if (reg.x || reg.y) this.shift(reg.x, reg.y);
    this.origin.x += reg.x; this.origin.y += reg.y;

    this.segment(reg.cost);
    const finished = this.associate(this.blobs(), t, reg);
    this.learn();
    return { target: this.target(), finished, steady: Math.hypot(reg.x, reg.y) < 8 };
  }

  rebuild() {
    for (const c of this.ch) { c.bg.set(c.cur); c.last.set(c.cur); }
    this.still.fill(0);
    this.ready = true;
    const finished = this.tracks.filter((t) => t.confirmed);
    this.tracks = []; this.targetId = null;
    return { target: null, finished, steady: false };
  }

  // Camera movement: find the shift that best lines this frame up with the background.
  cost(ox, oy, step) {
    const { w, h } = this, { cur, bg } = this.ch[0];
    let sum = 0, k = 0;
    const m = SEARCH + 2;
    for (let y = m; y < h - m; y += step) {
      const a = y * w, b = (y + oy) * w + ox;
      for (let x = m + (y % step); x < w - m; x += step) {
        const d = Math.abs(cur[a + x] - bg[b + x]);
        sum += d < 40 ? d : 40; k++;
      }
    }
    return sum / k;
  }

  register() {
    let bx = 0, by = 0, best = this.cost(0, 0, 4);
    const still = best;
    for (let oy = -SEARCH; oy <= SEARCH; oy += 2)
      for (let ox = -SEARCH; ox <= SEARCH; ox += 2) {
        const c = this.cost(ox, oy, 5) + 0.02 * Math.hypot(ox, oy);
        if (c < best) { best = c; bx = ox; by = oy; }
      }
    // A flat scene gives no reliable shift: only believe a clear improvement.
    if (best > still - 0.15) { bx = by = 0; }
    let fx = bx, fy = by, fine = Infinity;
    for (let oy = by - 1; oy <= by + 1; oy++)
      for (let ox = bx - 1; ox <= bx + 1; ox++) {
        const c = this.cost(ox, oy, 3) + (ox || oy ? 0.1 : 0);
        if (c < fine) { fine = c; fx = ox; fy = oy; }
      }
    const c0 = this.cost(fx, fy, 3);
    const sub = (a, b) => {
      const d = a + b - 2 * c0;
      return d > 0.4 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * d))) : 0;
    };
    return {
      x: fx, y: fy, cost: c0,
      sx: sub(this.cost(fx - 1, fy, 3), this.cost(fx + 1, fy, 3)),
      sy: sub(this.cost(fx, fy - 1, 3), this.cost(fx, fy + 1, 3)),
    };
  }

  shift(ox, oy) {
    const { w, h } = this;
    const move = (src, dst, fill) => {
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const sx = x + ox, sy = y + oy;
          dst[i] = sx >= 0 && sx < w && sy >= 0 && sy < h ? src[sy * w + sx] : fill ? fill[i] : 0;
        }
      src.set(dst);
    };
    for (const c of this.ch) { move(c.bg, c.tmp, c.cur); move(c.last, c.tmp, c.cur); }
    move(this.still, this.fat, null);
  }

  // Mark pixels that no nearby background pixel can explain.
  segment(cost) {
    const { w, h, mask, clean } = this, n = w * h;
    const thr = Math.max(12, 8 + 2 * cost);
    mask.fill(0);
    for (const c of this.ch) {
      const { bg, lo, hi, tmp, tmp2, cur } = c;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const a = x ? bg[i - 1] : bg[i], b = bg[i], d = x < w - 1 ? bg[i + 1] : bg[i];
          tmp[i] = Math.min(a, b, d); tmp2[i] = Math.max(a, b, d);
        }
      for (let i = 0; i < n; i++) {
        const u = i >= w ? i - w : i, d = i < n - w ? i + w : i;
        lo[i] = Math.min(tmp[u], tmp[i], tmp[d]);
        hi[i] = Math.max(tmp2[u], tmp2[i], tmp2[d]);
        if (cur[i] < lo[i] - thr || cur[i] > hi[i] + thr) mask[i] = 1;
      }
    }
    clean.fill(0);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (mask[i] && mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w] +
            mask[i - w - 1] + mask[i - w + 1] + mask[i + w - 1] + mask[i + w + 1] >= 3) clean[i] = 1;
      }
  }

  blobs() {
    const { w, h, clean, fat, stack } = this, R = 2, out = [];
    fat.fill(0);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (clean[y * w + x])
          for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v++)
            fat.fill(1, v * w + Math.max(0, x - R), v * w + Math.min(w - 1, x + R) + 1);
    for (let s = 0; s < w * h; s++) {
      if (!fat[s]) continue;
      let top = 0, area = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
      stack[top++] = s; fat[s] = 0;
      while (top) {
        const i = stack[--top], x = i % w, y = (i / w) | 0;
        if (clean[i]) {
          area++;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        if (x && fat[i - 1]) { fat[i - 1] = 0; stack[top++] = i - 1; }
        if (x < w - 1 && fat[i + 1]) { fat[i + 1] = 0; stack[top++] = i + 1; }
        if (y && fat[i - w]) { fat[i - w] = 0; stack[top++] = i - w; }
        if (y < h - 1 && fat[i + w]) { fat[i + w] = 0; stack[top++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (area < 8 || bw * bh > w * h * 0.7) continue;
      out.push({ area, w: bw, h: bh, vx: (x0 + x1 + 1) / 2, vy: (y0 + y1 + 1) / 2,
        edge: x0 <= 2 || y0 <= 2 || x1 >= w - 3 || y1 >= h - 3 });
    }
    return out.sort((a, b) => b.area - a.area).slice(0, 10);
  }

  associate(blobs, t, reg) {
    const pairs = [], ox = this.origin.x + reg.sx, oy = this.origin.y + reg.sy;
    for (const b of blobs) { b.x = b.vx + ox; b.y = b.vy + oy; b.t = t; }
    for (const tr of this.tracks) {
      const s = tr.samples[tr.samples.length - 1], dt = (t - s.t) / 1000;
      const v = tr.vel || { vx: 0, vy: 0 };
      for (const b of blobs) {
        const d = Math.hypot(b.x - s.x - v.vx * dt, b.y - s.y - v.vy * dt);
        const gate = Math.max(this.w * 0.1, Math.max(s.w, s.h) * 1.2);
        const size = Math.abs(Math.log(b.area / s.area));
        if (d < gate && size < (tr.confirmed ? 0.9 : 1.6)) pairs.push({ tr, b, c: d / gate + size * 0.5 });
      }
    }
    pairs.sort((a, b) => a.c - b.c);
    const usedT = new Set(), usedB = new Set();
    for (const { tr, b } of pairs) {
      if (usedT.has(tr) || usedB.has(b)) continue;
      usedT.add(tr); usedB.add(b);
      tr.samples.push(b); tr.missed = 0;
      this.measure(tr, t);
    }
    const finished = [];
    this.tracks = this.tracks.filter((tr) => {
      if (usedT.has(tr) || ++tr.missed <= LOST_FRAMES) return true;
      if (tr.confirmed) finished.push(tr);
      return false;
    });
    for (const b of blobs)
      if (!usedB.has(b) && this.tracks.length < 16)
        this.tracks.push({ id: this.nextId++, samples: [b], good: [], missed: 0, confirmed: false });
    return finished;
  }

  measure(tr, t) {
    const s = tr.samples[tr.samples.length - 1];
    if (!s.edge) tr.good.push(s);
    if (tr.samples.length > 600) tr.samples.shift();
    if (tr.good.length > 600) tr.good.shift();
    const live = tr.good.filter((g) => t - g.t < FIT_WINDOW);
    tr.live = live;
    tr.vel = fitVelocity(live) || fitVelocity(tr.samples.slice(-6)) || tr.vel;
    if (tr.confirmed || live.length < 5) return;
    // Real travel is roughly straight. Waving leaves and flicker are not.
    const a = live[0], b = live[live.length - 1], net = Math.hypot(b.x - a.x, b.y - a.y);
    let path = 0;
    for (let i = 1; i < live.length; i++) path += Math.hypot(live[i].x - live[i - 1].x, live[i].y - live[i - 1].y);
    if (net > Math.max(4, 0.2 * Math.max(b.w, b.h)) && net > 0.6 * path) tr.confirmed = true;
  }

  target() {
    let cur = this.tracks.find((t) => t.id === this.targetId);
    if (!cur) {
      cur = this.tracks.filter((t) => t.confirmed && !t.missed)
        .sort((a, b) => b.samples.at(-1).area - a.samples.at(-1).area)[0];
      this.targetId = cur ? cur.id : null;
    }
    return cur && cur.confirmed ? cur : null;
  }

  // Blend this frame into the background. Things that stop moving fade into it.
  learn() {
    const { still, clean } = this, n = this.w * this.h, [Y, C] = this.ch;
    for (let i = 0; i < n; i++) {
      if (!clean[i]) {
        still[i] = 0;
        Y.bg[i] += 0.06 * (Y.cur[i] - Y.bg[i]);
        C.bg[i] += 0.06 * (C.cur[i] - C.bg[i]);
      } else if (Math.abs(Y.cur[i] - Y.last[i]) < 7) {
        if (++still[i] > 30) { Y.bg[i] = Y.cur[i]; C.bg[i] = C.cur[i]; still[i] = 0; }
      } else still[i] = 0;
      Y.last[i] = Y.cur[i];
    }
  }
}
