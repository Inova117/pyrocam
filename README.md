# 🔥 PyroCam — burn the chat

**Burn The Chat · Wildcard track ("Playing with Fire").**

PyroCam puts OpenUI inside your webcam. Ask a question on a video call and an old-school
chatbot dumps a wall of text next to your face. Point your index finger and it catches fire,
like a lit match. Touch the wall with it, or flick your finger to throw a fireball, and the wall
burns and drops ash on your shoulders. No props, no lighter: you are the lighter. Out of the embers, an **OpenUI Lang** answer
streams in as a floating glass panel that you work with bare hands: pinch buttons,
drag sliders in the air, pick options. The panel is fireproof.

The composited feed is a real `/dev/video` device, so it works in Google Meet, Zoom, Discord and
OBS, and everyone on the call sees the panel the right way round.

## What OpenUI does here

- **The model answers in OpenUI Lang**, generated from a custom 16-component spatial library
  (`src/library.ts`: Stack, Card, Row, Stat, BarChart, LineChart, Gauge, Slider, Toggle, Choice,
  Button, Buttons, Callout, List, Table, TextContent) with `library.prompt()` from
  `@openuidev/lang-core`.
- **A new renderer: Canvas 2D composited into live video** (`src/renderer.ts`), driven by
  `createRendererRuntime` from `@openuidev/lang-core/runtime`. Each element materializes from
  embers the moment its line streams in (keyed by `componentId`).
- **Reactive state works in the air.** `$variables` bound to `Slider`/`Toggle`/`Choice` (via
  `reactive()` + `resolveStateField`) recalculate Stats, charts and Callouts live while you drag
  with a pinch.
- **Actions loop back to the model.** Pinching a `Button(..., @ToAssistant(...))` fires the
  runtime's action with the panel state. The old panel burns away and the next answer streams
  in where it stood.

## Run it

```bash
cd pyrocam
npm install          # also copies the MediaPipe wasm and downloads the two models
npm run dev          # http://localhost:5317
```

Open it in Firefox or Chrome and allow the camera.

**Model.** With no key, PyroCam runs a scripted demo: the presets give full answers and
follow-ups. For live answers, create `pyrocam/.env`:

```bash
ANTHROPIC_API_KEY=sk-ant-...
# optional
PYROCAM_MODEL=claude-opus-5-5     # default
PYROCAM_EFFORT=low                # low keeps the panel snappy
```

Any OpenAI-compatible endpoint also works, including Nebius Token Factory with the
buildathon credits:

```bash
OPENAI_BASE_URL=<your provider's /v1 base URL>
OPENAI_API_KEY=...
OPENAI_MODEL=<model id>
```

### Virtual camera (Meet / Zoom / Discord)

```bash
sudo apt install v4l2loopback-dkms
sudo modprobe v4l2loopback video_nr=10 card_label=PyroCam exclusive_caps=1
```

Click **Start virtual camera** in the sidebar, then pick **PyroCam** as the camera in the
call. Without the kernel module, **Open call window** gives you a window to capture with OBS's
Virtual Camera.

## Controls

| Do this | What happens |
| --- | --- |
| Type a question, or press `1` `2` `3` | The wall of text streams in; the OpenUI answer streams in parallel, held back |
| Point your index finger (other fingers curled) | A flame lights on your fingertip |
| Touch the wall with the flame | It ignites where you touch it |
| Flick the lit finger fast | Throws a fireball: it sets the wall on fire and bounces off the panel |
| Open your hand or make a fist | The flame goes out in a puff of smoke |
| Pinch and hold on the wall for 1 s, or press `B` | Ignites it without the flame |
| Pinch (thumb + index) | Press buttons, toggles and chips |
| Pinch-drag | Sliders; move the panel or the wall |
| Pinch the panel with both hands and pull apart | Rip it in half: it burns |
| Bring the flame near the panel | It glows. OpenUI is fireproof |
| `D` | Panel goes behind you (person segmentation) |
| `T` | Mouse torch: the mouse carries a flame (testing without a camera) |
| `F` | Real-lighter detector debug overlay (turn on "Real lighter detection" first) |
| Mouse | Acts as a pinch pointer, for testing without a camera |

## How it works

```
webcam ─► MediaPipe hands (pinch cursor) ─┐
       ├► selfie segmentation (depth, ash collisions)
       ├► firebending (pointing pose → fingertip flame, fast flick → fireball)
       └► optional real-lighter detector (bright warm flickering blob above a hand)
                                         ▼
 /api/chat (mode=wall) ─► wall of text ─► BurnSheet (cellular fire) ─► particles
 /api/chat (mode=ui)   ─► OpenUI Lang ─► lang-core runtime ─► canvas renderer
                                         ▼
           compose twice: mirrored (you) + true-facing (the call)
                                         ▼
          JPEG over WebSocket ─► ffmpeg ─► v4l2loopback /dev/video10
```

Files: `server.mjs` (model streaming, virtual camera), `src/main.ts` (loop, interaction,
compositing), `src/renderer.ts`, `src/library.ts`, `src/fire.ts`, `src/vision.ts`,
`src/firebend.ts`, `src/flame.ts`, `src/wall.ts`, `src/replay.ts` (scripted answers).

## 60-second demo video

1. **0–8 s.** A real Meet call, PyroCam as the camera. Someone asks "what happens to our cloud bill if
   traffic triples?" A 240-word wall of text appears next to your face.
2. **8–15 s.** You point your finger: a flame lights on the tip. Touch the wall (or flick a
   fireball at it). It catches, burns upward, and ash falls on your shoulders.
3. **15–40 s.** From the embers, the panel streams in. Pinch-drag the traffic slider:
   the bill, the chart and the database gauge recalculate live. Flip "reserved instances".
4. **40–50 s.** Pinch "Fix the database first". The panel burns and the next one rises in its place.
5. **50–60 s.** Split screen: your view against what the call sees, `v4l2-ctl --list-devices`
   showing `/dev/video10 PyroCam`. End on "OpenUI is fireproof."

No real fire is involved. A real lighter still works if you turn on "Real lighter detection"
(keep it at arm's length).
