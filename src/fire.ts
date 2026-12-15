// Fire: a cellular burn simulation for the wall of text, plus flame / ember / ash particles.
// All coordinates are operator space (the mirrored view the person sees of themselves).

export class BurnSheet {
  readonly cell = 6;
  readonly cols: number;
  readonly rows: number;
  /** 0 intact, 1 burning, 2 ash */
  private state: Uint8Array;
  private burnT: Float32Array;
  private mask: HTMLCanvasElement;
  private glow: HTMLCanvasElement;
  private mctx: CanvasRenderingContext2D;
  private gctx: CanvasRenderingContext2D;
  private img: ImageData;
  private gimg: ImageData;
  private tmp: HTMLCanvasElement;
  burning = 0;
  ash = 0;
  started = false;

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.cols = Math.max(1, Math.ceil(w / this.cell));
    this.rows = Math.max(1, Math.ceil(h / this.cell));
    const n = this.cols * this.rows;
    this.state = new Uint8Array(n);
    this.burnT = new Float32Array(n);
    this.mask = canvas(this.cols, this.rows);
    this.glow = canvas(this.cols, this.rows);
    this.mctx = this.mask.getContext("2d")!;
    this.gctx = this.glow.getContext("2d")!;
    this.img = this.mctx.createImageData(this.cols, this.rows);
    this.gimg = this.gctx.createImageData(this.cols, this.rows);
    this.tmp = canvas(w, h);
  }

  /** share of the paper that has burned away */
  get fraction() {
    return (this.ash - this.empty) / Math.max(1, this.cols * this.rows - this.empty);
  }

  /** Cells with no paper under them (transparent corners, margins) start as ash: they never glow. */
  seedFromPaper(paper: HTMLCanvasElement) {
    if (!paper.width || !paper.height) return;
    const c = canvas(this.cols, this.rows);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(paper, 0, 0, paper.width, paper.height, 0, 0, paper.width / this.cell, paper.height / this.cell);
    const d = g.getImageData(0, 0, this.cols, this.rows).data;
    for (let k = 0; k < this.state.length; k++)
      if (d[k * 4 + 3] < 40) {
        this.state[k] = 2;
        this.ash++;
      }
    this.empty = this.ash;
  }
  private empty = 0;

  /** Light the sheet at a point (sheet-local px). */
  ignite(x: number, y: number, r = 14) {
    const c0 = Math.floor(x / this.cell);
    const r0 = Math.floor(y / this.cell);
    const rc = Math.ceil(r / this.cell);
    for (let j = -rc; j <= rc; j++)
      for (let i = -rc; i <= rc; i++) {
        if (i * i + j * j > rc * rc) continue;
        const c = c0 + i;
        const rr = r0 + j;
        if (c < 0 || rr < 0 || c >= this.cols || rr >= this.rows) continue;
        const k = rr * this.cols + c;
        if (this.state[k] === 0) {
          this.state[k] = 1;
          this.burnT[k] = Math.random() * 0.2;
          this.burning++;
          this.started = true;
        }
      }
  }

  /** Relight scattered leftovers (islands the fire could not reach). */
  igniteLeftovers(n = 6) {
    const intact: number[] = [];
    for (let k = 0; k < this.state.length; k++) if (this.state[k] === 0) intact.push(k);
    for (let i = 0; i < n && intact.length; i++) {
      const k = intact.splice(Math.floor(Math.random() * intact.length), 1)[0];
      this.ignite((k % this.cols) * this.cell, Math.floor(k / this.cols) * this.cell, 10);
    }
  }

  /** Advance the fire. Calls spawn() for some burning cells (for flame particles). */
  step(dt: number, spawn: (x: number, y: number, intensity: number) => void) {
    const { cols, rows, state, burnT } = this;
    const life = 0.9;
    const spread = 7.5; // per second, per neighbor
    const toIgnite: number[] = [];
    for (let k = 0; k < state.length; k++) {
      if (state[k] !== 1) continue;
      burnT[k] += dt;
      const c = k % cols;
      const r = (k / cols) | 0;
      // fire climbs faster than it falls
      const p = spread * dt;
      if (r > 0 && state[k - cols] === 0 && Math.random() < p * 1.6) toIgnite.push(k - cols);
      if (r < rows - 1 && state[k + cols] === 0 && Math.random() < p * 0.55) toIgnite.push(k + cols);
      if (c > 0 && state[k - 1] === 0 && Math.random() < p) toIgnite.push(k - 1);
      if (c < cols - 1 && state[k + 1] === 0 && Math.random() < p) toIgnite.push(k + 1);
      if (Math.random() < dt * 5) spawn(c * this.cell + this.cell / 2, r * this.cell, 1 - burnT[k] / life);
      if (burnT[k] > life) {
        state[k] = 2;
        this.burning--;
        this.ash++;
      }
    }
    for (const k of toIgnite)
      if (state[k] === 0) {
        state[k] = 1;
        burnT[k] = 0;
        this.burning++;
      }
  }

  /** Rebuild the mask textures from the simulation. Call once per frame, before draw(). */
  prepare() {
    const { cols, rows, state, burnT } = this;
    const d = this.img.data;
    const g = this.gimg.data;
    for (let k = 0; k < state.length; k++) {
      const s = state[k];
      const o = k * 4;
      g[o + 3] = 0;
      d[o + 3] = 0;
      if (s === 1) {
        const t = burnT[k] / 0.9;
        d[o] = 40;
        d[o + 1] = 14;
        d[o + 2] = 4;
        d[o + 3] = Math.min(255, 140 + t * 115);
        g[o] = 255;
        g[o + 1] = 120 + (1 - t) * 110;
        g[o + 2] = 30;
        g[o + 3] = Math.max(0, 255 * (1 - t * 0.6));
      } else if (s === 0) {
        // char halo on intact paper that touches the fire
        const c = k % cols;
        const r = (k / cols) | 0;
        if (
          (c > 0 && state[k - 1] === 1) ||
          (c < cols - 1 && state[k + 1] === 1) ||
          (r > 0 && state[k - cols] === 1) ||
          (r < rows - 1 && state[k + cols] === 1)
        ) {
          d[o] = 70;
          d[o + 1] = 32;
          d[o + 2] = 8;
          d[o + 3] = 110;
        }
      }
    }
    this.mctx.putImageData(this.img, 0, 0);
    this.gctx.putImageData(this.gimg, 0, 0);
    this.ashOnly();
  }

  /**
   * Composite the burning sheet: paper with ragged holes, scorched edges, glowing front.
   * Operator view: drawn as is. Call view: the paper stays readable, the burn pattern is mirrored
   * so the holes line up with where the flames are in the true-facing picture.
   */
  draw(dst: CanvasRenderingContext2D, paper: HTMLCanvasElement, dx: number, dy: number, mirror: boolean, W: number) {
    if (!this.ashCanvas) this.prepare(); // ignited after this frame's prepare()
    const fw = this.cols * this.cell;
    const fh = this.rows * this.cell;
    const t = this.tmp.getContext("2d")!;
    t.globalCompositeOperation = "copy";
    t.drawImage(paper, 0, 0);
    t.imageSmoothingEnabled = true;
    t.save();
    if (!mirror) {
      t.translate(fw, 0);
      t.scale(-1, 1);
    }
    t.globalCompositeOperation = "source-atop";
    t.drawImage(this.mask, 0, 0, fw, fh);
    t.globalCompositeOperation = "destination-out";
    t.drawImage(this.ashCanvas!, 0, 0, fw, fh);
    t.restore();
    t.globalCompositeOperation = "source-over";

    const x = mirror ? dx : W - dx - this.w;
    dst.save();
    dst.drawImage(this.tmp, x, dy);
    dst.globalCompositeOperation = "lighter";
    dst.globalAlpha = 0.8;
    dst.imageSmoothingEnabled = true;
    if (mirror) dst.drawImage(this.glow, x, dy, fw, fh);
    else {
      dst.translate(x + fw, dy);
      dst.scale(-1, 1);
      dst.drawImage(this.glow, 0, 0, fw, fh);
    }
    dst.restore();
  }

  private ashCanvas?: HTMLCanvasElement;
  private ashImg?: ImageData;
  private ashOnly(): HTMLCanvasElement {
    if (!this.ashCanvas) {
      this.ashCanvas = canvas(this.cols, this.rows);
      this.ashImg = this.ashCanvas.getContext("2d")!.createImageData(this.cols, this.rows);
    }
    const a = this.ashImg!.data;
    for (let k = 0; k < this.state.length; k++) a[k * 4 + 3] = this.state[k] === 2 ? 255 : 0;
    this.ashCanvas.getContext("2d")!.putImageData(this.ashImg!, 0, 0);
    return this.ashCanvas;
  }

}

