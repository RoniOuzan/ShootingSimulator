import type { ReactNode } from "react";

/** Shown over a result that was made with other settings than the ones now selected. */
export default function StaleNote({ children }: { children: ReactNode }) {
  return (
    <p className="stale-note" role="status">
      <strong>Settings changed since.</strong> {children}
    </p>
  );
}
