// Hands + person segmentation with MediaPipe Tasks. Everything is converted to operator space:
// the mirrored view (x flipped) at the output resolution, so moving your right hand right moves
// the cursor right, like a mirror.
import { FilesetResolver, HandLandmarker, ImageSegmenter } from "@mediapipe/tasks-vision";

export interface Hand {
  id: string; // "Left" | "Right" as MediaPipe labels them
  pts: { x: number; y: number }[]; // 21 landmarks, operator space px
  /** thumb-index midpoint, smoothed */
  cursor: { x: number; y: number };
  pinch: boolean;
  /** pinch distance / hand size (lower = tighter) */
  pinchRatio: number;
  size: number;
}

export class Vision {
  hands: Hand[] = [];
  ready = false;
  segReady = false;
  delegate = "";
  private hl!: HandLandmarker;
  private seg: ImageSegmenter | null = null;
  private smooth = new Map<string, { x: number; y: number; pinch: boolean }>();
  private segInput: HTMLCanvasElement;
  private segCtx: CanvasRenderingContext2D;
  /** person confidence 0..255, segW x segH, unmirrored */
  personMask: Uint8ClampedArray | null = null;
  readonly segW = 256;
  readonly segH = 144;
  maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;
  private maskImg: ImageData;
  private lastTs = -1;

  constructor(
    private W: number,
    private H: number,
  ) {
    this.segInput = document.createElement("canvas");
    this.segInput.width = this.segW;
    this.segInput.height = this.segH;
    this.segCtx = this.segInput.getContext("2d", { willReadFrequently: true })!;
    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = this.segW;
    this.maskCanvas.height = this.segH;
    this.maskCtx = this.maskCanvas.getContext("2d")!;
    this.maskImg = this.maskCtx.createImageData(this.segW, this.segH);
  }

  async init(onStatus: (s: string) => void) {
    const files = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
    const make = async (delegate: "GPU" | "CPU") =>
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "/models/hand_landmarker.task", delegate },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      this.hl = await make("GPU");
      this.delegate = "GPU";
    } catch (e) {
      console.warn("GPU delegate failed, using CPU", e);
      this.hl = await make("CPU");
      this.delegate = "CPU";
    }
    this.ready = true;
    onStatus(`hands: ${this.delegate}`);
    try {
      this.seg = await ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: "/models/selfie_segmenter.tflite", delegate: "CPU" },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      this.segReady = true;
      onStatus(`hands: ${this.delegate} · segmentation on`);
    } catch (e) {
      console.warn("segmenter unavailable", e);
    }
  }

  detect(video: HTMLVideoElement, now: number) {
    if (!this.ready || video.readyState < 2) return;
    const ts = Math.max(this.lastTs + 1, Math.round(now));
    this.lastTs = ts;
    const res = this.hl.detectForVideo(video, ts);
    const seen = new Set<string>();
    const hands: Hand[] = [];
    res.landmarks.forEach((lm, i) => {
      let id = res.handedness[i]?.[0]?.categoryName ?? `h${i}`;
      if (seen.has(id)) id = id + "2";
      seen.add(id);
      const pts = lm.map((p) => ({ x: (1 - p.x) * this.W, y: p.y * this.H }));
      const size = dist(pts[0], pts[9]) || 1;
      const ratio = dist(pts[4], pts[8]) / size;
      const prev = this.smooth.get(id);
      // hysteresis keeps a pinch from flickering at the threshold
      const pinch = prev?.pinch ? ratio < 0.42 : ratio < 0.28;
      const raw = { x: (pts[4].x + pts[8].x) / 2, y: (pts[4].y + pts[8].y) / 2 };
      // adaptive smoothing: steady when still, responsive when moving fast
      const k = prev ? Math.min(0.85, 0.3 + dist(prev, raw) / 60) : 1;
      const cursor = prev ? { x: prev.x + (raw.x - prev.x) * k, y: prev.y + (raw.y - prev.y) * k } : raw;
      this.smooth.set(id, { ...cursor, pinch });
      hands.push({ id, pts, cursor, pinch, pinchRatio: ratio, size });
    });
    for (const k of [...this.smooth.keys()]) if (!seen.has(k)) this.smooth.delete(k);
    this.hands = hands;
  }

  segment(video: HTMLVideoElement, now: number) {
    if (!this.seg || video.readyState < 2) return;
    this.segCtx.drawImage(video, 0, 0, this.segW, this.segH);
    const res = this.seg.segmentForVideo(this.segInput, Math.round(now));
    const m = res.confidenceMasks?.[0];
    if (m) {
      const f = m.getAsFloat32Array();
      const d = this.maskImg.data;
      if (!this.personMask) this.personMask = new Uint8ClampedArray(f.length);
      for (let i = 0; i < f.length; i++) {
        const v = f[i] * 255;
        this.personMask[i] = v;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
        d[i * 4 + 3] = v > 140 ? 255 : v > 90 ? (v - 90) * 5 : 0;
      }
      this.maskCtx.putImageData(this.maskImg, 0, 0);
    }
    res.close();
  }

  /** Is there a person at this operator-space point? */
  isPerson(x: number, y: number): boolean {
    if (!this.personMask) return false;
    const sx = Math.floor((1 - x / this.W) * this.segW);
    const sy = Math.floor((y / this.H) * this.segH);
    if (sx < 0 || sy < 0 || sx >= this.segW || sy >= this.segH) return false;
    return this.personMask[sy * this.segW + sx] > 150;
  }
}

export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