// ---------- particles ----------
const enum Kind {
  Flame,
  Ember,
  Ash,
  Smoke,
}
interface P {
  k: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  rot: number;
  vr: number;
  settled: number;
}

export class Particles {
  private ps: P[] = [];
  private flameSprite = sprite(64, [
    [0, "rgba(255,250,220,1)"],
    [0.25, "rgba(255,200,90,0.9)"],
    [0.55, "rgba(255,110,30,0.45)"],
    [1, "rgba(255,60,10,0)"],
  ]);
  private smokeSprite = sprite(64, [
    [0, "rgba(40,36,34,0.35)"],
    [1, "rgba(40,36,34,0)"],
  ]);
  max = 1800;

  get count() {
    return this.ps.length;
  }

  flame(x: number, y: number, intensity = 1) {
    if (this.ps.length > this.max) return;
    this.ps.push({
      k: Kind.Flame, x: x + rnd(-3, 3), y, vx: rnd(-12, 12), vy: rnd(-90, -45) * (0.6 + intensity * 0.6),
      life: 0, max: rnd(0.35, 0.75), size: rnd(10, 22) * (0.5 + intensity), rot: 0, vr: 0, settled: 0,
    });
    if (Math.random() < 0.12) this.ember(x, y);
    if (Math.random() < 0.18) this.ash(x, y);
    if (Math.random() < 0.05) this.smoke(x, y);
  }

