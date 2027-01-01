import { MOTORS, dropPerBall, inertiaOf, wheelWeight, withDrop, type Flywheel, type RapidFire } from "../rapidFire";
import ControlSlider from "./ControlSlider";

interface Props {
  rapidFire: RapidFire;
  onChange: (rapidFire: RapidFire) => void;
}

const RATE_HINT = "Optimal picks its arc and speed so that a fast burst scores the most. Use 1 for single shots.";
const RECOVERY_HINT = "After one ball, until the wheel has 90% of the lost speed back. The robot can measure it: see the Calibration tab.";

/** How fast it shoots. */
export function RateSlider({ rapidFire, onChange, hint = RATE_HINT }: Props & { hint?: string }) {
  return (
    <ControlSlider
      label="Balls per second" value={rapidFire.ballsPerSecond} min={1} max={30} step={1} precision={0} unit="/s"
      hint={hint}
      onChange={(ballsPerSecond) => onChange({ ...rapidFire, ballsPerSecond })}
    />
  );
}

/** The flywheel that has to keep up. */
export function FlywheelFields({ rapidFire, onChange, ballMass, isCalibrated, recoveryHint = RECOVERY_HINT }: Props & {
  ballMass: number;
  /** Then the wheel's efficiency comes from the calibration. */
  isCalibrated: boolean;
  recoveryHint?: string;
}) {
  const { flywheel } = rapidFire;
  const setWheel = (changes: Partial<Flywheel>) => onChange({ ...rapidFire, flywheel: { ...flywheel, ...changes } });

  return (
    <>
      <ControlSlider
        label="Recovery time" value={Math.round(flywheel.recovery * 1000)} min={20} max={500} step={5} precision={0} unit="ms"
        hint={recoveryHint}
        onChange={(milliseconds) => setWheel({ recovery: milliseconds / 1000 })}
      />
      <ControlSlider
        label="Speed one ball takes" value={dropPerBall(flywheel, ballMass) * 100} min={0.5} max={30} step={0.1} precision={1} unit="%"
        hint={flywheel.loss === 1 ? "Calculated from the ball's momentum. The robot can measure what it really is: see the Calibration tab." : `From its momentum alone it would be ${(dropPerBall({ ...flywheel, loss: 1 }, ballMass) * 100).toFixed(1)}%.`}
        onChange={(percent) => onChange({ ...rapidFire, flywheel: withDrop(flywheel, percent / 100, ballMass) })}
      />
      <label className="motor-field">
        Motor
        <select value={flywheel.motor} onChange={(e) => setWheel({ motor: e.target.value as Flywheel["motor"] })}>
          {MOTORS.map((motor) => <option key={motor.value} value={motor.value}>{motor.label}</option>)}
        </select>
      </label>
      <div className="motor-field">
        How many
        <div className="segmented compact" role="radiogroup" aria-label="How many motors turn the wheel">
          {[1, 2, 3, 4].map((count) => (
            <button key={count} role="radio" aria-checked={flywheel.motors === count} className="segment" onClick={() => setWheel({ motors: count })}>{count}</button>
          ))}
        </div>
      </div>
      <ControlSlider label="Motor turns per wheel turn" value={flywheel.gearRatio} min={0.4} max={4} step={0.01} unit=": 1" onChange={(gearRatio) => setWheel({ gearRatio })} />
      <ControlSlider
        label="Wheel radius" value={flywheel.wheelRadius} min={0.02} max={0.12} step={0.001} precision={4} unit="m"
        hint={`A ${((2 * flywheel.wheelRadius) / 0.0254).toFixed(1)} inch wheel`}
        onChange={(wheelRadius) => setWheel({ wheelRadius, inertia: inertiaOf(wheelWeight(flywheel), wheelRadius) })}
      />
      <ControlSlider
        label="Weight that spins" value={wheelWeight(flywheel)} min={0.5} max={10} step={0.1} precision={1} unit="kg"
        hint="The wheels and all else on their axle. A guess is fine. The heavier, the less speed one ball takes."
        onChange={(weight) => setWheel({ inertia: inertiaOf(weight, flywheel.wheelRadius) })}
      />
      <ControlSlider label="Supply limit" value={flywheel.supplyLimit} min={10} max={120} step={5} unit="A" onChange={(supplyLimit) => setWheel({ supplyLimit })} />
      <ControlSlider label="Stator limit" value={flywheel.statorLimit} min={10} max={240} step={5} unit="A" onChange={(statorLimit) => setWheel({ statorLimit })} />
      {isCalibrated ? (
        <p className="hint">Exit speed is {flywheel.efficiency.toFixed(2)} of the wheel's speed, from your calibration.</p>
      ) : (
        <ControlSlider label="Exit speed / wheel speed" value={flywheel.efficiency} min={0.3} max={1} step={0.01} unit="" onChange={(efficiency) => setWheel({ efficiency })} />
      )}
    </>
  );
}
