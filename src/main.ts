import "./style.css";
import type { ElementNode } from "@openuidev/lang-core";
import { resolveStateField } from "@openuidev/lang-core";
import { createRendererRuntime, type RendererRuntime, type RendererView } from "@openuidev/lang-core/runtime";
import { library } from "./library";
import { PanelRenderer, PANEL_W, type Hit } from "./renderer";
import { BurnSheet, Particles } from "./fire";
import { Vision, dist } from "./vision";
import { FlameDetector } from "./flame";
import { Firebender } from "./firebend";
import { WallPaper, WALL_W } from "./wall";
import { streamChat, cleanUi, type ChatStream, type Msg } from "./llm";
import { Sink } from "./sink";
import { PRESETS } from "./replay";

const W = 1280;
const H = 720;

// ---------- DOM ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $<HTMLCanvasElement>("stage");
stage.width = W;
stage.height = H;
const octx = stage.getContext("2d")!;
const callCanvas = document.createElement("canvas");
callCanvas.width = W;
callCanvas.height = H;
const cctx = callCanvas.getContext("2d")!;
const pip = $<HTMLCanvasElement>("pip");
const pctx = pip.getContext("2d")!;
const video = document.createElement("video");
video.muted = true;
video.playsInline = true;

// ---------- systems ----------
const vision = new Vision(W, H);
const flames = new FlameDetector(W, H);
flames.enabled = false; // real lighters are opt-in; firebending is the default
const bender = new Firebender();
let mouseTorch = false; // T: the mouse carries a flame (testing without a camera)
const particles = new Particles();
const panel = new PanelRenderer();
const wallPaper = new WallPaper();
const sink = new Sink();
const opts = { depth: false, handsInCall: true, flameDebug: false, mirrorCall: true };
let camOk = false;

// ---------- conversation state ----------
let history: Msg[] = [];
let question = "";
let wallStream: ChatStream | null = null;
let uiStream: ChatStream | null = null;

const wall = {
  alive: false,
  x: 70,
  y: 70,
  sheet: null as BurnSheet | null,
};
const ui = {
  visible: false,
  gated: false, // waiting for the wall to burn before revealing
  shown: 0,
  x: 70,
  y: 70,
  runtime: null as RendererRuntime | null,
  view: null as RendererView | null,
  tree: null as ElementNode | null,
  mounted: false,
  streaming: false,
};
let oldPanel: { sheet: BurnSheet; paper: HTMLCanvasElement; x: number; y: number } | null = null;

function newRuntime() {
  ui.runtime?.unmount();
  ui.mounted = false;
  ui.runtime = createRendererRuntime({
    library,
    callbacks: () => ({
      onAction: (e) => {
        if (e.type === "continue_conversation") followUp(e.humanFriendlyMessage, e.formState);
        else if (e.type === "open_url" && typeof e.params.url === "string") window.open(e.params.url, "_blank");
      },
      onError: (errs) => {
        if (errs.length && !ui.streaming) console.warn("[openui]", errs);
      },
    }),
  });
  panel.reset();
}

function ask(q: string) {
  q = q.trim();
  if (!q) return;
  wallStream?.abort();
  uiStream?.abort();
  question = q;
  history = [{ role: "user", content: q }];
  // the villain: an old-school chatbot wall of text
  wall.alive = true;
  wall.sheet = null;
  wall.x = ui.x;
  wall.y = ui.y;
  wallPaper.frozen = false;
  wallStream = streamChat("wall", [{ role: "user", content: q }]);
  // the hero streams in parallel, held back until the wall burns
  if (ui.visible && ui.tree) retirePanel();
  newRuntime();
  ui.visible = false;
  ui.gated = true;
  ui.shown = 0;
  uiStream = startUi();
  toast(`Asked: ${q}`);
}

function startUi() {
  const s = streamChat("ui", history);
  s.finished.then((text) => {
    if (s !== uiStream) return;
    if (s.error) toast(`Model error: ${s.error}`, true);
    if (text) history.push({ role: "assistant", content: text });
  });
  return s;
}

