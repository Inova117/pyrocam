// Canvas 2D renderer for PyroCam's OpenUI library. No DOM: the panel is painted into an offscreen
// canvas every frame and composited into the webcam feed (mirrored for the operator, true-facing
// for the call). Elements materialize as they stream in, keyed by componentId.
import type { ElementNode } from "@openuidev/lang-core";
import { isElementNode } from "@openuidev/lang-core";

export type HitKind = "button" | "slider" | "toggle" | "choice";
export interface Hit {
  kind: HitKind;
  x: number;
  y: number;
  w: number;
  h: number;
  node: ElementNode;
  option?: string;
  /** slider track, for drag math */
  track?: { x: number; w: number };
}
export interface FieldReader {
  /** current value of a bound control (slider/toggle/choice) */
  value(node: ElementNode): unknown;
}
export interface Birth {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Box {
  node: ElementNode;
  x: number;
  y: number;
  w: number;
  h: number;
  kids?: Box[];
  lines?: string[];
  extra?: any;
}

const FONT = `"Inter", ui-sans-serif, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const C = {
  text: "#f6f7fb",
  muted: "rgba(226,231,242,0.66)",
  faint: "rgba(226,231,242,0.38)",
  line: "rgba(255,255,255,0.12)",
  glass: "rgba(14,16,24,0.66)",
  glass2: "rgba(255,255,255,0.06)",
  ember: "#ff7a2f",
  ice: "#5ad1ff",
  lime: "#a6f05a",
  violet: "#b18cff",
  good: "#59e39a",
  bad: "#ff5c6c",
  warn: "#ffc24b",
};
const ACCENT: Record<string, string> = { ember: C.ember, ice: C.ice, lime: C.lime, violet: C.violet };
const TONE: Record<string, string> = { info: C.ice, warn: C.warn, good: C.good, bad: C.bad };
const SERIES = [C.ember, C.ice, C.lime, C.violet, C.warn, "#ff8fd1", "#7cf2e4"];

export const PANEL_W = 440;
const PAD = 16;
const GAP = 10;

const str = (v: unknown, d = "") => (v === undefined || v === null ? d : String(v));
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const elems = (v: unknown): ElementNode[] =>
  arr(v).flatMap((c) =>
    isElementNode(c)
      ? [c]
      : typeof c === "string" || typeof c === "number"
        ? [{ type: "element", typeName: "TextContent", props: { text: String(c) }, partial: false } as ElementNode]
        : [],
  );
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

export function fmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
  if (a >= 1e4) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1) + "k";
  if (a >= 100) return Math.round(v).toLocaleString("en-US");
  return (Math.round(v * 10) / 10).toString();
}

export class PanelRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private born = new Map<string, number>();
  private anim = new Map<string, number>();
  private wrapCache = new Map<string, string[]>();
  hits: Hit[] = [];
  births: Birth[] = [];
  width = PANEL_W;
  height = 0;
  private now = 0;
  private hover: { x: number; y: number }[] = [];
  private pressed: Hit | null = null;
  private fields: FieldReader = { value: () => undefined };
  /** 0..1: a flame is near. The panel is fireproof: it glows, it does not burn. */
  heat = 0;
  /** 0..1 dissolve-out progress for a panel being replaced */
  dissolve = 0;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d")!;
  }

  reset() {
    this.born.clear();
    this.anim.clear();
    this.hits = [];
    this.height = 0;
  }

  /** Paint the tree. Returns false when there is nothing to show. */
  render(
    root: ElementNode | null,
    now: number,
    opts: { hover: { x: number; y: number }[]; pressed: Hit | null; fields: FieldReader; streaming: boolean },
  ): boolean {
    this.now = now;
    this.hover = opts.hover;
    this.pressed = opts.pressed;
    this.fields = opts.fields;
    this.hits = [];
    this.births = [];
    if (!root) return false;
    const ctx = this.ctx;
    const box = this.layoutStack(root, PAD, PAD + 10, PANEL_W - PAD * 2);
    const h = Math.max(70, box.h + PAD * 2 + 10);
    // grow smoothly as content streams in
    const prevH = this.height || h;
    this.height = prevH + (h - prevH) * 0.25;
    if (Math.abs(this.height - h) < 0.5) this.height = h;
    const W = PANEL_W + 40;
    const H = Math.ceil(this.height) + 40;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    } else ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(20, 20); // room for glow
    this.drawChrome(this.height, opts.streaming);
    ctx.save();
    roundRect(ctx, 0, 0, PANEL_W, this.height, 20);
    ctx.clip();
    this.drawBox(box);
    ctx.restore();
    ctx.restore();
    return true;
  }

  // ---------- layout ----------
  private layoutStack(node: ElementNode, x: number, y: number, w: number): Box {
    const kids: Box[] = [];
    let cy = y;
    for (const c of elems(node.props.children)) {
      const b = this.layout(c, x, cy, w);
      kids.push(b);
      cy += b.h + GAP;
    }
    return { node, x, y, w, h: Math.max(0, cy - y - GAP), kids };
  }

  private layout(node: ElementNode, x: number, y: number, w: number): Box {
    const p = node.props;
    const ctx = this.ctx;
    switch (node.typeName) {
      case "Stack":
        return this.layoutStack(node, x, y, w);
      case "Card": {
        const inner = this.layoutStack(
          { ...node, props: { children: p.children } } as ElementNode,
          x + 14,
          y + 40,
          w - 28,
        );
        return { node, x, y, w, h: inner.h + 54, kids: inner.kids };
      }
      case "Row": {
        const items = elems(p.children);
        const n = Math.max(1, items.length);
        const cw = (w - GAP * (n - 1)) / n;
        const kids = items.map((c, i) => this.layout(c, x + i * (cw + GAP), y, cw));
        const h = Math.max(0, ...kids.map((k) => k.h));
        kids.forEach((k) => (k.h = h));
        return { node, x, y, w, h, kids };
      }
      case "TextContent": {
        const size = str(p.size, "default");
        const f = textFont(size);
        const lines = this.wrap(str(p.text), f.font, w);
        return { node, x, y, w, h: lines.length * f.lh, lines, extra: f };
      }
      case "Stat":
        return { node, x, y, w, h: p.delta ? 80 : 64 };
      case "BarChart":
        return { node, x, y, w, h: (p.title ? 22 : 0) + 132 };
      case "LineChart":
        return { node, x, y, w, h: (p.title ? 22 : 0) + 112 };
      case "Gauge":
        return { node, x, y, w, h: 104 };
      case "Slider":
        return { node, x, y, w, h: 52 };
      case "Toggle":
        return { node, x, y, w, h: 38 };
      case "Choice": {
        ctx.font = `600 13px ${FONT}`;
        const opts = arr<string>(p.options).map(String);
        const rows: { label: string; x: number; w: number; row: number }[] = [];
        let cx = 0;
        let row = 0;
        for (const o of opts) {
          const cw = Math.min(w, ctx.measureText(o).width + 28);
          if (cx + cw > w && cx > 0) {
            cx = 0;
            row++;
          }
          rows.push({ label: o, x: cx, w: cw, row });
          cx += cw + 8;
        }
        // stretch chips on a single row to fill
        if (row === 0 && rows.length) {
          const used = rows.reduce((s, r) => s + r.w, 0) + 8 * (rows.length - 1);
          const extra = (w - used) / rows.length;
          let ax = 0;
          for (const r of rows) {
            r.w += extra;
            r.x = ax;
            ax += r.w + 8;
          }
        }
        return { node, x, y, w, h: (row + 1) * 36 - 4, extra: rows };
      }
      case "Button":
        return { node, x, y, w, h: 42 };
      case "Buttons": {
        const btns = elems(p.buttons);
        ctx.font = `600 14px ${FONT}`;
        const need = btns.reduce((s, b) => s + ctx.measureText(str(b.props.label)).width + 36, 0) + GAP * (btns.length - 1);
        if (need <= w) {
          const kids: Box[] = [];
          const widths = btns.map((b) => ctx.measureText(str(b.props.label)).width + 36);
          const extra = (w - need) / Math.max(1, btns.length);
          let cx = x;
          btns.forEach((b, i) => {
            const bw = widths[i] + extra;
            kids.push({ node: b, x: cx, y, w: bw, h: 42 });
            cx += bw + GAP;
          });
          return { node, x, y, w, h: 42, kids };
        }
        const kids = btns.map((b, i) => ({ node: b, x, y: y + i * (42 + 8), w, h: 42 }) as Box);
        return { node, x, y, w, h: btns.length * 50 - 8, kids };
      }
      case "Callout": {
        const lines = this.wrap(str(p.text), `600 15px ${FONT}`, w - 34);
        return { node, x, y, w, h: lines.length * 20 + 22, lines };
      }
      case "List": {
        const items = arr(p.items).map((s) => this.wrap(str(s), `400 14px ${FONT}`, w - 20));
        const h = items.reduce((s, l) => s + l.length * 19 + 5, 0) - 5;
        return { node, x, y, w, h: Math.max(0, h), extra: items };
      }
      case "Table": {
        const rows = arr<unknown[]>(p.rows).slice(0, 6);
        return { node, x, y, w, h: 28 + rows.length * 26 };
      }
      default:
        return { node, x, y, w, h: 0 };
    }
  }

  // ---------- drawing ----------
  private appear(node: ElementNode, b: Box): number {
    const id = node.componentId ?? node.statementId ?? `${node.typeName}@${b.x | 0},${b.y | 0}`;
    let t0 = this.born.get(id);
    if (t0 === undefined) {
      t0 = this.now;
      this.born.set(id, t0);
      if (b.h > 0) this.births.push({ x: b.x + 20, y: b.y + 20, w: b.w, h: b.h });
    }
    return easeOut((this.now - t0) / 420);
  }

  private tween(key: string, target: number, rate = 0.16): number {
    const cur = this.anim.get(key);
    const next = cur === undefined ? target * 0.02 : cur + (target - cur) * rate;
    this.anim.set(key, Math.abs(next - target) < Math.abs(target) * 0.0005 + 1e-6 ? target : next);
    return next;
  }

  private isHover(x: number, y: number, w: number, h: number) {
    return this.hover.some((p) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h);
  }

  private drawChrome(h: number, streaming: boolean) {
    const ctx = this.ctx;
    const W = PANEL_W;
    // outer glow: ember when hot, ice otherwise
    ctx.save();
    const hot = this.heat;
    ctx.shadowColor = hot > 0.05 ? `rgba(255,${140 - hot * 60},40,${0.35 + hot * 0.5})` : "rgba(90,209,255,0.18)";
    ctx.shadowBlur = 24 + hot * 30;
    roundRect(ctx, 0, 0, W, h, 20);
    ctx.fillStyle = C.glass;
    ctx.fill();
    ctx.restore();
    // glass sheen
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(255,255,255,0.10)");
    g.addColorStop(0.25, "rgba(255,255,255,0.02)");
    g.addColorStop(1, "rgba(255,255,255,0.00)");
    roundRect(ctx, 0, 0, W, h, 20);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = hot > 0.05 ? `rgba(255,150,70,${0.4 + hot * 0.6})` : "rgba(255,255,255,0.18)";
    ctx.stroke();
    // grab handle
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    roundRect(ctx, W / 2 - 22, 8, 44, 4, 2);
    ctx.fill();
    // streaming shimmer along the top edge
    if (streaming) {
      const t = (this.now / 900) % 1;
      const sx = -120 + t * (W + 240);
      const sg = ctx.createLinearGradient(sx - 80, 0, sx + 80, 0);
      sg.addColorStop(0, "rgba(255,122,47,0)");
      sg.addColorStop(0.5, "rgba(255,170,90,0.9)");
      sg.addColorStop(1, "rgba(255,122,47,0)");
      ctx.fillStyle = sg;
      ctx.fillRect(14, 0, W - 28, 2);
    }
  }

  private drawBox(b: Box) {
    const ctx = this.ctx;
    const a = this.appear(b.node, b);
    if (a <= 0.001) return;
    ctx.save();
    ctx.globalAlpha *= a;
    if (a < 1) ctx.translate(0, (1 - a) * 12);
    this.drawNode(b);
    // ember rim while materializing
    if (a < 1 && b.h > 0) {
      ctx.globalAlpha = (1 - a) * 0.9;
      ctx.strokeStyle = C.ember;
      ctx.lineWidth = 1.5;
      ctx.shadowColor = C.ember;
      ctx.shadowBlur = 14;
      roundRect(ctx, b.x - 2, b.y - 2, b.w + 4, b.h + 4, 10);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawNode(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const { x, y, w, h } = b;
    switch (b.node.typeName) {
      case "Stack":
        b.kids?.forEach((k) => this.drawBox(k));
        return;
      case "Card": {
        const acc = ACCENT[str(p.accent)] ?? C.ice;
        roundRect(ctx, x, y, w, h, 14);
        ctx.fillStyle = C.glass2;
        ctx.fill();
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = acc;
        roundRect(ctx, x + 14, y + 16, 4, 14, 2);
        ctx.fill();
        ctx.fillStyle = C.text;
        ctx.font = `700 15px ${FONT}`;
        ctx.textBaseline = "middle";
        ctx.fillText(ellipsize(ctx, str(p.title), w - 40), x + 26, y + 23);
        b.kids?.forEach((k) => this.drawBox(k));
        return;
      }
      case "Row":
        b.kids?.forEach((k) => this.drawBox(k));
        return;
      case "TextContent": {
        const f = b.extra as { font: string; lh: number; color: string };
        ctx.font = f.font;
        ctx.fillStyle = f.color;
        ctx.textBaseline = "top";
        b.lines?.forEach((l, i) => ctx.fillText(l, x, y + i * f.lh + 1));
        return;
      }
      case "Stat": {
        roundRect(ctx, x, y, w, h, 12);
        ctx.fillStyle = C.glass2;
        ctx.fill();
        ctx.textBaseline = "top";
        ctx.fillStyle = C.muted;
        ctx.font = `600 11px ${FONT}`;
        ctx.fillText(ellipsize(ctx, str(p.label).toUpperCase(), w - 24), x + 12, y + 11);
        const raw = str(p.value, "–");
        const shown = this.animatedNumberText(b.node, raw);
        let size = 30;
        ctx.font = `800 ${size}px ${FONT}`;
        while (ctx.measureText(shown).width > w - 24 && size > 16) {
          size -= 2;
          ctx.font = `800 ${size}px ${FONT}`;
        }
        ctx.fillStyle = C.text;
        ctx.fillText(shown, x + 12, y + 28 + (30 - size) / 2);
        if (p.delta) {
          const trend = str(p.trend, "flat");
          const col = trend === "up" ? C.warn : trend === "down" ? C.good : C.muted;
          ctx.font = `600 12px ${FONT}`;
          ctx.fillStyle = col;
          const arrow = trend === "up" ? "▲ " : trend === "down" ? "▼ " : "";
          ctx.fillText(ellipsize(ctx, arrow + str(p.delta), w - 24), x + 12, y + 61);
        }
        return;
      }
      case "BarChart":
        return this.drawBars(b);
      case "LineChart":
        return this.drawLine(b);
      case "Gauge":
        return this.drawGauge(b);
      case "Slider":
        return this.drawSlider(b);
      case "Toggle":
        return this.drawToggle(b);
      case "Choice":
        return this.drawChoice(b);
      case "Button":
        return this.drawButton(b);
      case "Buttons":
        b.kids?.forEach((k) => this.drawBox(k));
        return;
      case "Callout": {
        const col = TONE[str(p.tone, "info")] ?? C.ice;
        roundRect(ctx, x, y, w, h, 12);
        ctx.fillStyle = hexA(col, 0.14);
        ctx.fill();
        ctx.strokeStyle = hexA(col, 0.45);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = col;
        roundRect(ctx, x + 10, y + 11, 4, h - 22, 2);
        ctx.fill();
        ctx.fillStyle = C.text;
        ctx.font = `600 15px ${FONT}`;
        ctx.textBaseline = "top";
        b.lines?.forEach((l, i) => ctx.fillText(l, x + 24, y + 11 + i * 20));
        return;
      }
      case "List": {
        const items = b.extra as string[][];
        ctx.font = `400 14px ${FONT}`;
        ctx.textBaseline = "top";
        let cy = y;
        items.forEach((lines, i) => {
          ctx.fillStyle = SERIES[i % SERIES.length];
          ctx.beginPath();
          ctx.arc(x + 5, cy + 9, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = C.text;
          lines.forEach((l, j) => ctx.fillText(l, x + 18, cy + j * 19));
          cy += lines.length * 19 + 5;
        });
        return;
      }
      case "Table":
        return this.drawTable(b);
    }
  }

  private animatedNumberText(node: ElementNode, raw: string): string {
    const m = raw.match(/^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/);
    if (!m) return raw;
    const target = parseFloat(m[2].replace(/,/g, ""));
    if (!Number.isFinite(target)) return raw;
    const v = this.tween(`${node.componentId}:stat`, target, 0.2);
    const decimals = (m[2].split(".")[1] || "").length;
    const body =
      decimals > 0
        ? v.toFixed(decimals)
        : Math.abs(target) >= 1000
          ? Math.round(v).toLocaleString("en-US")
          : String(Math.round(v));
    return m[1] + body + m[3];
  }

  private drawBars(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    let { x, y, w, h } = b;
    if (p.title) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 12px ${FONT}`;
      ctx.textBaseline = "top";
      ctx.fillText(str(p.title).toUpperCase(), x, y + 2);
      y += 22;
      h -= 22;
    }
    const labels = arr(p.labels).map(String);
    const values = arr(p.values).map((v) => num(v));
    const n = Math.max(labels.length, values.length, 1);
    const max = Math.max(1e-9, ...values.map(Math.abs));
    const chartH = h - 34;
    const bw = Math.min(56, (w - (n - 1) * 10) / n);
    const total = n * bw + (n - 1) * 10;
    const ox = x + (w - total) / 2;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 14 + chartH + 0.5);
    ctx.lineTo(x + w, y + 14 + chartH + 0.5);
    ctx.stroke();
    for (let i = 0; i < n; i++) {
      const v = this.tween(`${b.node.componentId}:bar${i}`, values[i] ?? 0);
      const bh = Math.max(2, (Math.abs(v) / max) * (chartH - 4));
      const bx = ox + i * (bw + 10);
      const by = y + 14 + chartH - bh;
      const col = SERIES[i % SERIES.length];
      const g = ctx.createLinearGradient(0, by, 0, by + bh);
      g.addColorStop(0, col);
      g.addColorStop(1, hexA(col, 0.35));
      roundRect(ctx, bx, by, bw, bh, 6);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.fillStyle = C.text;
      ctx.font = `700 11px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(str(p.unit) === "$" ? "$" + fmt(v) : fmt(v) + (p.unit && p.unit !== "$" ? str(p.unit) : ""), bx + bw / 2, by - 2);
      ctx.fillStyle = C.muted;
      ctx.font = `500 11px ${FONT}`;
      ctx.textBaseline = "top";
      ctx.fillText(ellipsize(ctx, labels[i] ?? "", bw + 8), bx + bw / 2, y + 14 + chartH + 6);
      ctx.textAlign = "left";
    }
  }

  private drawLine(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    let { x, y, w, h } = b;
    if (p.title) {
      ctx.fillStyle = C.muted;
      ctx.font = `600 12px ${FONT}`;
      ctx.textBaseline = "top";
      ctx.fillText(str(p.title).toUpperCase(), x, y + 2);
      y += 22;
      h -= 22;
    }
    const labels = arr(p.labels).map(String);
    const values = arr(p.values).map((v, i) => this.tween(`${b.node.componentId}:pt${i}`, num(v)));
    if (values.length < 2) return;
    const max = Math.max(...values);
    const min = Math.min(0, ...values);
    const top = y + 14;
    const ch = h - 36;
    const px = (i: number) => x + 6 + (i / (values.length - 1)) * (w - 12);
    const py = (v: number) => top + ch - ((v - min) / Math.max(1e-9, max - min)) * ch;
    const g = ctx.createLinearGradient(0, top, 0, top + ch);
    g.addColorStop(0, hexA(C.ember, 0.4));
    g.addColorStop(1, hexA(C.ember, 0));
    ctx.beginPath();
    values.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
    ctx.lineTo(px(values.length - 1), top + ch);
    ctx.lineTo(px(0), top + ch);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    values.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
    ctx.strokeStyle = C.ember;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.stroke();
    const last = values.length - 1;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(px(last), py(values[last]), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `700 12px ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText((p.unit === "$" ? "$" : "") + fmt(values[last]) + (p.unit && p.unit !== "$" ? str(p.unit) : ""), px(last), py(values[last]) - 7);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = C.muted;
    ctx.font = `500 11px ${FONT}`;
    labels.forEach((l, i) => {
      if (values.length > 7 && i % 2) return;
      ctx.fillText(l, Math.min(x + w - 12, Math.max(x + 12, px(i))), top + ch + 8);
    });
    ctx.textAlign = "left";
  }

  private drawGauge(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const { x, y, w, h } = b;
    const max = Math.max(1e-9, num(p.max, 100));
    const v = this.tween(`${b.node.componentId}:g`, num(p.value));
    const frac = Math.min(1, Math.max(0, v / max));
    roundRect(ctx, x, y, w, h, 12);
    ctx.fillStyle = C.glass2;
    ctx.fill();
    const r = Math.min(46, w / 2 - 14);
    const cx = x + w / 2;
    const cy = y + 18 + r;
    const a0 = Math.PI * 0.8;
    const a1 = Math.PI * 2.2;
    ctx.lineCap = "round";
    ctx.lineWidth = 9;
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();
    const col = frac > 0.9 ? C.bad : frac > 0.7 ? C.warn : C.good;
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * frac);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineCap = "butt";
    ctx.fillStyle = C.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 20px ${FONT}`;
    const unit = str(p.unit);
    ctx.fillText(unit === "$" ? "$" + fmt(v) : fmt(v) + (unit === "%" ? "%" : ""), cx, cy - 2);
    ctx.fillStyle = C.muted;
    ctx.font = `600 11px ${FONT}`;
    ctx.fillText(ellipsize(ctx, str(p.label).toUpperCase(), w - 16), cx, y + h - 12);
    ctx.textAlign = "left";
  }

  private drawSlider(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const { x, y, w } = b;
    const min = num(p.min, 0);
    const max = num(p.max, 100);
    const raw = num(this.fields.value(b.node), min);
    const v = this.tween(`${b.node.componentId}:s`, raw, 0.35);
    const frac = Math.min(1, Math.max(0, (v - min) / Math.max(1e-9, max - min)));
    ctx.textBaseline = "top";
    ctx.fillStyle = C.muted;
    ctx.font = `600 13px ${FONT}`;
    ctx.fillText(ellipsize(ctx, str(p.label), w - 90), x, y);
    ctx.fillStyle = C.text;
    ctx.font = `800 14px ${FONT}`;
    ctx.textAlign = "right";
    ctx.fillText(fmt(raw), x + w, y - 1);
    ctx.textAlign = "left";
    const ty = y + 32;
    const track = { x: x + 10, w: w - 20 };
    const hovered = this.isHover(x, y + 14, w, 38);
    const active = this.pressed?.node === b.node;
    roundRect(ctx, track.x, ty - 3, track.w, 6, 3);
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fill();
    const g = ctx.createLinearGradient(track.x, 0, track.x + track.w, 0);
    g.addColorStop(0, C.ember);
    g.addColorStop(1, "#ffd27a");
    roundRect(ctx, track.x, ty - 3, Math.max(6, track.w * frac), 6, 3);
    ctx.fillStyle = g;
    ctx.fill();
    const kx = track.x + track.w * frac;
    ctx.beginPath();
    ctx.arc(kx, ty, active ? 13 : hovered ? 12 : 10, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.shadowColor = C.ember;
    ctx.shadowBlur = active ? 22 : hovered ? 14 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;
    this.hits.push({ kind: "slider", x, y: y + 12, w, h: 40, node: b.node, track });
  }

  private drawToggle(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const { x, y, w, h } = b;
    const on = this.fields.value(b.node) === true;
    const t = this.tween(`${b.node.componentId}:t`, on ? 1 : 0, 0.3);
    const hovered = this.isHover(x, y, w, h);
    roundRect(ctx, x, y, w, h, 12);
    ctx.fillStyle = hovered ? "rgba(255,255,255,0.10)" : C.glass2;
    ctx.fill();
    ctx.fillStyle = C.text;
    ctx.font = `600 14px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillText(ellipsize(ctx, str(p.label), w - 80), x + 12, y + h / 2);
    const sw = 46;
    const sx = x + w - sw - 10;
    const sy = y + h / 2 - 12;
    roundRect(ctx, sx, sy, sw, 24, 12);
    ctx.fillStyle = mix("rgba(255,255,255,0.18)", C.lime, t);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx + 12 + t * (sw - 24), sy + 12, 9, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    this.hits.push({ kind: "toggle", x, y, w, h, node: b.node });
  }

  private drawChoice(b: Box) {
    const ctx = this.ctx;
    const rows = b.extra as { label: string; x: number; w: number; row: number }[];
    const cur = str(this.fields.value(b.node));
    ctx.font = `600 13px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    for (const r of rows) {
      const cx = b.x + r.x;
      const cy = b.y + r.row * 36;
      const sel = r.label === cur;
      const hovered = this.isHover(cx, cy, r.w, 32);
      roundRect(ctx, cx, cy, r.w, 32, 16);
      ctx.fillStyle = sel ? hexA(C.ember, 0.9) : hovered ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.07)";
      ctx.fill();
      ctx.strokeStyle = sel ? "rgba(255,210,150,0.9)" : C.line;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = sel ? "#1b0d03" : C.text;
      ctx.fillText(ellipsize(ctx, r.label, r.w - 14), cx + r.w / 2, cy + 16.5);
      this.hits.push({ kind: "choice", x: cx, y: cy, w: r.w, h: 32, node: b.node, option: r.label });
    }
    ctx.textAlign = "left";
  }

  private drawButton(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const { x, y, w, h } = b;
    const variant = str(p.variant, "secondary");
    const hovered = this.isHover(x, y, w, h);
    const pressed = this.pressed?.node === b.node;
    ctx.save();
    if (pressed) {
      ctx.translate(x + w / 2, y + h / 2);
      ctx.scale(0.96, 0.96);
      ctx.translate(-(x + w / 2), -(y + h / 2));
    }
    roundRect(ctx, x, y, w, h, 12);
    if (variant === "primary") {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "#ff8a3d");
      g.addColorStop(1, "#ff5a2a");
      ctx.fillStyle = g;
      ctx.shadowColor = C.ember;
      ctx.shadowBlur = hovered ? 22 : 10;
    } else if (variant === "danger") {
      ctx.fillStyle = hexA(C.bad, hovered ? 0.9 : 0.7);
    } else {
      ctx.fillStyle = hovered ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.09)";
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    if (variant === "secondary") {
      ctx.strokeStyle = hovered ? "rgba(255,255,255,0.45)" : C.line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = variant === "primary" ? "#1b0d03" : C.text;
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ellipsize(ctx, str(p.label), w - 16), x + w / 2, y + h / 2 + 0.5);
    ctx.textAlign = "left";
    ctx.restore();
    this.hits.push({ kind: "button", x, y, w, h, node: b.node });
  }

  private drawTable(b: Box) {
    const ctx = this.ctx;
    const p = b.node.props;
    const cols = arr(p.columns).map(String);
    const rows = arr<unknown[]>(p.rows).slice(0, 6);
    const n = Math.max(1, cols.length);
    const cw = b.w / n;
    roundRect(ctx, b.x, b.y, b.w, b.h, 10);
    ctx.fillStyle = C.glass2;
    ctx.fill();
    ctx.textBaseline = "middle";
    ctx.font = `700 11px ${FONT}`;
    ctx.fillStyle = C.muted;
    cols.forEach((c, i) => ctx.fillText(ellipsize(ctx, c.toUpperCase(), cw - 14), b.x + 10 + i * cw, b.y + 14));
    ctx.font = `500 13px ${FONT}`;
    rows.forEach((r, j) => {
      const ry = b.y + 28 + j * 26;
      ctx.strokeStyle = C.line;
      ctx.beginPath();
      ctx.moveTo(b.x + 8, ry + 0.5);
      ctx.lineTo(b.x + b.w - 8, ry + 0.5);
      ctx.stroke();
      ctx.fillStyle = C.text;
      arr(r).forEach((cell, i) =>
        ctx.fillText(ellipsize(ctx, typeof cell === "number" ? fmt(cell) : str(cell), cw - 14), b.x + 10 + i * cw, ry + 13),
      );
    });
  }

  private wrap(text: string, font: string, width: number): string[] {
    const key = `${font}|${width | 0}|${text}`;
    const hit = this.wrapCache.get(key);
    if (hit) return hit;
    const ctx = this.ctx;
    ctx.font = font;
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width > width && line) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    if (line) lines.push(line);
    if (!lines.length) lines.push("");
    if (this.wrapCache.size > 800) this.wrapCache.clear();
    this.wrapCache.set(key, lines);
    return lines;
  }
}

function textFont(size: string) {
  switch (size) {
    case "small":
      return { font: `400 12px ${FONT}`, lh: 16, color: C.muted };
    case "large":
      return { font: `600 19px ${FONT}`, lh: 25, color: C.text };
    case "large-heavy":
      return { font: `800 23px ${FONT}`, lh: 29, color: C.text };
    default:
      return { font: `400 15px ${FONT}`, lh: 20, color: C.text };
  }
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function ellipsize(ctx: CanvasRenderingContext2D, s: string, w: number): string {
  if (ctx.measureText(s).width <= w) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(s.slice(0, mid) + "…").width <= w) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + "…";
}

function hexA(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function mix(_a: string, b: string, t: number): string {
  // background to accent: fade the accent in over a neutral track
  return t < 0.02 ? "rgba(255,255,255,0.18)" : hexA(b, 0.25 + t * 0.7);
}
