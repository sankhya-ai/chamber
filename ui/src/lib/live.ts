// Refetch when the board says something changed, instead of polling every few seconds.
// One EventSource for the whole app (GET /api/board/events, this machine only); each view says
// which kinds of change it shows. A slow poll stays as a safety net, and becomes the fast one
// again if the stream is down (an older board, a proxy that buffers).

export type Kind = "messages" | "requests" | "progress" | "activity" | "desks" | "settings" | "chamber";

type Listener = (kinds: Kind[]) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
let up = false;

function connect() {
  if (source || typeof EventSource === "undefined") return;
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
  if (listeners.size || !source) return;
  source.close();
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
    if (Date.now() - last >= (up ? slowMs : fastMs)) run();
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
