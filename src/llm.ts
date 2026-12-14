// Streams model text from the local server. mode "ui" = OpenUI Lang, "wall" = the old-school wall of text.
export type Msg = { role: "user" | "assistant"; content: string };

export interface ChatStream {
  text: string;
  done: boolean;
  error: string | null;
  abort(): void;
  finished: Promise<string>;
}

export function streamChat(mode: "ui" | "wall", messages: Msg[], onText?: (text: string) => void): ChatStream {
  const ac = new AbortController();
  const s: ChatStream = {
    text: "",
    done: false,
    error: null,
    abort: () => ac.abort(),
    finished: Promise.resolve(""),
  };
  s.finished = (async () => {
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, messages }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) throw new Error(`${res.status} ${await res.text()}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        s.text += dec.decode(value, { stream: true });
        const e = s.text.indexOf("\u0000ERROR:");
        if (e >= 0) {
          s.error = s.text.slice(e + 7).trim();
          s.text = s.text.slice(0, e);
        }
        onText?.(s.text);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") s.error = String(err?.message || err);
    }
    s.done = true;
    // models sometimes wrap code in fences despite instructions
    if (mode === "ui") s.text = s.text.replace(/^```[a-z-]*\n?/i, "").replace(/\n?```\s*$/, "");
    return s.text;
  })();
  return s;
}

/** Strip a leading markdown fence while streaming. */
export const cleanUi = (t: string) => t.replace(/^\s*```[a-z-]*\n?/i, "").replace(/\n?```\s*$/, "");