function followUp(message: string, formState?: Record<string, unknown>) {
  const state = formState && Object.keys(formState).length ? `\n\n[panel state: ${JSON.stringify(formState)}]` : "";
  history.push({ role: "user", content: message + state });
  uiStream?.abort();
  retirePanel();
  newRuntime();
  ui.visible = true;
  ui.gated = false;
  ui.shown = 0;
  uiStream = startUi();
  toast(`→ ${message}`);
}

/** The panel being replaced burns away where it stood while the next one rises. */
function retirePanel() {
  if (!panel.canvas.width || !ui.visible) return;
  const paper = document.createElement("canvas");
  paper.width = panel.canvas.width;
  paper.height = panel.canvas.height;
  paper.getContext("2d")!.drawImage(panel.canvas, 0, 0);
  const sheet = new BurnSheet(paper.width, paper.height);
  sheet.seedFromPaper(paper);
  for (let i = 0; i < 7; i++) sheet.ignite(Math.random() * paper.width, paper.height * (0.4 + Math.random() * 0.6), 26);
  oldPanel = { sheet, paper, x: ui.x - 20, y: ui.y - 20 };
}

function burnWall(at?: { x: number; y: number }, radius = 16) {
  if (!wall.alive) return;
  if (!wall.sheet) {
    wallPaper.frozen = true;
    wall.sheet = new BurnSheet(WALL_W, wallPaper.height);
    wall.sheet.seedFromPaper(wallPaper.canvas);
  }
  const s = wall.sheet;
  if (at) s.ignite(at.x - wall.x, at.y - wall.y, radius);
  else {
    s.ignite(WALL_W * 0.5, wallPaper.height - 8, 22);
    s.ignite(WALL_W * 0.2, wallPaper.height - 8, 14);
    s.ignite(WALL_W * 0.8, wallPaper.height - 8, 14);
  }
}

function clearAll() {
  wallStream?.abort();
  uiStream?.abort();
  wall.alive = false;
  wall.sheet = null;
  if (ui.visible) retirePanel();
  ui.visible = false;
  ui.runtime?.unmount();
  ui.runtime = null;
  ui.tree = null;
  bender.clear();
}

// ---------- fields: bound controls read/write the OpenUI store ----------
function field(node: ElementNode) {
  const view = ui.view!;
  return resolveStateField(
    String(node.props.name ?? ""),
    node.props.value,
    view.store,
    view.evaluationContext,
    (n) => view.getFieldValue(undefined, n),
    (n, v) => view.setFieldValue(undefined, node.typeName, n, v, true),
  );
}
const fieldReader = { value: (node: ElementNode) => (ui.view ? field(node).value : undefined) };

// ---------- pointers: hands (pinch) and mouse ----------
interface Ptr {
  id: string;
  x: number;
  y: number;
  down: boolean;
}
type Target =
  | { t: "hit"; hit: Hit; inside: boolean }
  | { t: "drag-ui"; dx: number; dy: number }
  | { t: "drag-wall"; dx: number; dy: number; t0: number; sx: number; sy: number }
  | null;
const ptrState = new Map<string, { wasDown: boolean; target: Target }>();
const mouse: Ptr = { id: "mouse", x: -1, y: -1, down: false };
let mouseActive = false;
let rip: { d0: number } | null = null;

function panelLocal(p: { x: number; y: number }) {
  return { x: p.x - ui.x, y: p.y - ui.y };
}
function inPanel(p: { x: number; y: number }) {
  return ui.visible && ui.tree && p.x >= ui.x && p.x <= ui.x + PANEL_W && p.y >= ui.y && p.y <= ui.y + panel.height;
}
function inWall(p: { x: number; y: number }) {
  return wall.alive && p.x >= wall.x && p.x <= wall.x + WALL_W && p.y >= wall.y && p.y <= wall.y + wallPaper.height;
}
function hitAt(p: { x: number; y: number }) {
  const l = panelLocal(p);
  return panel.hits.find((h) => l.x >= h.x - 6 && l.x <= h.x + h.w + 6 && l.y >= h.y - 6 && l.y <= h.y + h.h + 6) ?? null;
}

function setSlider(hit: Hit, p: { x: number; y: number }) {
  const n = hit.node.props;
  const min = Number(n.min ?? 0);
  const max = Number(n.max ?? 100);
  const step = Number(n.step ?? 0) || (max - min) / 100;
  const l = panelLocal(p);
  const frac = Math.min(1, Math.max(0, (l.x - hit.track!.x) / hit.track!.w));
  let v = min + frac * (max - min);
  v = Math.round(v / step) * step;
  v = Math.min(max, Math.max(min, +v.toFixed(6)));
  const f = field(hit.node);
  if (f.value !== v) f.setValue(v);
}

