// The app hears of changes the moment they happen, instead of asking every few seconds.
//
// GET /api/board/events is a Server-Sent Events stream from this machine's board server to its own
// app: "something changed, refetch". It never leaves the machine, so it costs nothing; the relay
// keeps its hibernating WebSockets. One watcher on the chamber's folder (started with the first
// listener, stopped with the last) is shared by every open window. Events are coalesced (one per
// 150ms at most) and say only which kind of thing changed, so views refetch just what they show.

import { watch } from "node:fs";

const KINDS = [
  [/(^|[\\/])(inbox|sent)\.jsonl$|seen\.json$|board\.json$|unsent\.json$/, "messages"],
  [/progress\.json$/, "progress"],
  [/wake-log\.jsonl$|[\\/]?wakes[\\/]|(^|[\\/])local[\\/](queue|lock|presence)[\\/]|(^|[\\/])activity\.jsonl$/, "activity"],
  [/(^|[\\/])requests\.json$|(^|[\\/])requests[\\/]/, "requests"],
  [/team\.json$|desks?[\\/]|desk\.jsonl$/, "desks"],
  [/settings\.json$|policies\.json$|config\.json$/, "settings"],
];

/** Which kind of change a path inside the chamber's folder is, or null for files the app doesn't show. */
export function kindOf(path) {
  const p = String(path || "");
  if (/\.tmp$|\.log$|answers\.json$/.test(p)) return null;
  for (const [re, kind] of KINDS) if (re.test(p)) return kind;
  return null;
}

export class LiveEvents {
  constructor({ home, watchImpl = watch, delayMs = 150, heartbeatMs = 25_000 }) {
    this.home = home; // () => the chamber folder now (it changes when the person switches chambers)
    this.watchImpl = watchImpl;
    this.delayMs = delayMs;
    this.heartbeatMs = heartbeatMs;
    this.clients = new Set();
    this.pending = new Set();
    this.watcher = null;
    this.watching = "";
    this.timer = null;
    this.beat = null;
  }

  /** Serve one listener: keeps the response open until the app goes away. */
  serve(req, res) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write("retry: 2000\n\n");
    this.clients.add(res);
    this.#arm();
    const drop = () => {
      this.clients.delete(res);
      if (!this.clients.size) this.close();
    };
    req.on("close", drop);
    res.on("error", drop);
  }

  /** Tell every listener now (for changes that aren't files: the relay connecting, a chamber switch). */
  emit(kind) {
    this.pending.add(kind);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const kinds = [...this.pending];
      this.pending.clear();
      this.#arm(); // the person may have switched chambers
      const frame = `event: change\ndata: ${JSON.stringify({ kinds })}\n\n`;
      for (const res of this.clients) res.write(frame);
    }, this.delayMs);
    this.timer.unref?.();
  }

  #arm() {
    const home = this.home();
    if (this.watcher && this.watching === home) return;
    this.watcher?.close();
    this.watcher = null;
    this.watching = home;
    try {
      this.watcher = this.watchImpl(home, { recursive: true, persistent: false }, (_, file) => {
        const kind = kindOf(file);
        if (kind) this.emit(kind);
      });
      this.watcher.on?.("error", () => {
        this.watcher?.close();
        this.watcher = null; // the app's slow poll still works; the next listener re-arms
      });
    } catch {
      this.watcher = null;
    }
    if (!this.beat) {
      // A comment now and then keeps proxies and sleeping laptops from cutting the stream silently.
      this.beat = setInterval(() => {
        for (const res of this.clients) res.write(": ok\n\n");
      }, this.heartbeatMs);
      this.beat.unref?.();
    }
  }

  close() {
    this.watcher?.close();
    this.watcher = null;
    this.watching = "";
    clearInterval(this.beat);
    this.beat = null;
    clearTimeout(this.timer);
    this.timer = null;
  }
}
