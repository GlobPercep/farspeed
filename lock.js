// Focus lock: follows the one object someone touched and nothing else.
// It remembers what the object looks like, so it can stay on it while other
// things cross in front, overlap it, or move alongside. No DOM access.
import { fitVelocity } from './tracker.js';

const LIVE = 500;         // ms of history behind the live speed
const GIVE_UP = 3000;     // ms to keep looking for a hidden object
/** Overlap of two centred boxes, 0 to 1. */
const overlap = (a, b) => {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h + b.w * b.h - w * h) : 0;
};
const holds = (b, p, m = 0) => Math.abs(p.x - b.x) < b.w / 2 + m && Math.abs(p.y - b.y) < b.h / 2 + m;
const like = (a, b, lo, hi) => a / b > lo && a / b < hi;

export class Lock {
  /**
   * box: { vx, vy, w, h } in frame pixels, centred on the object.
   * sure: false when the size is only a guess and should snap to whatever moves.
   */
  constructor(tracker, box, t, sure = true, track = null) {
    this.tr = tracker; this.sure = sure;
    this.w = box.w; this.h = box.h;
    this.x = box.vx + tracker.off.x; this.y = box.vy + tracker.off.y; // scene position
    this.usual = 16; // typical frame-to-frame difference; patterned or bendy things have more
    this.seenAt = t; this.state = 'on'; this.others = new Set(); this.look = []; this.tone = null; this.age = 0;
    this.track = { samples: [], good: [], live: [], vel: null, votes: null, confirmed: false, seen: true };
    if (track) {
      this.track.samples = track.samples.slice(-60); this.track.good = track.good.slice();
      this.track.live = track.live || []; this.track.vel = track.vel;
      this.track.votes = track.votes; this.track.confirmed = track.confirmed;
    }
    this.capture();
  }

  /** Largest difference still accepted as the same object. */
  get limit() { return Math.min(34, Math.max(26, 1.5 * this.usual + 9)); }

  /** Where it is in the current frame. */
  get box() { return { vx: this.x - this.tr.off.x, vy: this.y - this.tr.off.y, w: this.w, h: this.h }; }

  /** Remember the object's appearance: up to about 500 points inside its outline. */
  capture() {
    const { w: W, h: H, clean, ch: [Y, C] } = this.tr, b = this.box;
    const step = Math.max(1, Math.sqrt((b.w * b.h) / 500)), all = [], moving = [];
    for (let dy = -b.h / 2 + step / 2; dy < b.h / 2; dy += step)
      for (let dx = -b.w / 2 + step / 2; dx < b.w / 2; dx += step) {
        const x = Math.round(b.vx + dx), y = Math.round(b.vy + dy);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x, p = { dx, dy, y: Y.cur[i], c: C.cur[i] };
        // The corners of the box are mostly background.
        if ((2 * dx / b.w) ** 2 + (2 * dy / b.h) ** 2 < 0.8) all.push(p);
        if (clean[i]) moving.push(p);
      }
    const pts = moving.length > 0.25 * all.length && moving.length > 12 ? moving : all;
    if (pts.length > 6) this.look = pts;
    // Colours are averaged over time, so one bad moment can't replace the memory.
    const now = this.bands(b.vx, b.vy, b.w, b.h);
    this.tone = this.tone ? this.tone.map((p, k) => (p && now[k] ? [p[0] + 0.2 * (now[k][0] - p[0]), p[1] + 0.2 * (now[k][1] - p[1])] : p || now[k])) : now;
  }