function press(hit: Hit) {
  const view = ui.view;
  if (!view || ui.streaming) return;
  if (hit.kind === "toggle") {
    const f = field(hit.node);
    f.setValue(!(f.value === true));
  } else if (hit.kind === "choice") field(hit.node).setValue(hit.option);
}

function fire(hit: Hit) {
  const view = ui.view;
  if (!view || ui.streaming) return;
  const p = hit.node.props;
  view.triggerAction(String(p.label ?? ""), undefined, p.action as any);
}

function updatePointers(now: number) {
  const ptrs: Ptr[] = vision.hands.map((h) => ({ id: h.id, x: h.cursor.x, y: h.cursor.y, down: h.pinch }));
  if (mouseActive) ptrs.push(mouse);
  const live = new Set(ptrs.map((p) => p.id));
  for (const id of [...ptrState.keys()]) if (!live.has(id)) ptrState.delete(id);

  for (const p of ptrs) {
    let st = ptrState.get(p.id);
    if (!st) ptrState.set(p.id, (st = { wasDown: false, target: null }));
    if (p.down && !st.wasDown) {
      // press
      if (inPanel(p)) {
        const hit = hitAt(p);
        if (hit && !ui.streaming) {
          st.target = { t: "hit", hit, inside: true };
          if (hit.kind === "slider") setSlider(hit, p);
          else press(hit);
        } else st.target = { t: "drag-ui", dx: p.x - ui.x, dy: p.y - ui.y };
      } else if (inWall(p)) {
        st.target = { t: "drag-wall", dx: p.x - wall.x, dy: p.y - wall.y, t0: now, sx: p.x, sy: p.y };
      } else st.target = null;
    } else if (p.down && st.target) {
      // drag
      const t = st.target;
      if (t.t === "hit") {
        if (t.hit.kind === "slider") setSlider(t.hit, p);
        else {
          const l = panelLocal(p);
          const h = t.hit;
          t.inside = l.x >= h.x - 14 && l.x <= h.x + h.w + 14 && l.y >= h.y - 14 && l.y <= h.y + h.h + 14;
        }
      } else if (t.t === "drag-ui") {
        ui.x = clamp(p.x - t.dx, -PANEL_W + 80, W - 80);
        ui.y = clamp(p.y - t.dy, -40, H - 60);
      } else if (t.t === "drag-wall") {
        const moved = dist(p, { x: t.sx, y: t.sy });
        if (moved > 18) {
          wall.x = p.x - t.dx;
          wall.y = p.y - t.dy;
          ui.x = wall.x;
          ui.y = wall.y;
          t.t0 = Infinity; // dragging, not igniting
        } else if (now - t.t0 > 900) {
          // pinch-and-hold on the wall: ignite (works without a lighter)
          burnWall(p);
        }
      }
    } else if (!p.down && st.wasDown) {
      const t = st.target;
      if (t?.t === "hit" && t.hit.kind === "button" && t.inside) fire(t.hit);
      st.target = null;
    }
    st.wasDown = p.down;
  }

  // two hands grabbing the panel and pulling apart: rip it in half and burn it
  const grabs = vision.hands.filter((h) => ptrState.get(h.id)?.target?.t === "drag-ui");
  if (grabs.length === 2) {
    const d = dist(grabs[0].cursor, grabs[1].cursor);
    if (!rip) rip = { d0: d };
    else if (d - rip.d0 > 170) {
      rip = null;
      clearAll();
      toast("Ripped and burned");
    }
  } else rip = null;

  return ptrs;
}

// ---------- main loop ----------
let last = performance.now();
let frames = 0;
let fps = 0;
let fpsT = last;
let segFlip = false;
let visionOn = true;
let visionErrors = 0;
let popup: Window | null = null;
let popupCtx: CanvasRenderingContext2D | null = null;

function frame(now: number) {
  try {
    step(now);
  } catch (e) {
    console.error(e);
  }
  requestAnimationFrame(frame);
}

