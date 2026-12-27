import type { WorkerReply } from "./browserSolver";

interface WebSolver {
  handle: (request: string, reply: (message: string) => void) => void;
}

const post = (reply: WorkerReply) => self.postMessage(reply);

let solver: WebSolver;

self.onmessage = async ({ data }: MessageEvent<string | { solverUrl: string }>) => {
  if (typeof data !== "string") {
    // Built from the backend by TeaVM, so it is a file beside the page and not part of this code
    try {
      solver = await import(/* @vite-ignore */ data.solverUrl);
    } catch (e) {
      setTimeout(() => { throw e; }); // Outside the promise, so it reaches the page's onerror
      return;
    }
    console.log = () => {}; // The backend prints every request
    post({ kind: "ready" });
    return;
  }
  try {
    solver.handle(data, (message) => post({ kind: "reply", message }));
    post({ kind: "done" });
  } catch (e) {
    post({ kind: "failed", error: String(e) });
  }
};
