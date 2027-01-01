import type { Solver, SolverHandlers } from "./solver";

export type WorkerReply = { kind: "ready" } | { kind: "reply"; message: string } | { kind: "done" } | { kind: "failed"; error: string };

/**
 * Which worker solves what. A worker does one thing at a time, so the shot that follows a slider has its own: the
 * charts and the sweeps, which take seconds on a phone, never hold it up.
 */
const workerFor = (type: string) =>
  type === "quickShot" ? "shot" : ["sweep", "surface", "calibrate"].includes(type) ? "sweeps" : "charts";

/** The same solver, turned into JavaScript (the backend's web/WebSolver), in workers so the page stays smooth. */
export function connectBrowserSolver(handlers: SolverHandlers): Solver {
  const workers = new Map<string, Solver>([["shot", startWorker(handlers)]]);
  let comparer: Solver | undefined;

  return {
    send: (payload) => {
      const { type } = payload as Request;
      if (type === "compare") {
        comparer ??= startComparer(handlers);
        return comparer.send(payload);
      }
      const name = workerFor(type);
      let worker = workers.get(name);
      if (!worker) {
        worker = startWorker({ ...handlers, onReady: () => {} });
        workers.set(name, worker);
      }
      return worker.send(payload);
    },
    close: () => {
      workers.forEach((worker) => worker.close());
      comparer?.close();
    },
  };
}

interface Request {
  type: string;
}

interface CompareRequest extends Request {
  data: { settings: string; shooters: unknown[] };
}

/** Leaves one of the phone's cores for the page. */
const COMPARERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));

/**
 * The shooters of a comparison don't depend on each other, and there are many when changes are tried. So a few workers
 * share them, each taking every so many, and the parts are put together again. The PC's solver does the same by itself.
 */
function startComparer({ onMessage, onLost }: SolverHandlers): Solver {
  let request: CompareRequest | null = null;
  let parts: (unknown[] | null)[] = [];
  let progress: { progress: number; eta: number }[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const receive = (part: number, { type, data }: any) => {
    if (!request) return;
    if (type === "failed") {
      request = null;
      onMessage({ type });
    } else if (type === "progress") {
      progress[part] = data;
      const all = parts.map((_, i) => progress[i] ?? { progress: 0, eta: 0 });
      onMessage({ type, data: { progress: Math.floor(all.reduce((sum, p) => sum + p.progress, 0) / all.length), eta: Math.max(...all.map((p) => p.eta)) } });
    } else if (data.settings === request.data.settings) {
      parts[part] = data.shooters;
      if (parts.includes(null)) return;
      const shooters = request.data.shooters.map((_, i) => parts[i % parts.length]![Math.floor(i / parts.length)]);
      request = null;
      onMessage({ type, data: { settings: data.settings, shooters } });
    }
  };
  const workers = Array.from({ length: COMPARERS }, (_, part) => startWorker({ onReady: () => {}, onLost, onMessage: (message) => receive(part, message) }));

  return {
    send: (payload) => {
      request = payload as CompareRequest;
      const { type, data } = request;
      parts = Array(Math.min(workers.length, data.shooters.length)).fill(null);
      progress = [];
      return parts.every((_, part) => workers[part].send({ type, data: { ...data, shooters: data.shooters.filter((_, i) => i % parts.length === part) } }));
    },
    close: () => workers.forEach((worker) => worker.close()),
  };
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
