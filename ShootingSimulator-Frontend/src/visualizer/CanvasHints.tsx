/** How to use the trajectory canvas, shown above it: the keys on a wide screen, and the fingers on a phone. */
export default function CanvasHints() {
  return (
    <div className="header-actions">
      <div className="hint-keys" aria-hidden="true">
        <span><span className="kbd">Scroll</span> zoom</span>
        <span><span className="kbd">Drag</span> pan or move markers</span>
      </div>
      <TouchHint />
    </div>
  );
}

export function TouchHint({ canMoveTarget = true }: { canMoveTarget?: boolean }) {
  return (
    <span className="hint touch-hint">
      {canMoveTarget ? "Drag the dots to move them." : "Drag the blue dot to change the distance."} Zoom with two fingers.
    </span>
  );
}
