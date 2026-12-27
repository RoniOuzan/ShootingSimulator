import { useCallback, useEffect, useRef, useState } from "react";
import { connectBrowserSolver } from "./browserSolver";
import { SOLVES_HERE, type Solver, type SolverHandlers } from "./solver";
import { connectSocketSolver } from "./socketSolver";

/** The connection to the solver. onMessage and onLost must stay the same function, or it reconnects. */
export function useSolver(onMessage: SolverHandlers["onMessage"], onLost: SolverHandlers["onLost"]) {
  const [isConnected, setIsConnected] = useState(false);
  const [isLost, setIsLost] = useState(false);
  const solver = useRef<Solver | null>(null);

  useEffect(() => {
    const handlers: SolverHandlers = {
      onReady: () => {
        setIsConnected(true);
        setIsLost(false);
      },
      onMessage,
      onLost: () => {
        setIsConnected(false);
        setIsLost(true);
        onLost();
      },
    };
    const connection = SOLVES_HERE ? connectBrowserSolver(handlers) : connectSocketSolver(handlers);
    solver.current = connection;
    return () => {
      connection.close();
      solver.current = null;
    };
  }, [onMessage, onLost]);

  const send = useCallback((payload: unknown) => solver.current?.send(payload) ?? false, []);
  return { isConnected, isLost, send };
}
