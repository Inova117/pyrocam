// Firebending: no lighter needed. Point your index finger (other fingers curled) and a flame
// lights on its tip. Touch the wall with it to set it on fire. Flick the finger fast while it
// burns to throw a fireball. Lower the hand or open it and the flame goes out.
import type { Hand } from "./vision";
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
import type { Flame } from "./flame";

export interface Fireball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

interface Track {
  since: number; // when the pointing pose started (ms), 0 = not pointing
  lost: number; // when the pose was last lost (ms)
  lit: boolean;
  x: number;
  y: number;
  hist: { x: number; y: number; t: number }[];
  cooldown: number; // no relight / rethrow before this time
  last: { x: number; y: number } | null; // raw tip last frame
}

export type FirebendEvent =
  | { t: "ignite"; x: number; y: number }
  | { t: "out"; x: number; y: number }
  | { t: "throw"; ball: Fireball };

export class Firebender {
  enabled = true;
  private tracks = new Map<string, Track>();
  balls: Fireball[] = [];
  events: FirebendEvent[] = [];

  /** Returns the strongest fingertip flame (operator space), if any. */
  update(hands: Hand[], now: number, dt: number): Flame | null {
    this.events = [];
    const seen = new Set<string>();
    let best: Flame | null = null;
    if (this.enabled) {
      for (const h of hands) {
        seen.add(h.id);
        const tr = this.tracks.get(h.id) ?? { since: 0, lost: 0, lit: false, x: 0, y: 0, hist: [], cooldown: 0, last: null };
        this.tracks.set(h.id, tr);
        const tip = flameTip(h);
        // a tracking glitch teleports the tip further in one frame than any real flick
        const glitch = !!tr.last && dist(tr.last, tip) > h.size * 3;
        tr.last = tip;
        if (isPointing(h)) {
          if (!tr.since) tr.since = now;
          tr.lost = 0;
        } else if (!tr.lost) tr.lost = now;
        // light after a short, deliberate hold; go out after a short grace period
        if (!tr.lit && tr.since && now - tr.since > 220 && now > tr.cooldown) {
          tr.lit = true;
          tr.x = tip.x;
          tr.y = tip.y;
          tr.hist = [];
          this.events.push({ t: "ignite", x: tip.x, y: tip.y });
        }
        if (tr.lost && now - tr.lost > 260) {
          tr.since = 0;
          if (tr.lit) {
            tr.lit = false;
            this.events.push({ t: "out", x: tr.x, y: tr.y });
          }
        }
        if (!tr.lit) continue;
        if (glitch) {
          tr.x = tip.x;
          tr.y = tip.y;
          tr.hist = [];
        }
        tr.x += (tip.x - tr.x) * 0.7;
        tr.y += (tip.y - tr.y) * 0.7;
        tr.hist.push({ x: tr.x, y: tr.y, t: now });
        while (tr.hist.length && now - tr.hist[0].t > 120) tr.hist.shift();
        // a fast flick throws the flame
        if (tr.hist.length >= 3) {
          const a = tr.hist[0];
          const span = (now - a.t) / 1000;
          if (span > 0.04) {
            const vx = (tr.x - a.x) / span;
            const vy = (tr.y - a.y) / span;
            const speed = Math.hypot(vx, vy);
            if (speed > 1500 * (h.size / 110 || 1) && now > tr.cooldown) {
              const k = Math.min(1, 1400 / speed);
              const ball = { x: tr.x, y: tr.y, vx: vx * k * 1.2, vy: vy * k * 1.2, life: 1.4 };
              this.balls.push(ball);
              this.events.push({ t: "throw", ball });
              tr.lit = false;
              tr.since = 0;
              tr.cooldown = now + 450;
              continue;
            }
          }
        }
        const flame: Flame = { x: tr.x, y: tr.y, r: 18, strength: 1 };
        if (!best) best = flame;
      }
    }
    for (const [id, tr] of this.tracks) {
      if (seen.has(id)) continue;
      if (tr.lit) this.events.push({ t: "out", x: tr.x, y: tr.y });
      this.tracks.delete(id);
    }
    // fireballs fly with a little gravity and drag
    for (const b of this.balls) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vy += 380 * dt;
      b.vx *= 1 - 0.6 * dt;
      b.life -= dt;
    }
    this.balls = this.balls.filter((b) => b.life > 0);
    return best;
  }

  /** Is any hand currently holding a lit flame? */
  get lit() {
    for (const t of this.tracks.values()) if (t.lit) return true;
    return false;
  }

  clear() {
    this.balls = [];
    for (const t of this.tracks.values()) t.lit = false;
  }
}

/** Index finger out, middle and ring curled, not pinching. */
export function isPointing(h: Hand): boolean {
  const p = h.pts;
  const w = p[0];
  const ext = (tip: number, pip: number) => dist(p[tip], w) > dist(p[pip], w) * 1.12;
  const curled = (tip: number, pip: number) => dist(p[tip], w) < dist(p[pip], w) * 1.02;
  const indexLong = dist(p[8], p[5]) > h.size * 0.55;
  return ext(8, 6) && indexLong && curled(12, 10) && curled(16, 14) && h.pinchRatio > 0.38;
}

/** The flame sits just past the fingertip, along the finger. */
function flameTip(h: Hand) {
  const a = h.pts[7];
  const b = h.pts[8];
  const d = dist(a, b) || 1;
  const k = (h.size * 0.12) / d;
  return { x: b.x + (b.x - a.x) * k, y: b.y + (b.y - a.y) * k };
}