  /** Colours down the middle of a box, in five bands. Hardly changes as someone walks. */
  bands(vx, vy, w, h) {
    const { w: W, h: H, ch: [Y, C] } = this.tr, out = [];
    const sx = Math.max(1, w / 14), sy = Math.max(1, h / 25);
    for (let b = 0; b < 5; b++) {
      let y0 = 0, c0 = 0, n = 0;
      for (let dy = (b / 5 - 0.5) * 0.9 * h + sy / 2; dy < ((b + 1) / 5 - 0.5) * 0.9 * h; dy += sy)
        for (let dx = -0.24 * w; dx <= 0.24 * w; dx += sx) {
          const x = Math.round(vx + dx), y = Math.round(vy + dy);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          y0 += Y.cur[y * W + x]; c0 += C.cur[y * W + x]; n++;
        }
      out.push(n ? [y0 / n, c0 / n] : null);
    }
    return out;
  }

  /** How different the bands of a box are from the remembered ones. */
  unlike(vx, vy, w = this.w, h = this.h) {
    let sum = 0, n = 0;
    this.bands(vx, vy, w, h).forEach((q, k) => {
      const p = this.tone[k];
      if (q && p) { sum += Math.min(80, Math.abs(q[0] - p[0]) + 2 * Math.abs(q[1] - p[1])); n++; }
    });
    return n >= 3 ? sum / n : Infinity;
  }

  /** Average difference between the remembered look and this spot in the frame. */
  differs(vx, vy) {
    const { w: W, h: H, ch: [Y, C] } = this.tr;
    let sum = 0, n = 0;
    for (const p of this.look) {
      const x = Math.round(vx + p.dx), y = Math.round(vy + p.dy);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x, d = Math.abs(Y.cur[i] - p.y) + 1.5 * Math.abs(C.cur[i] - p.c);
      sum += d < 60 ? d : 60; n++;
    }
    return n > this.look.length * 0.5 ? 0.45 * (sum / n) + 0.55 * this.unlike(vx, vy) : Infinity;
  }

