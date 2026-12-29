import type { Solver, SolverHandlers } from "./solver";

export type WorkerReply = { kind: "ready" } | { kind: "reply"; message: string } | { kind: "done" } | { kind: "failed"; error: string };

/**
 * Which worker solves what. A worker does one thing at a time, so the shot that follows a slider has its own: the
 * charts and the sweeps, which take seconds on a phone, never hold it up.
 */
const workerFor = (type: string) =>
  type === "quickShot" ? "shot" : ["sweep", "surface", "calibrate", "compare"].includes(type) ? "sweeps" : "charts";

/** The same solver, turned into JavaScript (the backend's web/WebSolver), in workers so the page stays smooth. */
export function connectBrowserSolver(handlers: SolverHandlers): Solver {
  const workers = new Map<string, Solver>([["shot", startWorker(handlers)]]);

  return {
    send: (payload) => {
      const name = workerFor((payload as Request).type);
      let worker = workers.get(name);
      if (!worker) {
        worker = startWorker({ ...handlers, onReady: () => {} });
        workers.set(name, worker);
      }
      return worker.send(payload);
    },
    close: () => workers.forEach((worker) => worker.close()),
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