function step(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (camOk && visionOn) {
    try {
      vision.detect(video, now);
      segFlip = !segFlip;
      if (segFlip) vision.segment(video, now); // mask feeds ash collisions and depth
      visionErrors = 0;
    } catch (e) {
      // a broken GL context must not take the whole loop down
      if (++visionErrors > 5) {
        visionOn = false;
        vision.hands = [];
        $("vision").textContent = "hand tracking stopped (WebGL unavailable?) · mouse still works";
        console.error(e);
      }
    }
  }
  const real = camOk ? flames.update(video, vision.hands) : null;
  const finger = bender.update(camOk ? vision.hands : [], now, dt);
  const torch = mouseTorch && mouseActive && mouse.x >= 0 ? { x: mouse.x, y: mouse.y - 6, r: 18, strength: 1 } : null;
  const flame = finger ?? torch ?? real;
  for (const ev of bender.events) {
    if (ev.t === "ignite") particles.burst(ev.x, ev.y, 18);
    else if (ev.t === "out") for (let i = 0; i < 4; i++) particles.smoke(ev.x, ev.y);
  }
  const ptrs = updatePointers(now);

  // ----- wall -----
  if (wall.alive) {
    wallPaper.paint(question, wallStream?.text ?? "", !(wallStream?.done ?? true), now);
    if (flame && inWall({ x: flame.x, y: flame.y + 30 })) burnWall({ x: flame.x, y: Math.max(wall.y + 4, flame.y) });
    const s = wall.sheet;
    if (s) {
      s.step(dt, (x, y, k) => particles.flame(wall.x + x, wall.y + y, k));
      s.prepare();
      if (ui.gated && s.fraction > 0.3) {
        ui.gated = false;
        ui.visible = true;
        ui.x = wall.x;
        ui.y = wall.y;
      }
      if (s.started && s.burning === 0 && s.fraction > 0.5) {
        // the fire went out: finish the job
        if (s.fraction > 0.985) wall.alive = false;
        else s.igniteLeftovers();
      }
    }
  }

  // ----- UI reveal + render -----
  let uiText = "";
  if (ui.runtime && uiStream) {
    const full = cleanUi(uiStream.text);
    if (!ui.gated) ui.shown = Math.min(full.length, ui.shown + Math.max(18, (full.length - ui.shown) * 0.08) * dt * 60);
    uiText = full.slice(0, Math.floor(ui.shown));
    ui.streaming = !uiStream.done || ui.shown < full.length;
    const out = ui.runtime.render(uiText || null, ui.streaming);
    ui.view = out.view;
    ui.tree = out.tree.root;
    if (!ui.mounted && ui.tree) {
      ui.runtime.mount();
      ui.mounted = true;
    }
    ui.runtime.commit();
  }
  if (ui.visible && ui.tree) {
    // flame near the panel: it glows. OpenUI is fireproof.
    const near = flame
      ? Math.max(0, 1 - distToRect(flame, ui.x, ui.y, PANEL_W, panel.height) / 120)
      : 0;
    panel.heat += (near - panel.heat) * 0.2;
    const hover = ptrs.map((p) => panelLocal(p));
    const pressed = [...ptrState.values()].find((s) => s.target?.t === "hit")?.target as any;
    panel.render(ui.tree, now, { hover, pressed: pressed?.hit ?? null, fields: fieldReader, streaming: ui.streaming });
    for (const b of panel.births) particles.materialize(ui.x - 20 + b.x, ui.y - 20 + b.y, b.w, b.h);
  }
  if (oldPanel) {
    oldPanel.sheet.step(dt * 2.4, (x, y, k) => Math.random() < 0.5 && particles.flame(oldPanel!.x + x, oldPanel!.y + y, k));
    oldPanel.sheet.prepare();
    if ((oldPanel.sheet.burning === 0 && oldPanel.sheet.started) || oldPanel.sheet.fraction > 0.93) oldPanel = null;
  }

  // fingertip flame / real flame: keep it alive with particles so it reads on camera
  if (flame && flame !== real) for (let i = 0; i < 4; i++) particles.torch(flame.x, flame.y, 1.25);
  else if (flame) for (let i = 0; i < 2; i++) particles.flame(flame.x + (Math.random() - 0.5) * 6, flame.y + 6, flame.strength * 0.7);
  // fireballs: ignite the wall, bounce off the fireproof panel
  for (const b of bender.balls) {
    // fill the gap since last frame so the trail stays continuous at any frame rate
    const steps = Math.max(4, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 8));
    for (let i = 0; i < steps; i++) {
      const k = i / steps;
      particles.torch(b.x - b.vx * dt * k + (Math.random() - 0.5) * 10, b.y - b.vy * dt * k + (Math.random() - 0.5) * 10, 1.7 - k * 0.6);
    }
    if (inWall(b)) {
      burnWall(b, 30);
      particles.burst(b.x, b.y, 30);
      b.life = 0;
    } else if (inPanel(b)) {
      panel.heat = 1;
      particles.burst(b.x, b.y, 22);
      b.vx *= -0.5;
      b.vy *= -0.3;
      b.x += Math.sign(b.vx) * 24;
      b.life = Math.min(b.life, 0.35);
    } else if (b.x < -80 || b.x > W + 80 || b.y > H + 80) b.life = 0;
  }
  particles.step(dt, (x, y) => vision.isPerson(x, y), H);

  // ----- composite -----
  compose(octx, true, flame, now);
  const callNeeded = sink.status === "live" || popup || pipVisible();
  if (callNeeded) {
    compose(cctx, false, flame, now);
    if (pipVisible()) pctx.drawImage(callCanvas, 0, 0, pip.width, pip.height);
    if (popup && !popup.closed) {
      popupCtx?.drawImage(callCanvas, 0, 0);
    } else if (popup) {
      popup = null;
      popupCtx = null;
      renderHud();
    }
    sink.push(callCanvas, now);
  }

  frames++;
  if (now - fpsT > 500) {
    fps = Math.round((frames * 1000) / (now - fpsT));
    frames = 0;
    fpsT = now;
    updateStats(flame);
  }
}

