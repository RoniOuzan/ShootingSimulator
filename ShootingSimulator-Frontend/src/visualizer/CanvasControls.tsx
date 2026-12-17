import { Recenter } from "../components/Icons";

/** Interaction hints and the reset-view button shown above the trajectory canvas. */
export default function CanvasControls({ onReset }: { onReset: () => void }) {
  return (
    <div className="header-actions">
      <div className="hint-keys" aria-hidden="true">
        <span><span className="kbd">Scroll</span> zoom</span>
        <span><span className="kbd">Drag</span> pan or move markers</span>
      </div>
      <button className="btn-secondary" onClick={onReset} title="Reset zoom and pan">
        <Recenter size={14} /> Reset view
      </button>
    </div>
  );
}
