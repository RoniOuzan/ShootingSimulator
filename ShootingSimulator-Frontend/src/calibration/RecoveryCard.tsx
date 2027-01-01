import { dropPerBall, withDrop, type Flywheel, type RapidFire } from "../rapidFire";
import { ENOUGH_RECOVERIES, recoveryOf, speedLostOf, type ShotRow } from "./calibration";

interface Props {
  rows: ShotRow[];
  rapidFire: RapidFire;
  ballMass: number;
  onUse: (rapidFire: RapidFire) => void;
}

const percent = (share: number) => (share * 100).toFixed(1);
/** However many shots there are: how a ball pushes the wheel is not known exactly. */
const METHOD_ERROR = 0.1;

/** What the robot's shots say about the flywheel: how much speed a ball takes, and how soon it is back. */
export default function RecoveryCard({ rows, rapidFire, ballMass, onUse }: Props) {
  const recovery = recoveryOf(rows);
  // Older robot files don't have it
  const lost = speedLostOf(rows);
  if (!recovery) return null;

  const { flywheel } = rapidFire;
  const now = { recovery: Math.round(flywheel.recovery * 1000), lost: percent(dropPerBall(flywheel, ballMass)) };
  const measured = { recovery: Math.round(recovery.median), lost: lost && lost.median.toFixed(1) };
  const isUsed = measured.recovery === now.recovery && (!lost || measured.lost === now.lost);

  const use = () => {
    const timed: Flywheel = { ...flywheel, recovery: measured.recovery / 1000 };
    onUse({ ...rapidFire, flywheel: lost ? withDrop(timed, lost.median / 100, ballMass) : timed });
  };

  return (
    <section className="view-panel calib-panel calib-recovery">
      <header className="panel-header">
        <h3 className="panel-title">What a ball does to the wheel</h3>
        <span className="panel-sub">from {recovery.count === 1 ? "1 shot" : `${recovery.count} shots`}</span>
      </header>
      <div className="calib-stats">
        {lost && (
          <div className="stat">
            <span className="stat-label">Speed one ball takes</span>
            <span className="stat-value">
              {measured.lost}
              <small>%</small>
            </span>
            {lost.uncertainty != null && <span className="hint">give or take {Math.hypot(lost.uncertainty, METHOD_ERROR * lost.median).toFixed(1)}%</span>}
          </div>
        )}
        <div className="stat">
          <span className="stat-label">90% of it is back after</span>
          <span className="stat-value">
            {measured.recovery}
            <small>ms</small>
          </span>
          {recovery.uncertainty != null && <span className="hint">give or take {Math.max(1, Math.round(recovery.uncertainty))} ms</span>}
        </div>
      </div>
      {recovery.count < ENOUGH_RECOVERIES && (
        <p className="hint warn">One shot can be far off. Fire 10 or more, each at least a second after the last.</p>
      )}
      <div className="calib-actions">
        <button className="btn-secondary" disabled={isUsed} onClick={use}>{isUsed ? "Used in Settings" : "Use in Settings"}</button>
        <span className="hint">
          {isUsed ? "" : `Settings say ${lost ? `${now.lost}% and ` : ""}${now.recovery} ms now. `}Optimal and the Compare tab count on it.
        </span>
      </div>
    </section>
  );
}