function compose(ctx: CanvasRenderingContext2D, mirror: boolean, flame: ReturnType<FlameDetector["update"]>, now: number) {
  const X = (x: number, w = 0) => (mirror ? x : W - x - w);
  // camera
  ctx.save();
  if (camOk) {
    if (mirror) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#1b1f2a");
    g.addColorStop(1, "#0b0c10");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.font = "600 16px system-ui";
    ctx.fillText("no camera: mouse mode", mirror ? 24 : W - 190, H - 24);
  }
  ctx.restore();

  // firelight: the room warms up while things burn
  const burning = (wall.sheet?.burning ?? 0) + (oldPanel?.sheet.burning ?? 0);
  const glow = Math.min(1, burning / 900) * 0.5 + (flame ? 0.18 * flame.strength : 0);
  if (glow > 0.01) {
    const gx = flame ? flame.x : wall.x + WALL_W / 2;
    const gy = flame ? flame.y : wall.y + wallPaper.height * 0.7;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const r = ctx.createRadialGradient(X(gx), gy, 10, X(gx), gy, 520);
    r.addColorStop(0, `rgba(255,140,50,${glow * 0.55})`);
    r.addColorStop(1, "rgba(255,90,20,0)");
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // wall of text (readable in both views; its position mirrors)
  if (wall.alive) {
    if (wall.sheet) wall.sheet.draw(ctx, wallPaper.canvas, wall.x, wall.y, mirror, W);
    else ctx.drawImage(wallPaper.canvas, X(wall.x, WALL_W), wall.y);
  }

  // the OpenUI panel
  if (ui.visible && ui.tree && panel.canvas.width) {
    ctx.drawImage(panel.canvas, X(ui.x - 20, panel.canvas.width), ui.y - 20);
    if (opts.depth && vision.personMask && camOk) drawPerson(ctx, mirror);
    if (panel.heat > 0.45) {
      ctx.save();
      ctx.font = "800 12px system-ui";
      ctx.fillStyle = `rgba(255,190,120,${Math.min(1, (panel.heat - 0.45) * 3)})`;
      ctx.fillText("🔥 FIREPROOF UI", X(ui.x + 4, 120), ui.y - 8);
      ctx.restore();
    }
  }
  if (oldPanel) oldPanel.sheet.draw(ctx, oldPanel.paper, oldPanel.x, oldPanel.y, mirror, W);

  // a hot core under the fingertip flame and each fireball
  const cores = [...bender.balls.map((b) => ({ x: b.x, y: b.y, r: 46 }))];
  if (flame) cores.push({ x: flame.x, y: flame.y + 4, r: 30 });
  if (cores.length) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const c of cores) {
      const g = ctx.createRadialGradient(X(c.x), c.y, 0, X(c.x), c.y, c.r);
      g.addColorStop(0, "rgba(255,240,200,0.9)");
      g.addColorStop(0.35, "rgba(255,150,50,0.45)");
      g.addColorStop(1, "rgba(255,80,20,0)");
      ctx.fillStyle = g;
      ctx.fillRect(X(c.x) - c.r, c.y - c.r, c.r * 2, c.r * 2);
    }
    ctx.restore();
  }
  particles.draw(ctx, mirror, W);

  // hands
  if (mirror || opts.handsInCall) {
    for (const h of vision.hands) {
      const c = h.cursor;
      if (mirror) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 1.5;
        for (const [a, b] of BONES) {
          ctx.beginPath();
          ctx.moveTo(h.pts[a].x, h.pts[a].y);
          ctx.lineTo(h.pts[b].x, h.pts[b].y);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(X(c.x), c.y, h.pinch ? 9 : 14, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = h.pinch ? "#ff8a3d" : "rgba(255,255,255,0.85)";
      ctx.shadowColor = "#ff7a2f";
      ctx.shadowBlur = h.pinch ? 16 : 6;
      ctx.stroke();
      if (h.pinch) {
        ctx.fillStyle = "rgba(255,138,61,0.55)";
        ctx.fill();
      }
      ctx.restore();
    }
  }
  if (mirror && mouseActive && mouse.x >= 0) {
    ctx.beginPath();
    ctx.arc(mouse.x, mouse.y, mouse.down ? 8 : 12, 0, Math.PI * 2);
    ctx.strokeStyle = mouse.down ? "#ff8a3d" : "rgba(255,255,255,0.6)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // operator-only debug
  if (mirror && opts.flameDebug) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,200,0,0.6)";
    ctx.setLineDash([4, 4]);
    for (const r of flames.debug.rois) ctx.strokeRect(r.x, r.y, r.w, r.h);
    if (flame) {
      ctx.setLineDash([]);
      ctx.strokeStyle = "#ff3b3b";
      ctx.beginPath();
      ctx.arc(flame.x, flame.y, flame.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  // operator hint
  if (mirror && !wall.alive && !ui.visible) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.font = "600 15px system-ui";
    const msg = "Ask something (type, or press 1–3) · point your index finger to light a flame ☝️🔥";
    const tw = ctx.measureText(msg).width;
    roundedFill(ctx, W / 2 - tw / 2 - 14, H - 54, tw + 28, 32, 16);
    ctx.fillStyle = "#fff";
    ctx.fillText(msg, W / 2 - tw / 2, H - 33);
    ctx.restore();
  }
  void now;
}

let personCanvas: HTMLCanvasElement | null = null;
function drawPerson(ctx: CanvasRenderingContext2D, mirror: boolean) {
  if (!personCanvas) {
    personCanvas = document.createElement("canvas");
    personCanvas.width = W;
    personCanvas.height = H;
  }
  const p = personCanvas.getContext("2d")!;
  p.globalCompositeOperation = "copy";
  p.drawImage(video, 0, 0, W, H);
  p.globalCompositeOperation = "destination-in";
  p.imageSmoothingEnabled = true;
  p.drawImage(vision.maskCanvas, 0, 0, W, H);
  ctx.save();
  if (mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(personCanvas, 0, 0);
  ctx.restore();
}

const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

// ---------- HUD ----------
const promptEl = $<HTMLInputElement>("prompt");
const toastEl = $("toast");
const statsEl = $("stats");
const providerEl = $("provider");
const sinkBtn = $<HTMLButtonElement>("sinkBtn");
const sinkInfo = $("sinkInfo");
const popBtn = $<HTMLButtonElement>("popBtn");

$("presets").innerHTML = PRESETS.map(
  (p) => `<button data-q="${encodeURIComponent(p.question)}"><kbd>${p.key}</kbd>${escapeHtml(p.question)}</button>`,
).join("");
$("presets").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b?.dataset.q) ask(decodeURIComponent(b.dataset.q));
});
$("askForm").addEventListener("submit", (e) => {
  e.preventDefault();
  ask(promptEl.value);
  promptEl.value = "";
  promptEl.blur();
});
$("burnBtn").addEventListener("click", () => burnWall());
$("clearBtn").addEventListener("click", clearAll);
const bindToggle = (id: string, key: keyof typeof opts) => {
  const el = $<HTMLInputElement>(id);
  el.checked = opts[key];
  el.addEventListener("change", () => (opts[key] = el.checked));
};
bindToggle("optDepth", "depth");
bindToggle("optHands", "handsInCall");
bindToggle("optFlame", "flameDebug");
const sens = $<HTMLInputElement>("sens");
sens.addEventListener("input", () => (flames.sensitivity = Number(sens.value)));
$<HTMLInputElement>("optLighter").addEventListener("change", (e) => (flames.enabled = (e.target as HTMLInputElement).checked));
$<HTMLInputElement>("optBend").addEventListener("change", (e) => (bender.enabled = (e.target as HTMLInputElement).checked));

