// PyroCam server: one process, one port.
//  - serves the app (Vite middleware in --dev, ./dist otherwise)
//  - POST /api/chat   streams model text (OpenUI Lang for mode "ui", a plain wall of text for mode "wall")
//  - GET  /api/status provider + virtual camera info
//  - WS   /sink       JPEG frames from the browser -> ffmpeg -> v4l2loopback (/dev/videoN), so the
//                     composited feed shows up as a real webcam in Meet / Zoom / Discord.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import Anthropic from "@anthropic-ai/sdk";
import { systemPrompt } from "./src/library.ts";
import { replayFor, WALL_PROMPT } from "./src/replay.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEV = process.argv.includes("--dev");
const PORT = Number(process.env.PORT || 5317);

loadDotEnv(path.join(here, ".env"));

// ---------- model provider ----------
const provider =
  process.env.PYROCAM_PROVIDER ||
  (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN
    ? "anthropic"
    : process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL
      ? "openai"
      : "replay");
const model =
  process.env.PYROCAM_MODEL || (provider === "openai" ? process.env.OPENAI_MODEL || "" : "claude-opus-5-5");
// Latency matters more than depth for a live panel: low effort by default.
const effort = process.env.PYROCAM_EFFORT || "low";
const UI_SYSTEM = systemPrompt();
const anthropic = provider === "anthropic" ? new Anthropic() : null;

async function streamAnthropic({ system, messages, maxTokens }, write, signal) {
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort },
    // Server-side fallback: if the model declines, the API re-runs the request on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  const stream = anthropic.beta.messages.stream(params, { signal });
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") write(event.delta.text);
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") throw new Error("The model declined this request.");
}

async function streamOpenAI({ system, messages, maxTokens }, write, signal) {
  const res = await fetch(`${process.env.OPENAI_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model,
      stream: true,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const text = JSON.parse(data).choices?.[0]?.delta?.content;
        if (text) write(text);
      } catch {}
    }
  }
}

async function streamReplay({ mode, messages }, write, signal) {
  const text = replayFor(mode, messages);
  // Token-ish chunks at a plausible model pace.
  let i = 0;
  while (i < text.length && !signal.aborted) {
    const n = 3 + Math.floor(Math.random() * 6);
    write(text.slice(i, i + n));
    i += n;
    await new Promise((r) => setTimeout(r, mode === "wall" ? 14 : 22));
  }
}

async function handleChat(req, res) {
  const body = JSON.parse(await readBody(req));
  const mode = body.mode === "wall" ? "wall" : "ui";
  const messages = (body.messages || [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content)
    .slice(-12);
  if (!messages.length || messages[0].role !== "user") {
    res.writeHead(400).end("messages must start with a user turn");
    return;
  }
  const job = {
    mode,
    messages,
    system: mode === "wall" ? WALL_PROMPT : UI_SYSTEM,
    maxTokens: mode === "wall" ? 4000 : 16000,
  };
  const ac = new AbortController();
  res.on("close", () => ac.abort());
  res.writeHead(200, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-cache",
    "x-accel-buffering": "no",
  });
  const write = (t) => res.write(t);
  const t0 = Date.now();
  try {
    if (provider === "anthropic") await streamAnthropic(job, write, ac.signal);
    else if (provider === "openai") await streamOpenAI(job, write, ac.signal);
    else await streamReplay(job, write, ac.signal);
    console.log(`[chat] ${mode} ${provider} ${Date.now() - t0}ms`);
  } catch (err) {
    if (!ac.signal.aborted) {
      console.error("[chat] error", err?.message || err);
      // In-band error marker the client knows how to show.
      res.write(`\n\u0000ERROR:${String(err?.message || err).slice(0, 300)}`);
    }
  }
  res.end();
}

// ---------- virtual camera ----------
function findLoopback() {
  const forced = process.env.PYROCAM_DEVICE;
  if (forced) return forced;
  const base = "/sys/class/video4linux";
  try {
    for (const dev of fs.readdirSync(base).sort()) {
      const name = fs.readFileSync(path.join(base, dev, "name"), "utf8").trim();
      if (/loopback|pyrocam|dummy|obs/i.test(name)) return `/dev/${dev}`;
    }
  } catch {}
  return null;
}

function attachSink(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/sink") return; // Vite's HMR socket handles its own upgrades
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  wss.on("connection", (ws) => {
    const device = findLoopback();
    if (!device) {
      ws.send(JSON.stringify({ ok: false, error: "no-loopback" }));
      ws.close();
      return;
    }
    const ff = spawn(
      "ffmpeg",
      ["-loglevel", "error", "-fflags", "nobuffer", "-f", "mjpeg", "-i", "-", "-vf", "format=yuv420p", "-f", "v4l2", device],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    let busy = false;
    let errText = "";
    ff.stderr.on("data", (d) => (errText += d.toString()));
    ff.stdin.on("drain", () => (busy = false));
    ff.stdin.on("error", () => {});
    ff.on("exit", (code) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ ok: false, error: `ffmpeg exited (${code}) ${errText.slice(-300)}` }));
        ws.close();
      }
    });
    ws.send(JSON.stringify({ ok: true, device }));
    console.log(`[sink] streaming to ${device}`);
    ws.on("message", (data, isBinary) => {
      if (!isBinary || busy) return; // drop frames rather than build latency
      busy = !ff.stdin.write(data);
    });
    ws.on("close", () => {
      ff.stdin.end();
      setTimeout(() => ff.kill("SIGKILL"), 500);
      console.log("[sink] closed");
    });
  });
}

// ---------- http ----------
const server = http.createServer();
let vite = null;
if (DEV) {
  const { createServer } = await import("vite");
  vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
}

server.on("request", async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/chat") return await handleChat(req, res);
    if (req.url === "/api/status") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ provider, model: provider === "replay" ? "scripted" : model, effort, loopback: findLoopback() }));
      return;
    }
    if (vite) return vite.middlewares(req, res);
    serveStatic(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
attachSink(server);
server.listen(PORT, "127.0.0.1", () => {
  console.log(`PyroCam on http://localhost:${PORT}  (provider: ${provider}${provider === "replay" ? "" : `, model: ${model}`})`);
  const dev = findLoopback();
  console.log(dev ? `Virtual camera: ${dev}` : "Virtual camera: none (see README: sudo modprobe v4l2loopback ...)");
});

// ---------- helpers ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 2e6) req.destroy();
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json",
};
function serveStatic(req, res) {
  const dist = path.join(here, "dist");
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = path.normalize(path.join(dist, url));
  if (!file.startsWith(dist)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
  if (!fs.existsSync(file)) return res.writeHead(404).end("Run `npm run build` first, or `npm run dev`.");
  res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
