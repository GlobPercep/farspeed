// FarSpeed motion engine. No DOM access, so it can be tested in Node.
// Finds moving objects in small RGBA frames, cancels out camera shake and
// panning, and reports each object's velocity and size in frame pixels.

const SEARCH = 24;          // largest camera shift handled between frames, px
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

/** Weighted line fit that ignores outliers. Returns slope per ms and its standard error. */
export function robustLine(t, v) {
  const n = t.length;
  let w = new Array(n).fill(1), slope = 0, icpt = 0, se = Infinity;
  for (let pass = 0; pass < 5; pass++) {
    let sw = 0, mt = 0, mv = 0, tt = 0, tv = 0;
    for (let i = 0; i < n; i++) { sw += w[i]; mt += w[i] * t[i]; mv += w[i] * v[i]; }
    mt /= sw; mv /= sw;
    for (let i = 0; i < n; i++) { const d = t[i] - mt; tt += w[i] * d * d; tv += w[i] * d * (v[i] - mv); }
    if (!tt) break;
    slope = tv / tt; icpt = mv - slope * mt;
    const r = v.map((q, i) => Math.abs(q - icpt - slope * t[i]));
    const sd = Math.max(1.4826 * median(r), 1e-9);
    // Neighbouring frames share errors, so the plain formula is too optimistic: double it.
    se = 2 * sd / Math.sqrt(tt);
    w = r.map((q) => { const u = q / (4.7 * sd); return u < 1 ? (1 - u * u) ** 2 : 1e-6; });
  }
  return { slope, icpt, se };
}

/**
 * Turn tracked samples into metres per second, with an error estimate.
 *   dim      which side the real size describes: 'along' the travel direction
 *            (car, bike), 'height' (person) or 'across' it (ball: ignores blur)
 *   size     real size in metres; sizeErr: how uncertain that is, as a fraction
 *   scale    correction to the measured pixel size, from the recogniser
 *   focal    focal length in frame pixels, to notice travel towards the camera
 */
export function estimate(samples, { dim, size, sizeErr = 0, scale = 1, focal = 0 }) {
  if (samples.length < 5) return null;
  const a = samples[0], b = samples[samples.length - 1];
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const useH = dim === 'height' || (dim === 'along') !== horizontal;
  const near = (v, m, tol) => Math.abs(v - m) <= Math.max(1.5, tol * m);
  const mw = median(samples.map((s) => s.w)), mh = median(samples.map((s) => s.h));
  // Drop frames where part of the object was hidden or merged with something else.
  // The side we don't measure may vary more: a walker's legs open and close.
  const ok = samples.filter((s) => near(s.w, mw, useH ? 0.7 : 0.2) && near(s.h, mh, useH ? 0.2 : 0.4));
  const n = ok.length;
  if (n < 5 || ok[n - 1].t - ok[0].t < 100) return null;

  const t = ok.map((s) => s.t - ok[0].t), span = t[n - 1];
  const len = ok.map((s) => (useH ? s.h : s.w));
  const mid = median(len), grow = robustLine(t, len);
  const growing = n >= 10 && Math.abs(grow.slope) * span > Math.max(1, 0.03 * mid) && Math.abs(grow.slope) > 3 * grow.se;
  const lenAt = (q) => (growing ? Math.max(mid * 0.4, grow.icpt + grow.slope * q) : mid);

  // Count travel in body lengths, using the size it appeared at each moment.
  const dx = robustLine(t, ok.map((s) => s.x)).slope, dy = robustLine(t, ok.map((s) => s.y)).slope;
  const v = Math.hypot(dx, dy);
  if (!v) return null;
  const travel = [0];
  for (let i = 1; i < n; i++) {
    const d = ((ok[i].x - ok[i - 1].x) * dx + (ok[i].y - ok[i - 1].y) * dy) / v;
    travel.push(travel[i - 1] + d / lenAt((t[i] + t[i - 1]) / 2));
  }
  const fit = robustLine(t, travel), rate = Math.max(0, fit.slope * 1000);
  const mps = (rate * size) / scale;
  const spread = 1.4826 * median(len.map((q, i) => Math.abs(q - lenAt(t[i]))));
  const lenErr = (spread / Math.sqrt(n) + 0.5) / mid;
  const rel = Math.hypot(rate ? fit.se * 1000 / rate : 1, lenErr, sizeErr);
  const depth = growing ? (focal * size * Math.abs(grow.slope) * 1000) / (mid * mid) : 0;
  return { mps, err: mps * rel, px: mid, lengths: Math.abs(travel[n - 1]), dir: Math.sign(dx), angled: depth > 0.6 * mps };
}

/**
 * Speed of a finished track. Long tracks are measured in short overlapping
 * pieces, so an object that turns or slows still gets its typical speed.
 */
