import type { HardwareLimits } from "../types";
import type { ErrorEstimate, ShooterErrors } from "./calibration";

interface Props {
  errors: ShooterErrors | null;
  hardware: HardwareLimits;
  onUse: (values: Partial<HardwareLimits>) => void;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const show = (v: number) => round2(v).toFixed(2);

interface StatProps {
  label: string;
  estimate: ErrorEstimate;
  unit: string;
  /** The most the solver looks for: an estimate up to there says nothing at all. */
  most: number;
  /** What to do when it is not known. */
  more: string;
}

function ErrorStat({ label, estimate, unit, most, more }: StatProps) {
  const { value, low, high, isKnown } = estimate;
  const hasNumber = isKnown || high < most;
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {isKnown ? show(value) : hasNumber ? `< ${show(high)}` : "?"}
        {hasNumber && <small className={unit === "°" ? "degree" : undefined}>{unit}</small>}
      </span>
      <span className="hint">{isKnown ? `most likely ${show(low)} to ${show(high)}` : more}</span>
    </div>
  );
}

/** How exact the shooter is, from how far apart the balls of one setting landed. */
export default function ErrorsCard({ errors, hardware, onUse }: Props) {
  const measured: Partial<HardwareLimits> = {};
  if (errors?.pitch.isKnown) measured.angleError = Math.max(0.01, round2(errors.pitch.value));
  if (errors?.speed.isKnown) measured.velocityError = Math.max(0.01, round2(errors.speed.value));
  const isKnown = Object.keys(measured).length > 0;
  const isUsed = isKnown && (Object.keys(measured) as (keyof typeof measured)[]).every((key) => measured[key] === hardware[key]);

  return (
    <section className="view-panel calib-panel calib-errors">
      <header className="panel-header">
        <h3 className="panel-title">How exact it shoots</h3>
        <span className="panel-sub">{errors ? `from ${errors.shots} shots fired more than once with the same setting` : "not measured yet"}</span>
      </header>
      {errors ? (
        <>
          <div className="calib-stats">
            <ErrorStat label="Pitch error" estimate={errors.pitch} unit="°" most={1.49} more="fire 20 more with one setting, as steep as you can" />
            <ErrorStat label="Velocity error at 8 m/s" estimate={errors.speed} unit="m/s" most={0.79} more="fire 20 more with one setting, at a pitch near 50°" />
          </div>
          {isKnown && (
            <div className="calib-actions">
              <button className="btn-secondary" disabled={isUsed} onClick={() => onUse(measured)}>
                {isUsed ? "Used in Settings" : "Use as the expected error"}
              </button>
              <span className="hint">Settings say {hardware.angleError}° and {hardware.velocityError} m/s{isUsed ? "." : " now."}</span>
            </div>
          )}
        </>
      ) : (
        <p className="hint">
          Fire 20 shots with one setting at a pitch near 50° and 20 with one as steep as you can. How far apart they land shows
          the pitch and velocity error that Optimal and the robot should expect.
        </p>
      )}
    </section>
  );
}
