import type { RapidFire } from "../rapidFire";
import { ENOUGH_RECOVERIES, recoveryOf, type ShotRow } from "./calibration";

interface Props {
  rows: ShotRow[];
  rapidFire: RapidFire;
  onUse: (rapidFire: RapidFire) => void;
}

/** What the robot's shots say about the flywheel: how soon it is ready for the next ball. */
export default function RecoveryCard({ rows, rapidFire, onUse }: Props) {
  const recovery = recoveryOf(rows);
  if (!recovery) return null;

  const now = Math.round(rapidFire.flywheel.recovery * 1000);
  const measured = Math.round(recovery.median);
  return (
    <section className="view-panel calib-panel calib-recovery">
      <header className="panel-header">
        <h3 className="panel-title">Wheel recovery</h3>
        <span className="panel-sub">from {recovery.count === 1 ? "1 shot" : `${recovery.count} shots`}</span>
      </header>
      <div className="stat">
        <span className="stat-label">90% of the lost speed is back after</span>
        <span className="stat-value">
          {measured}
          <small>ms</small>
        </span>
        {recovery.uncertainty != null && <span className="hint">give or take {Math.max(1, Math.round(recovery.uncertainty))} ms</span>}
      </div>
      {recovery.count < ENOUGH_RECOVERIES && (
        <p className="hint warn">One shot can be 25 ms off. Fire 10 or more, each at least a second after the last.</p>
      )}
      <div className="calib-actions">
        <button
          className="btn-secondary"
          disabled={measured === now}
          onClick={() => onUse({ ...rapidFire, flywheel: { ...rapidFire.flywheel, recovery: measured / 1000 } })}
        >
          {measured === now ? "Used in Settings" : "Use in Settings"}
        </button>
        <span className="hint">{measured === now ? "Optimal picks its shot with it." : `Settings say ${now} ms now. Optimal picks its shot with it.`}</span>
      </div>
    </section>
  );
}