export function summarize(samples, spec) {
  const whole = estimate(samples, spec);
  if (!whole || samples[samples.length - 1].t - samples[0].t < 2500) return whole;
  const parts = [];
  for (let from = samples[0].t; from + 1500 <= samples[samples.length - 1].t; from += 500) {
    const e = estimate(samples.filter((s) => s.t >= from && s.t < from + 1500), spec);
    if (e && e.err < 0.3 * e.mps) parts.push(e);
  }
  if (parts.length < 3) return whole;
  const mps = median(parts.map((p) => p.mps));
  const spread = 1.4826 * median(parts.map((p) => Math.abs(p.mps - mps)));
  // Overlapping pieces share data, hence a third of the count.
  const err = Math.hypot(spread / Math.sqrt(parts.length / 3), median(parts.map((p) => p.err)));
  return { ...whole, mps, err, lengths: Math.max(whole.lengths, ...parts.map((p) => p.lengths)) };
}

export class Tracker {
  constructor(w, h) {
    this.w = w; this.h = h;
    const n = w * h;
    this.ch = [0, 1].map(() => ({
      cur: new Float32Array(n), bg: new Float32Array(n), last: new Float32Array(n), tmp: new Float32Array(n),
    }));
    this.still = new Uint8Array(n);
    this.mask = new Uint8Array(n);
    this.clean = new Uint8Array(n);
    this.fat = new Uint8Array(n);
    this.stack = new Int32Array(n);
    this.count = {}; // pixels compared by cost(), for each step
    for (const step of [4, 7]) {
      let k = 0;
      for (let y = SEARCH + 3; y < h - SEARCH - 3; y += step) for (let x = SEARCH + 3 + (y % step); x < w - SEARCH - 3; x += step) k++;
      this.count[step] = k;
    }
    this.reset();
  }

  reset() {
    this.ready = false;
    this.origin = { x: 0, y: 0 };
    this.off = { x: 0, y: 0 }; // frame position + off = position in the scene
    this.tracks = [];
    this.targetId = null;
    this.nextId = 1;
  }

  /** Feed one frame. Returns { target, finished, blobs, steady }. */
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

