/** Where the solver's messages go. */
export interface SolverHandlers {
  onReady: () => void;
  onMessage: (message: any) => void;
  /** The solver is gone, or an answer will not come. */
  onLost: () => void;
}

export interface Solver {
  /** False when it was not sent, because the solver is not ready. */
  send: (payload: unknown) => boolean;
  close: () => void;
}

/** The phone version: a separate build ("npm run build:phone") that brings its own solver, so it needs no computer. */
export const SOLVES_HERE = import.meta.env.MODE === "phone";
