import type { Solver, SolverHandlers } from "./solver";

export const WS_URL = "ws://localhost:8080";
const RETRY_MS = 3000;

/** The Java solver on this computer. Reconnects by itself. */
export function connectSocketSolver({ onReady, onMessage, onLost }: SolverHandlers): Solver {
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const connect = () => {
    socket = new WebSocket(WS_URL);
    socket.onopen = () => {
      if (!closed) onReady();
    };
    socket.onmessage = (event) => {
      if (closed) return;
      try {
        onMessage(JSON.parse(event.data));
      } catch (e) {
        console.error("Failed to parse backend response", e);
      }
    };
    // Also fires when it could not connect
    socket.onclose = () => {
      if (closed) return;
      onLost();
      retry = setTimeout(connect, RETRY_MS);
    };
  };
  connect();

  return {
    send: (payload) => {
      if (socket.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(payload));
      return true;
    },
    close: () => {
      closed = true;
      clearTimeout(retry);
      socket.close();
    },
  };
}