sinkBtn.addEventListener("click", () => (sink.status === "off" || sink.status === "error" ? sink.start() : sink.stop()));
sink.onChange = renderHud;
popBtn.addEventListener("click", () => {
  if (popup && !popup.closed) {
    popup.close();
    popup = null;
    renderHud();
    return;
  }
  popup = window.open("", "pyrocam-call", `width=${W},height=${H}`);
  if (!popup) return toast("Popup blocked", true);
  popup.document.title = "PyroCam · call view";
  popup.document.body.style.cssText = "margin:0;background:#000;overflow:hidden";
  const c = popup.document.createElement("canvas");
  c.width = W;
  c.height = H;
  c.style.cssText = "width:100vw;height:100vh;object-fit:contain;display:block";
  popup.document.body.appendChild(c);
  popupCtx = c.getContext("2d");
  renderHud();
});

function pipVisible() {
  return !document.hidden && pip.offsetParent !== null;
}

function renderHud() {
  const s = sink.status;
  sinkBtn.textContent = s === "live" ? "Stop virtual camera" : s === "connecting" ? "Connecting…" : "Start virtual camera";
  sinkBtn.classList.toggle("live", s === "live");
  sinkInfo.innerHTML =
    s === "live"
      ? `Live on <code>${sink.device}</code>: pick <b>PyroCam</b> as the camera in Meet / Zoom.`
      : s === "error"
        ? sink.error === "no-loopback"
          ? `No v4l2loopback device. Run:<br><code>sudo modprobe v4l2loopback video_nr=10 card_label=PyroCam exclusive_caps=1</code>`
          : `Error: ${escapeHtml(sink.error)}`
        : "Sends the call view to a real <code>/dev/video</code> device.";
  popBtn.textContent = popup && !popup.closed ? "Close call window" : "Open call window (for OBS)";
}

