// Real-flame detector. A lighter flame on a webcam is a small, very bright, warm blob that sits
// just above the hand holding it, and it flickers. We only look near hands, so ceiling lights
// and windows don't count.
import type { Hand } from "./vision";

export interface Flame {
  x: number; // operator space, flame tip
  y: number;
  r: number;
  strength: number; // 0..1
}

export class FlameDetector {
  private c: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  readonly w = 192;
  readonly h = 108;
  private streak = 0;
  private miss = 0;
  private areas: number[] = [];
  flame: Flame | null = null;
  /** debug: search boxes + candidate pixels (operator space) */
  debug: { rois: { x: number; y: number; w: number; h: number }[]; px: number } = { rois: [], px: 0 };
  sensitivity = 1; // 0.5 strict .. 1.5 loose
  enabled = true;

  constructor(
    private W: number,
    private H: number,
  ) {
    this.c = document.createElement("canvas");
    this.c.width = this.w;
    this.c.height = this.h;
    this.ctx = this.c.getContext("2d", { willReadFrequently: true })!;
  }

  update(video: HTMLVideoElement, hands: Hand[]): Flame | null {
    this.debug.rois = [];
    this.debug.px = 0;
    if (!this.enabled || video.readyState < 2 || !hands.length) return this.decay();
    // draw mirrored so sample coords match operator space directly
    this.ctx.save();
    this.ctx.translate(this.w, 0);
    this.ctx.scale(-1, 1);
    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    this.ctx.restore();
    const sx = this.w / this.W;
    const sy = this.h / this.H;
    let best: { x: number; y: number; top: number; n: number; warm: number } | null = null;
    for (const hand of hands) {
      const xs = hand.pts.map((p) => p.x);
      const ys = hand.pts.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const pad = hand.size * 0.6;
      // the flame is above and around the fist, never far below it
      const roi = {
        x: Math.max(0, minX - pad),
        y: Math.max(0, minY - hand.size * 1.6),
        w: 0,
        h: 0,
      };
      roi.w = Math.min(this.W, maxX + pad) - roi.x;
      roi.h = Math.min(this.H, maxY + hand.size * 0.2) - roi.y;
      this.debug.rois.push(roi);
      const rx = Math.floor(roi.x * sx);
      const ry = Math.floor(roi.y * sy);
      const rw = Math.max(1, Math.floor(roi.w * sx));
      const rh = Math.max(1, Math.floor(roi.h * sy));
      const data = this.ctx.getImageData(rx, ry, rw, rh).data;
      let n = 0;
      let warm = 0;
      let cx = 0;
      let cy = 0;
      let top = Infinity;
      const s = this.sensitivity;
      for (let j = 0; j < rh; j++)
        for (let i = 0; i < rw; i++) {
          const o = (j * rw + i) * 4;
          const r = data[o];
          const g = data[o + 1];
          const b = data[o + 2];
          // blown-out core (near white, slightly warm) or saturated yellow/orange body
          const core = r > 250 - 15 * s && g > 235 - 25 * s && b > 150 && r >= b;
          const body = r > 230 - 25 * s && g > 120 && g < 235 && b < 140 + 30 * s && r - b > 90 - 20 * s;
          if (core || body) {
            n++;
            if (body) warm++;
            cx += i;
            cy += j;
            if (j < top) top = j;
          }
        }
      this.debug.px += n;
      // too few = noise; too many = a lamp or a white wall, not a lighter
      const area = rw * rh;
      if (n >= 3 && n < Math.max(30, area * 0.12) && warm >= 1 && (!best || n > best.n)) {
        best = {
          x: (rx + cx / n) / sx,
          y: (ry + cy / n) / sy,
          top: (ry + top) / sy,
          n,
          warm,
        };
      }
    }
    if (!best) return this.decay();
    this.miss = 0;
    this.areas.push(best.n);
    if (this.areas.length > 10) this.areas.shift();
    this.streak++;
    // a flame flickers: its blob area wobbles frame to frame (a static lamp does not)
    const mean = this.areas.reduce((a, b) => a + b, 0) / this.areas.length;
    const wobble = this.areas.length > 4 ? Math.sqrt(this.areas.reduce((a, b) => a + (b - mean) ** 2, 0) / this.areas.length) / Math.max(1, mean) : 0.2;
    if (this.streak >= 3 && wobble > 0.04) {
      const strength = Math.min(1, 0.4 + best.n / 40);
      const prev = this.flame;
      const x = prev ? prev.x + (best.x - prev.x) * 0.6 : best.x;
      const y = prev ? prev.y + (best.top - prev.y) * 0.6 : best.top;
      this.flame = { x, y, r: 10 + Math.sqrt(best.n) * 6, strength };
    }
    return this.flame;
  }

  private decay() {
    this.streak = 0;
    if (++this.miss > 4) {
      this.flame = null;
      this.areas = [];
    }
    return this.flame;
  }
}