  /** A clean fingertip flame: fire and the odd ember, no ash or smoke. */
  torch(x: number, y: number, size = 1) {
    if (this.ps.length > this.max) return;
    this.ps.push({
      k: Kind.Flame, x: x + rnd(-2.5, 2.5), y: y + rnd(-2, 3), vx: rnd(-10, 10), vy: rnd(-110, -60),
      life: 0, max: rnd(0.22, 0.45), size: rnd(9, 17) * size, rot: 0, vr: 0, settled: 0,
    });
    if (Math.random() < 0.06) this.ember(x, y);
  }

  /** Sparks for a lighting or impact. */
  burst(x: number, y: number, n = 24) {
    for (let i = 0; i < n; i++) {
      if (this.ps.length > this.max) return;
      const a = Math.random() * Math.PI * 2;
      const v = rnd(80, 320);
      this.ps.push({
        k: Kind.Ember, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0, max: rnd(0.4, 1.1),
        size: rnd(1.4, 3), rot: 0, vr: 0, settled: 0,
      });
    }
    for (let i = 0; i < n / 3; i++) this.torch(x, y, 1.6);
  }

  ember(x: number, y: number) {
    if (this.ps.length > this.max) return;
    this.ps.push({
      k: Kind.Ember, x, y, vx: rnd(-30, 30), vy: rnd(-120, -40), life: 0, max: rnd(0.8, 2.2),
      size: rnd(1.2, 2.6), rot: 0, vr: 0, settled: 0,
    });
  }

