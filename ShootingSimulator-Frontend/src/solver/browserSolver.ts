import type { Solver, SolverHandlers } from "./solver";

export type WorkerReply = { kind: "ready" } | { kind: "reply"; message: string } | { kind: "done" } | { kind: "failed"; error: string };

/** These take long, so they get a worker of their own: a shot can still be solved while a surface map runs. */
const LONG = new Set(["sweep", "surface", "calibrate"]);

/** The same solver, turned into JavaScript (the backend's web/WebSolver), in workers so the page stays smooth. */
export function connectBrowserSolver(handlers: SolverHandlers): Solver {
  let long: Solver | null = null;
  const shots = startWorker(handlers);

  return {
    send: (payload) => {
      if (!LONG.has((payload as Request).type)) return shots.send(payload);
      long ??= startWorker({ ...handlers, onReady: () => {} });
      return long.send(payload);
    },
    close: () => {
      shots.close();
      long?.close();
    },
  };
}

interface Request {
  type: string;
}

/**
 * A phone can't keep up with a slider that asks ten times a second, so one request runs at a time, and of the ones
 * waiting only the newest of each type is kept.
 */
function startWorker({ onReady, onMessage, onLost }: SolverHandlers): Solver {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<string, string>();
  // Loading counts as busy: what is asked meanwhile runs right after
  let busy = true;
  let failed = false;

  const next = () => {
    const [first] = waiting;
    busy = first !== undefined;
    if (!first) return;
    waiting.delete(first[0]);
    worker.postMessage(first[1]);
  };

  worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    if (data.kind === "reply") {
      onMessage(JSON.parse(data.message));
      return;
    }
    if (data.kind === "ready") onReady();
    if (data.kind === "failed") {
      console.error("The solver failed:", data.error);
      onMessage({ type: "failed" });
    }
    next();
  };
  worker.onerror = (e) => {
    console.error("The solver did not load:", e.message);
    failed = true;
    onLost();
  };
  worker.postMessage({ solverUrl: new URL("solver.js", document.baseURI).href });

  return {
    send: (payload) => {
      if (failed) return false;
      waiting.set((payload as Request).type, JSON.stringify(payload));
      if (!busy) next();
      return true;
    },
    close: () => worker.terminate(),
  };
}
