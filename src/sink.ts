// Sends the call-facing canvas to the server, which pipes it into v4l2loopback via ffmpeg.
export class Sink {
  private ws: WebSocket | null = null;
  private pending = false;
  private last = 0;
  status: "off" | "connecting" | "live" | "error" = "off";
  device = "";
  error = "";
  fps = 30;
  onChange: () => void = () => {};

  start() {
    if (this.ws) return;
    this.status = "connecting";
    this.error = "";
    this.onChange();
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/sink`);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const msg = JSON.parse(e.data);
      if (msg.ok) {
        this.status = "live";
        this.device = msg.device;
      } else {
        this.status = "error";
        this.error = msg.error;
      }
      this.onChange();
    };
    ws.onclose = () => {
      if (this.status !== "error") this.status = "off";
      this.ws = null;
      this.onChange();
    };
    this.ws = ws;
  }

  stop() {
    this.ws?.close();
    this.ws = null;
    this.status = "off";
    this.onChange();
  }

  push(canvas: HTMLCanvasElement, now: number) {
    if (this.status !== "live" || !this.ws || this.pending) return;
    if (now - this.last < 1000 / this.fps - 2) return;
    if (this.ws.bufferedAmount > 1_500_000) return;
    this.last = now;
    this.pending = true;
    canvas.toBlob(
      (blob) => {
        this.pending = false;
        if (blob && this.ws?.readyState === WebSocket.OPEN) blob.arrayBuffer().then((b) => this.ws?.send(b));
      },
      "image/jpeg",
      0.85,
    );
  }
}