  ash(x: number, y: number) {
    if (this.ps.length > this.max) return;
    this.ps.push({
      k: Kind.Ash, x, y, vx: rnd(-25, 25), vy: rnd(-40, 10), life: 0, max: rnd(3, 6),
      size: rnd(2, 5), rot: rnd(0, 6.28), vr: rnd(-6, 6), settled: 0,
    });
  }

  smoke(x: number, y: number) {
    if (this.ps.length > this.max) return;
    this.ps.push({
      k: Kind.Smoke, x, y, vx: rnd(-10, 10), vy: rnd(-40, -20), life: 0, max: rnd(1.5, 2.8),
      size: rnd(20, 40), rot: 0, vr: 0, settled: 0,
    });
  }

  /** Embers swirling in to form a new UI element. */
  materialize(x: number, y: number, w: number, h: number) {
    const n = Math.min(26, Math.floor((w * h) / 900) + 6);
    for (let i = 0; i < n; i++) {
      const px = x + Math.random() * w;
      const py = y + Math.random() * h;
      this.ps.push({
        k: Kind.Ember, x: px, y: py, vx: rnd(-40, 40), vy: rnd(-60, -10), life: 0, max: rnd(0.4, 0.9),
        size: rnd(1, 2.2), rot: 0, vr: 0, settled: 0,
      });
    }
  }

  /** isSolid(x, y): true where a person is (ash lands on shoulders). */
  step(dt: number, isSolid: (x: number, y: number) => boolean, H: number) {
    const out: P[] = [];
    for (const p of this.ps) {
      p.life += dt;
      if (p.life >= p.max) continue;
      switch (p.k) {
        case Kind.Flame:
          p.vy -= 40 * dt;
          p.vx *= 0.96;
          break;
        case Kind.Ember:
          p.vy += 10 * dt;
          p.vx += rnd(-80, 80) * dt;
          break;
        case Kind.Smoke:
          p.size += 14 * dt;
          break;
        case Kind.Ash:
          if (p.settled > 0) {
            p.settled += dt;
            p.vx = 0;
            p.vy = 0;
            break;
          }
          p.vy += 70 * dt;
          p.vx += Math.sin(p.life * 3 + p.rot) * 30 * dt;
          p.vx *= 0.99;
          p.rot += p.vr * dt;
          if (p.vy > 0 && isSolid(p.x, p.y + p.size)) {
            if (p.vy > 60) {
              p.vy *= -0.3; // bounce
              p.vx += rnd(-20, 20);
            } else {
              p.settled = 0.001; // rest on the shoulder, then fade
              p.max = p.life + rnd(1.5, 3);
            }
          }
          break;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > H + 20) continue;
      out.push(p);
    }
    this.ps = out;
  }

  draw(ctx: CanvasRenderingContext2D, mirror: boolean, W: number) {
    const X = (x: number) => (mirror ? x : W - x);
    ctx.save();
    // smoke + ash (normal blend), then flames + embers (additive)
    for (const p of this.ps) {
      const t = p.life / p.max;
      if (p.k === Kind.Smoke) {
        ctx.globalAlpha = (1 - t) * 0.6;
        ctx.drawImage(this.smokeSprite, X(p.x) - p.size, p.y - p.size, p.size * 2, p.size * 2);
      } else if (p.k === Kind.Ash) {
        ctx.globalAlpha = Math.min(1, (1 - t) * 2) * 0.9;
        ctx.fillStyle = t < 0.15 ? "#5a3a24" : "#3b3735";
        ctx.save();
        ctx.translate(X(p.x), p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = "lighter";
    for (const p of this.ps) {
      const t = p.life / p.max;
      if (p.k === Kind.Flame) {
        const s = p.size * (1 - t * 0.7);
        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.drawImage(this.flameSprite, X(p.x) - s, p.y - s, s * 2, s * 2);
      } else if (p.k === Kind.Ember) {
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = t < 0.5 ? "#fff1b0" : "#ff8a3a";
        ctx.beginPath();
        ctx.arc(X(p.x), p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  clear() {
    this.ps = [];
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

function sprite(size: number, stops: [number, string][]) {
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}