  /** Best matching spot near a position. */
  find(vx, vy, r) {
    let best = { cost: Infinity, vx, vy }, score = Infinity;
    const tryAt = (x, y) => {
      const cost = this.differs(x, y), s = cost + 0.08 * Math.hypot(x - vx, y - vy);
      if (s < score) { score = s; best = { cost, vx: x, vy: y }; }
    };
    for (let y = -r; y <= r; y += 2) for (let x = -r; x <= r; x += 2) tryAt(vx + x, vy + y);
    const c = best;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (x || y) tryAt(c.vx + x, c.vy + y);
    const c0 = best.cost;
    const sub = (a, b) => { const d = a + b - 2 * c0; return isFinite(d) && d > 0.4 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * d))) : 0; };
    const { vx: x, vy: y } = best;
    return { cost: c0, vx: x + sub(this.differs(x - 1, y), this.differs(x + 1, y)), vy: y + sub(this.differs(x, y - 1), this.differs(x, y + 1)) };
  }

  /** Everything moving separately from this object right now. */
  neighbours() {
    return this.tr.tracks.filter((q) => !q.missed && q.samples.length > 3).map((q) => ({ id: q.id, s: q.samples[q.samples.length - 1] }));
  }

  /**
   * After losing sight of it: is this spot really someone else? Anything that was
   * already moving on its own while we could still see our object can't be it.
   */
  someoneElse(vx, vy, w = this.w, h = this.h) {
    return this.neighbours().some(({ id, s }) => this.others.has(id) &&
      Math.abs(s.vx - vx) < s.w / 2 + 2 && Math.abs(s.vy - vy) < s.h / 2 + 2) && this.unlike(vx, vy, w, h) > 9;
  }

  /** Follow it into the frame the tracker has just processed. */
  update(t, blobs) {
    if (this.state === 'gone') return this.state;
    const { tr, track } = this, { w: W, h: H, off } = tr, big = Math.max(this.w, this.h);
    const last = track.samples[track.samples.length - 1], gap = t - this.seenAt;
    const v = track.vel || { vx: 0, vy: 0 }, dt = last ? (t - last.t) / 1000 : 0;
    // While hidden, trust the old heading less and less.
    const go = Math.min(dt, 0.5) + 0.75 * Math.max(0, dt - 0.5);
    const px = (last ? last.x + v.vx * go : this.x) - off.x, py = (last ? last.y + v.vy * go : this.y) - off.y;

    if (!this.sure) { // Size unknown: take the outline of whatever starts moving here.
      const b = blobs.filter((q) => Math.abs(q.vx - px) < (q.w + this.w) / 2 && Math.abs(q.vy - py) < (q.h + this.h) / 2)
        .sort((p, q) => Math.hypot(p.vx - px, p.vy - py) - Math.hypot(q.vx - px, q.vy - py))[0];
      if (b && b.area > 25) { this.w = b.w; this.h = b.h; this.sure = true; return this.keep(t, b.vx, b.vy, b, true); }
      return this.state; // Hold the touched spot.
    }

    const r = Math.min(26, Math.max(6, 0.3 * big) + gap / 40);
    const m = this.find(px, py, Math.round(r));
    // An outline of the right size at the right place is the most precise measurement.
    // Sizes that jump mean it has merged with a neighbour, so the outline is ignored.
    const lost = gap > 150;
    if (lost && this.someoneElse(m.vx, m.vy)) m.cost = Infinity;
    if (this.pull) { m.vx += this.pull.x; m.vy += this.pull.y; this.pull = null; }
    const near = m.cost < this.limit ? m : { vx: px, vy: py }, reach = Math.max(5, (gap > 300 ? 0.5 : 0.3) * big) + gap / 30;
    const b = blobs.filter((q) => like(q.h, this.h, 0.75, 1.33) && like(q.w, this.w, 0.55, 1.6) &&
        (like(q.w, this.w, 0.75, 1.33) || q.h > q.w) && Math.hypot(q.vx - near.vx, q.vy - near.vy) < reach)
      .map((q) => ({ q, cost: this.find(q.vx, q.vy, 2).cost }))
      .filter((o) => o.cost < this.limit * (lost ? 1 : 1.2) && !(lost && this.someoneElse(o.q.vx, o.q.vy, o.q.w, o.q.h)))
      .sort((p, q) => p.cost + Math.hypot(p.q.vx - near.vx, p.q.vy - near.vy) / big * 20 - q.cost - Math.hypot(q.q.vx - near.vx, q.q.vy - near.vy) / big * 20)[0];
    if (b) {
      this.w += 0.15 * (b.q.w - this.w); this.h += 0.15 * (b.q.h - this.h);
      return this.keep(t, b.q.vx, b.q.vy, b.q, b.cost < this.limit * 0.8);
    }
    if (m.cost < this.limit) this.usual += 0.1 * (m.cost - this.usual);
    if (m.cost < this.limit) return this.keep(t, m.vx, m.vy, null, false);

    // Hidden or out of view: keep going where it was heading, but record nothing.
    this.state = 'searching';
    this.x = px + off.x; this.y = py + off.y;
    const out = px < 0 || py < 0 || px > W || py > H;
    if (gap > GIVE_UP || (out && gap > 250)) this.state = 'gone';
    return this.state;
  }

  keep(t, vx, vy, blob, refresh) {
    const { tr, track } = this, w = blob ? blob.w : this.w, h = blob ? blob.h : this.h;
    this.state = 'on'; this.seenAt = t; this.outlined = !!blob;
    this.x = vx + tr.off.x; this.y = vy + tr.off.y;
    for (const { id, s } of this.neighbours()) {
      const apart = Math.abs(s.vx - vx) > (s.w + w) / 2 || Math.abs(s.vy - vy) > (s.h + h) / 2;
      if (apart) this.others.add(id); else if (blob) this.others.delete(id);
    }
    const edge = vx - w / 2 <= 2 || vy - h / 2 <= 2 || vx + w / 2 >= tr.w - 3 || vy + h / 2 >= tr.h - 3;
    const s = { t, x: this.x, y: this.y, vx, vy, w, h, edge, area: w * h };
    track.samples.push(s); if (!edge) track.good.push(s);
    if (track.samples.length > 600) track.samples.shift();
    if (track.good.length > 900) track.good.shift();
    track.live = track.good.filter((q) => t - q.t < LIVE);
    track.vel = fitVelocity(track.live) || fitVelocity(track.samples.slice(-6)) || track.vel;
    if (refresh && !edge && ++this.age % 4 === 1) this.capture();
    if (!track.confirmed && track.live.length >= 5) {
      const a = track.good.find((q) => t - q.t < 2 * LIVE), net = Math.hypot(s.x - a.x, s.y - a.y);
      track.confirmed = net > Math.max(4, 0.2 * Math.max(w, h));
    }
    return this.state;
  }

  /** Which outline is under the finger? */
  choose(boxes, from, finger) {
    const mine = { x: from.x, y: from.y, w: this.w, h: this.h };
    const under = boxes.filter((b) => holds(b, finger, 4)).sort((a, b) => a.w * a.h - b.w * b.h);
    const first = under[0];
    if (!first || !this.sure) return first;
    const fit = under.find((b) => overlap(b, mine) > 0.6);
    if (fit) return fit;
    // Smaller than what is moving: either one of a group, or just a part of the
    // object. Believe it only if something else is in there too.
    const group = boxes.some((b) => b !== first && holds(mine, b) && overlap(b, first) < 0.3);
    return first.w * first.h > mine.w * mine.h || group ? first : { ...first, ...mine };
  }

  /**
   * The recognizer's outlines around the object, in scene positions, plus where
   * this lock was when it was asked. Corrects drift and finds the object again.
   * Returns the outline that is this object, if any.
   */
  sees(boxes, from, t, touched = null) {
    if (this.state === 'gone') return null;
    const on = this.state === 'on', { off } = this.tr, big = Math.max(this.w, this.h);
    const dx = on ? this.x - from.x : 0, dy = on ? this.y - from.y : 0; // moved while recognition ran
    let best = null, low = Infinity;
    if (touched) {
      const b = this.choose(boxes, from, touched);
      if (b) best = { ...b, x: b.x + dx, y: b.y + dy };
    } else for (const q of boxes) {
      const b = { ...q, x: q.x + dx, y: q.y + dy }, far = Math.hypot(b.x - this.x, b.y - this.y) / big;
      const size = Math.abs(Math.log(b.h / this.h)) + 0.5 * Math.abs(Math.log(b.w / this.w));
      const odd = this.unlike(b.x - off.x, b.y - off.y, b.w, b.h);
      if (size > 0.9 || odd > (on ? 40 : 28) || far > (on ? 0.6 : 0.4 + (t - this.seenAt) / 1000)) continue;
      if (!on && this.someoneElse(b.x - off.x, b.y - off.y, b.w, b.h)) continue;
      const score = odd + 25 * far + 15 * size;
      if (score < low) { low = score; best = b; }
    }
    if (!best) return null;
    if (touched && !(this.sure && overlap(best, this) > 0.6)) {
      this.w = best.w; this.h = best.h; this.x = best.x; this.y = best.y; this.sure = true; this.tone = null;
      Object.assign(this.track, { samples: [], good: [], live: [], vel: null, votes: null, confirmed: false });
      this.capture();
    } else if (!on) { // found again
      this.keep(t, best.x - off.x, best.y - off.y, null, false); this.capture();
    } else if (!this.outlined) { // following by looks alone: pull back onto the object
      this.w += 0.4 * (best.w - this.w); this.h += 0.4 * (best.h - this.h);
      this.pull = { x: 0.6 * (best.x - this.x), y: 0.6 * (best.y - this.y) };
      this.capture();
    }
    return best;
  }

  /** Zoom changed around the middle of the view. Call after the next frame is loaded. */
  static zoomed(box, k, W, H) {
    return { vx: (box.vx - W / 2) * k + W / 2, vy: (box.vy - H / 2) * k + H / 2, w: box.w * k, h: box.h * k };
  }
}
