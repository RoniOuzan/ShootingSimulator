import DistanceSlider from "../components/DistanceSlider";
import { Lock, Unlock } from "../components/Icons";
import { parseVelocityVector, type Trajectory } from "../types";

interface SidebarProps {
  bestTrajectory: Trajectory | null;
  status?: "offline" | "solving" | "ready";
  amountOfTrajectories: number;
  /** What the candidate count refers to, e.g. "candidate paths". */
  candidateNoun?: string;
  initialX: number;
  setInitialX: (val: number) => void;
  isLockedY: boolean;
  setIsLockedY: (val: boolean) => void;
  isLockedOriginX: boolean;
  setIsLockedOriginX: (val: boolean) => void;
  isLockedOriginY: boolean;
  setIsLockedOriginY: (val: boolean) => void;
}

function LockToggle({ name, axis, locked, onToggle }: { name: string; axis: string; locked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="lock-toggle"
      aria-pressed={locked}
      onClick={onToggle}
      title={locked ? `Unlock ${name} ${axis}` : `Lock ${name} ${axis} so dragging can't move it`}
    >
      {locked ? <Lock size={14} /> : <Unlock size={14} />}
      <span>
        <span className="lock-name">{name}</span> {axis}
      </span>
    </button>
  );
}

/** Never rounds up to a sure 100%. */
function formatChance(chance: number) {
  const percent = chance * 100;
  return percent > 99.99 ? ">99.99" : percent.toFixed(2);
}

export default function TrajectorySidebar({
  bestTrajectory, status = "ready", amountOfTrajectories, candidateNoun = "candidate paths", initialX, setInitialX, isLockedY, setIsLockedY,
  isLockedOriginX, setIsLockedOriginX, isLockedOriginY, setIsLockedOriginY
}: SidebarProps) {
  const tolerance = bestTrajectory?.tolerance;
  const parsedVelocity = parseVelocityVector(bestTrajectory?.initialShootingVelocity);

  return (
    <aside className="tab-sidebar" aria-label="Shot details">
      <div className={`readout ${bestTrajectory ? "" : status === "ready" ? "empty" : "pending"}`} aria-live="polite">
        <p className="readout-label">Best shot</p>
        {bestTrajectory ? (
          <>
            <div className="readout-grid">
              <div className="stat">
                <span className="stat-label">Pitch</span>
                <span className="stat-value">
                  {parsedVelocity.angle.toFixed(2)}
                  <small className="degree">°</small>
                </span>
              </div>
              <div className="stat">
                <span className="stat-label">Exit velocity</span>
                <span className="stat-value">
                  {parsedVelocity.velocity.toFixed(2)}
                  <small>m/s</small>
                </span>
              </div>
              {bestTrajectory.hitChance != null && (
                <div className="stat chance" title="How often this shot goes in if pitch and velocity are each off by the expected mechanism error (one standard deviation), and the balls come as fast as the rate of fire in Settings">
                  <span className="stat-label">Chance to score</span>
                  <span className="stat-value">
                    {formatChance(bestTrajectory.hitChance)}
                    <small>%</small>
                  </span>
                </div>
              )}
            </div>
            <div className="readout-foot">
              Chosen from {amountOfTrajectories} {candidateNoun}
            </div>
          </>
        ) : (
          <div className="readout-empty">
            {status === "offline"
              ? "Waiting for the solver to connect."
              : status === "solving"
                ? "Solving…"
                : "No shot reaches the target inside the shooter limits. Try moving closer, or a wider pitch or velocity range."}
          </div>
        )}
      </div>

      {tolerance && (
        <div className="tab-config-card">
          <h3>Error window around the best shot</h3>
          <div className="tol-table">
            <span className="k">Velocity</span>
            <span className="v plus">+{tolerance.velocityPositive.toFixed(2)}</span>
            <span className="v minus">−{tolerance.velocityNegative.toFixed(2)} m/s</span>
            <span className="k">Pitch</span>
            <span className="v plus">+{tolerance.anglePositive.toFixed(2)}</span>
            <span className="v minus">−{tolerance.angleNegative.toFixed(2)}°</span>
            <span className="k">Ellipse tilt</span>
            <span className="v neutral" />
            <span className="v neutral">{tolerance.ellipseAngle.toFixed(2)}°</span>
          </div>
        </div>
      )}

      <div className="tab-config-card distance-card">
        <h3>Shooter distance</h3>
        <DistanceSlider
          initialX={initialX}
          setInitialX={setInitialX}
          disabled={isLockedOriginX}
          hint={isLockedOriginX ? "Unlock the shooter's distance below to change it" : "Or drag the shooter on the field"}
        />
      </div>

      <div className="tab-config-card">
        <h3>Lock while dragging</h3>
        <div className="lock-row">
          <LockToggle name="Target" axis="height" locked={isLockedY} onToggle={() => setIsLockedY(!isLockedY)} />
          <LockToggle name="Shooter" axis="distance" locked={isLockedOriginX} onToggle={() => setIsLockedOriginX(!isLockedOriginX)} />
          <LockToggle name="Shooter" axis="height" locked={isLockedOriginY} onToggle={() => setIsLockedOriginY(!isLockedOriginY)} />
        </div>
      </div>
    </aside>
  );
}