function updateStats(flame: ReturnType<FlameDetector["update"]>) {
  const hands = vision.hands.map((h) => `${h.id}${h.pinch ? "✊" : "✋"}`).join(" ") || "none";
  statsEl.textContent = `${fps} fps · hands: ${hands} · flame: ${flame ? `yes (${Math.round(flame.strength * 100)}%)` : "no"} · particles: ${particles.count}${ui.streaming ? " · streaming" : ""}`;
}

let toastT = 0;
function toast(msg: string, bad = false) {
  toastEl.textContent = msg;
  toastEl.className = bad ? "show bad" : "show";
  clearTimeout(toastT);
  toastT = window.setTimeout(() => (toastEl.className = ""), bad ? 6000 : 2600);
}

// keyboard
window.addEventListener("keydown", (e) => {
  if (document.activeElement === promptEl) {
    if (e.key === "Escape") promptEl.blur();
    return;
  }
  const preset = PRESETS.find((p) => p.key === e.key);
  if (preset) return ask(preset.question);
  if (e.key === "b" || e.key === "B") burnWall();
  else if (e.key === "d" || e.key === "D") ($<HTMLInputElement>("optDepth").click());
  else if (e.key === "f" || e.key === "F") ($<HTMLInputElement>("optFlame").click());
  else if (e.key === "t" || e.key === "T") {
    mouseTorch = !mouseTorch;
    toast(mouseTorch ? "Mouse torch on" : "Mouse torch off");
  }
  else if (e.key === "Escape") clearAll();
  else if (e.key === "Enter" || e.key === "/") {
    e.preventDefault();
    promptEl.focus();
  }
});

