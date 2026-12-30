// A synthetic street with cars at known speeds, used as a stand-in camera.
const PX_PER_M = 26, CAR_M = 4.6;
const COLORS = ['#ff4b2b', '#ffffff', '#ffd21f', '#1b2a6b'];

export class DemoScene {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.width = this.canvas.width = 1280;
    this.height = this.canvas.height = 720;
    this.g = this.canvas.getContext('2d');
    this.count = 0; this.nextAt = 900; this.car = null;
  }
  get speed() { return this.car ? this.car.mps : null; }
  draw(t) {
    const { g } = this;
    this.t0 ??= t; t -= this.t0;
    const shake = [3 * Math.sin(t / 310), 2 * Math.cos(t / 420)];
    g.setTransform(1, 0, 0, 1, ...shake);
    g.fillStyle = '#9adcf5'; g.fillRect(-20, -20, 1320, 420);
    for (let i = 0; i < 12; i++) { // skyline
      const h = 90 + ((i * 73) % 130), x = i * 116 - 20;
      g.fillStyle = ['#e9f4ee', '#c3dfe4', '#f6e7cf'][i % 3]; g.fillRect(x, 400 - h, 100, h);
      g.fillStyle = '#7fa8b5';
      for (let y = 412 - h; y < 385; y += 26) for (let k = 0; k < 4; k++) g.fillRect(x + 10 + k * 22, y, 12, 14);
    }
    g.fillStyle = '#7cc05c'; g.fillRect(-20, 400, 1320, 60);
    g.fillStyle = '#59616b'; g.fillRect(-20, 455, 1320, 170);
    g.fillStyle = '#d9dde0'; for (let x = -10; x < 1300; x += 120) g.fillRect(x, 600, 64, 7);
    g.fillStyle = '#a9d27f'; g.fillRect(-20, 625, 1320, 130);
    if (!this.car && t > this.nextAt) {
      const mph = [31, 47, 24, 62][this.count % 4];
      this.car = { mps: mph * 0.44704, dir: this.count % 2 ? -1 : 1, color: COLORS[this.count % 4], at: t };
      this.count++;
    }
    const c = this.car;
    if (!c) return;
    const L = CAR_M * PX_PER_M, d = ((t - c.at) / 1000) * c.mps * PX_PER_M;
    if (d > 1280 + L + 40) { this.car = null; this.nextAt = t + 1500; return; }
    g.save();
    g.translate(c.dir > 0 ? d - L - 20 : 1300 + L - d, 512); g.scale(c.dir, 1);
    g.fillStyle = c.color; g.beginPath(); g.roundRect(0, 16, L, 26, 8); g.fill();
    g.beginPath(); g.moveTo(18, 18); g.lineTo(34, 0); g.lineTo(76, 0); g.lineTo(94, 18); g.fill();
    g.fillStyle = '#12202e'; g.fillRect(36, 5, 17, 12); g.fillRect(57, 5, 17, 12);
    for (const x of [26, 91]) { g.beginPath(); g.arc(x, 42, 10, 0, 7); g.fill(); }
    g.restore();
  }
}
