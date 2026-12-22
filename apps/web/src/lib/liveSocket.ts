const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30000;

export function retryDelayMs(attempt: number, random = Math.random()): number {
  const base = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt);
  return Math.round(base * (0.75 + random * 0.5));
}

/**
 * Keeps the live stream open: after a drop it reconnects with growing pauses.
 * Close code 4401 means that the session has expired, so only a new login helps.
 */
export function openLiveSocket(url: string, onMessage: (data: string) => void, onSessionExpired: () => void): () => void {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  function connect() {
    socket = new WebSocket(url);
    socket.onmessage = (evt) => {
      attempt = 0;
      onMessage(evt.data);
    };
    socket.onclose = (evt) => {
      if (stopped) return;
      if (evt.code === 4401) {
        onSessionExpired();
        return;
      }
      timer = setTimeout(connect, retryDelayMs(attempt));
      attempt += 1;
    };
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
  };
}