// mouse = a pinch pointer, for testing without hands
const toStage = (e: PointerEvent) => {
  const r = stage.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
};
stage.addEventListener("pointermove", (e) => {
  Object.assign(mouse, toStage(e));
  mouseActive = true;
});
stage.addEventListener("pointerdown", (e) => {
  Object.assign(mouse, toStage(e));
  mouse.down = true;
  mouseActive = true;
  stage.setPointerCapture(e.pointerId);
});
// hold the press for a couple of frames so a fast click is never missed by the frame loop
stage.addEventListener("pointerup", () => setTimeout(() => (mouse.down = false), 50));
stage.addEventListener("pointerleave", () => {
  if (!mouse.down) mouseActive = false;
});

// ---------- boot ----------
async function boot() {
  renderHud();
  fetch("/api/status")
    .then((r) => r.json())
    .then((s) => {
      providerEl.innerHTML =
        s.provider === "replay"
          ? `Model: <b>scripted demo</b> (no API key; presets give full answers)`
          : `Model: <b>${escapeHtml(s.model)}</b> via ${s.provider}${s.provider === "anthropic" ? ` · effort ${s.effort}` : ""}`;
    })
    .catch(() => {});
  requestAnimationFrame(frame);
  await startCamera();
  // the camera can come back later (privacy switch, USB replug): pick it up without a reload
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (!camOk) startCamera();
  });
  camBtn.addEventListener("click", () => startCamera());
}

const camBtn = $<HTMLButtonElement>("camBtn");
let camStarting = false;
let visionStarted = false;
async function startCamera() {
  if (camOk || camStarting) return;
  camStarting = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: W }, height: { ideal: H }, frameRate: { ideal: 30 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    camOk = true;
    camBtn.hidden = true;
    stream.getVideoTracks()[0]?.addEventListener("ended", () => {
      camOk = false;
      camBtn.hidden = false;
      $("vision").textContent = "camera disconnected · retrying when it comes back";
    });
    toast("Camera on");
    if (!visionStarted) {
      visionStarted = true;
      $("vision").textContent = "loading hand tracking…";
      vision
        .init((s) => ($("vision").textContent = s))
        .catch((e) => {
          $("vision").textContent = "hand tracking failed to load";
          console.error(e);
        });
    }
  } catch (e: any) {
    const name = e?.name || "Error";
    const why =
      name === "NotFoundError" || name === "OverconstrainedError"
        ? "No camera found. Check the laptop's camera privacy switch / Fn key, or plug a webcam in."
        : name === "NotAllowedError"
          ? "Camera permission denied. Allow it in the address bar (camera icon) and retry."
          : name === "NotReadableError"
            ? "Camera busy: close OBS, Meet or Zoom if they are using it, then retry."
            : `${name}: ${e?.message ?? ""}`;
    $("vision").textContent = why;
    camBtn.hidden = false;
    toast(why, true);
  } finally {
    camStarting = false;
  }
}
boot();

// ---------- utils ----------
function clamp(v: number, a: number, b: number) {
  return Math.min(b, Math.max(a, v));
}
function distToRect(p: { x: number; y: number }, x: number, y: number, w: number, h: number) {
  const dx = Math.max(x - p.x, 0, p.x - (x + w));
  const dy = Math.max(y - p.y, 0, p.y - (y + h));
  return Math.hypot(dx, dy);
}
function roundedFill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fill();
}
function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

// dev hook for automated checks
(window as any).pyrocam = { bender, particles, ask, burnWall, clearAll, followUp, state: () => ({ wall: { ...wall, sheet: !!wall.sheet, frac: wall.sheet?.fraction }, ui: { x: ui.x, y: ui.y, visible: ui.visible, gated: ui.gated, streaming: ui.streaming, shown: ui.shown, tree: !!ui.tree, hits: panel.hits.map((h) => ({ kind: h.kind, x: h.x, y: h.y, w: h.w, h: h.h, label: String(h.node.props.label ?? h.option ?? h.node.props.name ?? "") })) }, history }) };
