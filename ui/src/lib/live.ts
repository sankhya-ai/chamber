// Refetch when the board says something changed, instead of polling every few seconds.
// One EventSource for the whole app (GET /api/board/events, this machine only); each view says
// which kinds of change it shows. A slow poll stays as a safety net, and becomes the fast one
// again if the stream is down (an older board, a proxy that buffers).

export type Kind = "messages" | "requests" | "progress" | "activity" | "desks" | "settings" | "chamber";

type Listener = (kinds: Kind[]) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
let up = false;

// Browsers allow about six connections to one address: tabs left open in the background give theirs up,
// or a seventh Chamber tab would never load. They still check now and then, and catch up when you come back.
let away: ReturnType<typeof setTimeout> | null = null;
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    if (away) clearTimeout(away);
    away = null;
    if (!document.hidden) connect();
    else away = setTimeout(close, 5000);
  });

function connect() {
  if (!listeners.size || source || document.hidden || typeof EventSource === "undefined") return;
  source = new EventSource("/api/board/events");
  source.onopen = () => {
    up = true;
  };
  source.onerror = () => {
    up = false; // the browser retries on its own (retry: 2000)
  };
  source.addEventListener("change", (event) => {
    let kinds: Kind[] = [];
    try {
      kinds = JSON.parse((event as MessageEvent).data).kinds ?? [];
    } catch {}
    for (const listener of listeners) listener(kinds);
  });
}

function disconnect() {
  if (!listeners.size) close();
}

function close() {
  source?.close();
  source = null;
  up = false;
}

/** Whether changes are being pushed right now. */
export const isLive = () => up;

/**
 * Call `fn` whenever a change of one of `kinds` is pushed, when the window comes back into view, and
 * every `slowMs` anyway (`fastMs` while the stream is down). Returns the function that stops it.
 * A drop-in for `setInterval(fn, 2500)` in an effect: it doesn't call `fn` at once.
 */
export function onChange(kinds: Kind[], fn: () => void, { slowMs = 30_000, fastMs = 3000 } = {}) {
  const want = new Set<string>(kinds);
  let last = Date.now();
  const run = () => {
    last = Date.now();
    fn();
  };
  const listener: Listener = (changed) => {
    if (changed.some((k) => want.has(k) || k === "chamber")) run();
  };
  listeners.add(listener);
  connect();
  const timer = setInterval(() => {
    if (Date.now() - last >= (up || document.hidden ? slowMs : fastMs)) run();
  }, Math.min(fastMs, 1000));
  const visible = () => document.visibilityState === "visible" && run();
  document.addEventListener("visibilitychange", visible);
  return () => {
    listeners.delete(listener);
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visible);
    disconnect();
  };
}
