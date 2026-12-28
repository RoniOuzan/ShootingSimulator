import { MOTORS, dropPerBall, inertiaOf, wheelWeight, type Flywheel, type RapidFire } from "../rapidFire";
import ControlSlider from "./ControlSlider";

interface Props {
  rapidFire: RapidFire;
  onChange: (rapidFire: RapidFire) => void;
}

/** How fast it shoots. */
export function BurstSliders({ rapidFire, onChange }: Props) {
  return (
    <>
      <ControlSlider
        label="Balls per second" value={rapidFire.ballsPerSecond} min={1} max={30} step={1} precision={0} unit="/s"
        hint="Optimal picks its arc for this. The faster, the flatter, so the wheel can keep up. Use 1 for single shots."
        onChange={(ballsPerSecond) => onChange({ ...rapidFire, ballsPerSecond })}
      />
      <ControlSlider label="Balls in a burst" value={rapidFire.balls} min={5} max={100} step={5} precision={0} unit="" onChange={(balls) => onChange({ ...rapidFire, balls: Math.round(balls) })} />
    </>
  );
}

/** The flywheel that has to keep up. */
export function FlywheelFields({ rapidFire, onChange, ballMass, isCalibrated }: Props & {
  ballMass: number;
  /** Then the wheel's efficiency comes from the calibration. */
  isCalibrated: boolean;
}) {
  const { flywheel } = rapidFire;
  const setWheel = (changes: Partial<Flywheel>) => onChange({ ...rapidFire, flywheel: { ...flywheel, ...changes } });

  return (
    <>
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
        hint={`The wheels and all else on their axle. A guess is fine. Every ball takes ${(dropPerBall(flywheel, ballMass) * 100).toFixed(0)}% of its speed.`}
        onChange={(weight) => setWheel({ inertia: inertiaOf(weight, flywheel.wheelRadius) })}
      />
      <ControlSlider label="Supply limit" value={flywheel.supplyLimit} min={10} max={120} step={5} unit="A" onChange={(supplyLimit) => setWheel({ supplyLimit })} />
      <ControlSlider label="Stator limit" value={flywheel.statorLimit} min={10} max={240} step={5} unit="A" onChange={(statorLimit) => setWheel({ statorLimit })} />
      <ControlSlider
        label="Controller push" value={Math.round(flywheel.push * 100)} min={10} max={100} step={5} unit="%"
        hint="How much of that it really uses, as it eases off near its speed. On a robot, set it so the recovery time matches."
        onChange={(percent) => setWheel({ push: percent / 100 })}
      />
      {isCalibrated ? (
        <p className="hint">Exit speed is {flywheel.efficiency.toFixed(2)} of the wheel's speed, from your calibration.</p>
      ) : (
        <ControlSlider label="Exit speed / wheel speed" value={flywheel.efficiency} min={0.3} max={1} step={0.01} unit="" onChange={(efficiency) => setWheel({ efficiency })} />
      )}
    </>
  );
}
