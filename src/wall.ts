// The villain: a classic chatbot answer, a dense wall of text in a chat bubble.
import { roundRect } from "./renderer";

const FONT = `ui-sans-serif, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
export const WALL_W = 440;
const MAX_H = 430;

export class WallPaper {
  readonly canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  height = 0;
  frozen = false;

  paint(question: string, text: string, streaming: boolean, now: number) {
    const ctx = this.ctx;
    ctx.font = `400 13px ${FONT}`;
    const lines = wrap(ctx, text, WALL_W - 36);
    ctx.font = `600 13px ${FONT}`;
    const qLines = wrap(ctx, question, WALL_W - 90).slice(0, 3);
    const qh = qLines.length * 18 + 16;
    const top = qh + 12;
    const bodyH = 46 + Math.max(1, lines.length) * 18.5 + 18;
    const h = this.frozen ? this.height : Math.min(MAX_H, top + bodyH);
    if (!this.frozen) this.height = h;
    if (this.canvas.width !== WALL_W || this.canvas.height !== Math.ceil(h)) {
      this.canvas.width = WALL_W;
      this.canvas.height = Math.ceil(h);
    } else ctx.clearRect(0, 0, WALL_W, h);

    // user question pill (right aligned, like a chat app)
    ctx.font = `600 13px ${FONT}`;
    const qw = Math.min(WALL_W - 60, Math.max(...qLines.map((l) => ctx.measureText(l).width)) + 28);
    roundRect(ctx, WALL_W - qw, 0, qw, qh, 16);
    ctx.fillStyle = "#2f6feb";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "top";
    qLines.forEach((l, i) => ctx.fillText(l, WALL_W - qw + 14, 8 + i * 18));

    // assistant bubble
    const by = top;
    const bh = h - top;
    roundRect(ctx, 0, by, WALL_W, bh, 18);
    ctx.fillStyle = "#f6f6f7";
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.stroke();
    ctx.fillStyle = "#c9ccd3";
    ctx.beginPath();
    ctx.arc(28, by + 24, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3b3f46";
    ctx.font = `700 13px ${FONT}`;
    ctx.fillText("Assistant", 46, by + 17);
    ctx.fillStyle = "#8a8f98";
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(streaming ? "typing…" : `${text.split(/\s+/).filter(Boolean).length} words`, 118, by + 18);

    ctx.save();
    roundRect(ctx, 0, by + 42, WALL_W, bh - 50, 0);
    ctx.clip();
    ctx.fillStyle = "#24272c";
    ctx.font = `400 13px ${FONT}`;
    const visible = Math.floor((bh - 60) / 18.5);
    const start = Math.max(0, lines.length - visible);
    lines.slice(start).forEach((l, i) => ctx.fillText(l, 18, by + 46 + i * 18.5));
    if (streaming && Math.floor(now / 400) % 2 === 0) {
      const last = lines[lines.length - 1] ?? "";
      const lx = 18 + ctx.measureText(last).width + 2;
      const ly = by + 46 + (Math.min(lines.length, visible) - 1) * 18.5;
      ctx.fillRect(lx, Math.max(by + 46, ly), 7, 14);
    }
    ctx.restore();
    if (start > 0) {
      const g = ctx.createLinearGradient(0, by + 40, 0, by + 70);
      g.addColorStop(0, "#f6f6f7");
      g.addColorStop(1, "rgba(246,246,247,0)");
      ctx.fillStyle = g;
      ctx.fillRect(1, by + 40, WALL_W - 2, 30);
    }
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? line + " " + w : w;
    if (ctx.measureText(t).width > width && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