    this.off = { x: this.origin.x + reg.sx, y: this.origin.y + reg.sy };
    this.segment(reg.cost);
    const blobs = this.blobs(), finished = this.associate(blobs, t, reg);
    this.learn();
    return { target: this.target(), finished, blobs, steady: Math.hypot(reg.x, reg.y) < 8 };
  }

  rebuild() {
    for (const c of this.ch) { c.bg.set(c.cur); c.last.set(c.cur); }
    this.still.fill(0);
    this.ready = true;
    const finished = this.tracks.filter((t) => t.confirmed);
    this.tracks = []; this.targetId = null;
    this.clean.fill(0);
    return { target: null, finished, blobs: [], steady: false };
  }

  // Camera movement: find the shift that best lines this frame up with the background.
  // Stops early, with Infinity, once the average is certain to end up above `limit`.
  cost(ox, oy, step, limit = Infinity) {
    const { w, h } = this, { cur, bg } = this.ch[0], k = this.count[step], stop = limit * k;
    let sum = 0;
    const m = SEARCH + 3;
    for (let y = m; y < h - m; y += step) {
      const a = y * w, b = (y + oy) * w + ox;
      for (let x = m + (y % step); x < w - m; x += step) {
        const d = Math.abs(cur[a + x] - bg[b + x]);
        sum += d < 40 ? d : 40;
      }
      if (sum > stop) return Infinity;
    }
    return sum / k;
  }

  register() {
    let bx = 0, by = 0, best = this.cost(0, 0, 7);
    const still = best;
    for (let oy = -SEARCH; oy <= SEARCH; oy += 3)
      for (let ox = -SEARCH; ox <= SEARCH; ox += 3) {
        const c = this.cost(ox, oy, 7, best) + 0.02 * Math.hypot(ox, oy);
        if (c < best) { best = c; bx = ox; by = oy; }
      }
    // A flat scene gives no reliable shift: only believe a clear improvement.
    if (best > still - 0.15) { bx = by = 0; }
    let fx = bx, fy = by, fine = Infinity;
    for (let oy = by - 2; oy <= by + 2; oy++)
      for (let ox = bx - 2; ox <= bx + 2; ox++) {
        const c = this.cost(ox, oy, 4, fine) + (ox || oy ? 0.1 : 0);
        if (c < fine) { fine = c; fx = ox; fy = oy; }
      }
    const c0 = this.cost(fx, fy, 4);
    const sub = (a, b) => {
      const d = a + b - 2 * c0;
      return d > 0.4 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * d))) : 0;
    };
    return {
      x: fx, y: fy, cost: c0,
      sx: sub(this.cost(fx - 1, fy, 4), this.cost(fx + 1, fy, 4)),
      sy: sub(this.cost(fx, fy - 1, 4), this.cost(fx, fy + 1, 4)),
    };
  }

  shift(ox, oy) {
    const { w, h } = this;
    const x0 = Math.max(0, -ox), x1 = Math.min(w, w - ox);
    const move = (src, dst, fill) => {
      if (fill) dst.set(fill); else dst.fill(0);
      for (let y = Math.max(0, -oy); y < Math.min(h, h - oy); y++)
        dst.set(src.subarray((y + oy) * w + x0 + ox, (y + oy) * w + x1 + ox), y * w + x0);
      src.set(dst);
    };
    const [Y, C] = this.ch;
    move(Y.bg, Y.tmp, Y.cur); move(C.bg, C.tmp, C.cur); move(Y.last, Y.tmp, Y.cur);
    move(this.still, this.fat, null);
  }

  // Mark pixels that no nearby background pixel can explain.
  segment(cost) {
    const { w, h, mask, clean } = this, n = w * h;
    const thr = Math.max(12, 8 + 2 * cost);
    mask.fill(0);
    for (const { bg, cur } of this.ch)
      for (let i = 0; i < n; i++) {
        const q = cur[i], b = bg[i];
        // Nearly every pixel matches its own background. Only the rest need their neighbours checked.
        if (q >= b - thr && q <= b + thr) continue;
        const x = i % w, l = x ? 1 : 0, r = x < w - 1 ? 1 : 0, u = i >= w ? i - w : i, d = i < n - w ? i + w : i;
        const lo = Math.min(bg[u - l], bg[u], bg[u + r], bg[i - l], b, bg[i + r], bg[d - l], bg[d], bg[d + r]);
        const hi = Math.max(bg[u - l], bg[u], bg[u + r], bg[i - l], b, bg[i + r], bg[d - l], bg[d], bg[d + r]);
        if (q < lo - thr || q > hi + thr) mask[i] = 1;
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
    const { w, h, clean, fat, stack } = this, R = 3, out = [];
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
      if (area < 12 || bw * bh > w * h * 0.7) continue;
      const L = this.edge(x0, 1, y0, y1, false), R = this.edge(x1, -1, y0, y1, false);
      const T = this.edge(y0, 1, x0, x1, true), B = this.edge(y1, -1, x0, x1, true);
      out.push({ area, w: Math.max(1, bw - L - R), h: Math.max(1, bh - T - B),
        vx: (x0 + L + x1 + 1 - R) / 2, vy: (y0 + T + y1 + 1 - B) / 2,
        edge: x0 <= 2 || y0 <= 2 || x1 >= w - 3 || y1 >= h - 3 });
    }
    return out.sort((a, b) => b.area - a.area).slice(0, 10);
  }

  /**
   * How far inside its outermost pixels an object's edge really lies, 0 to 1.6 px.
   * A pixel the object only half covers differs from the background half as much
   * as one it fills, which places the edge to a fraction of a pixel.
   */
  edge(at, dir, from, to, vertical) {
    const { w, clean, ch: [Y, C] } = this;
    const diff = (i) => Math.abs(Y.cur[i] - Y.bg[i]) + Math.abs(C.cur[i] - C.bg[i]);
    let gap = 0, n = 0;
    for (let q = from; q <= to; q++) {
      const i = vertical ? at * w + q : q * w + at, step = vertical ? dir * w : dir;
      if (!clean[i] || !clean[i + step] || !clean[i + 2 * step]) continue;
      const full = diff(i + 2 * step);
      if (full < 12) continue;
      gap += Math.max(0, 1 - diff(i) / full) + Math.max(0, 1 - diff(i + step) / full); n++;
    }
    return n ? Math.min(1.6, gap / n) : 0.5;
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
    tr.live = tr.good.filter((g) => t - g.t < FIT_WINDOW);
    const live = tr.confirmed ? tr.live : tr.good.filter((g) => t - g.t < 2 * FIT_WINDOW);
    tr.vel = fitVelocity(tr.live) || fitVelocity(tr.samples.slice(-6)) || tr.vel;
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
    const { still, clean, w, h } = this, n = w * h, [Y, C] = this.ch;
    // A slow object must not fade into the background while it is still moving.
    for (const tr of this.tracks) {
      if (!tr.confirmed || tr.missed || !tr.vel || Math.hypot(tr.vel.vx, tr.vel.vy) < 4) continue;
      const s = tr.samples[tr.samples.length - 1];
      const x0 = Math.max(0, Math.floor(s.vx - s.w / 2)), x1 = Math.min(w, Math.ceil(s.vx + s.w / 2));
      for (let y = Math.max(0, Math.floor(s.vy - s.h / 2)); y < Math.min(h, s.vy + s.h / 2); y++)
        still.fill(0, y * w + x0, y * w + x1);
    }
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
