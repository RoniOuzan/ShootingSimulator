import { liftFromSpin, liftValueOf, type AerodynamicParams, type HardwareLimits } from "../types";
import type { ExportMechanism } from "../surface/mechanismExport";
import { dropPerBall, withDrop, type RapidFire } from "../rapidFire";
import { efficiencyAt, realMechanism, recoveryOf, speedLostOf, type CalibrationResult, type Determination, type ShotRow } from "./calibration";
import type { ShooterRange } from "./shotPlan";

// What a calibration changes in the rest of the app.

export const round = (v: number, digits: number) => Number(v.toFixed(digits));
export const round3 = (v: number) => round(v, 3);
export const usable = (d: Determination) => d.status === "FITTED" || d.status === "LOOSE";

/** The export's calibration from this fit, rounded to what matters. */
export function toExportMechanism(result: CalibrationResult): ExportMechanism {
  return {
    ...realMechanism(result),
    hoodRef: round(result.eta.hoodRef, 2),
    efficiencyAtRef: round(result.eta.atRef, 5),
    efficiencyPerHoodDegree: round(result.eta.slope, 6),
    extraSpeed: round(result.extraSpeed.value, 3),
    minHood: round(result.minHood, 2),
    maxHood: round(result.maxHood, 2),
    source: {
      date: new Date().toISOString().slice(0, 10),
      shots: result.explainedShots,
      typicalMissCm: round(result.rms * 100, 1),
    },
  };
}

/** Same conversion, whenever and from however many shots it was made. */
export const sameConversion = (a: ExportMechanism, b: ExportMechanism) =>
  a.pitchAtZero === b.pitchAtZero && a.pitchPerHoodDegree === b.pitchPerHoodDegree && a.hoodRef === b.hoodRef
  && a.efficiencyAtRef === b.efficiencyAtRef && a.efficiencyPerHoodDegree === b.efficiencyPerHoodDegree
  && (a.extraSpeed ?? 0) === (b.extraSpeed ?? 0)
  && a.minHood === b.minHood && a.maxHood === b.maxHood;

/** More than this and something is wrong, m: balls of one setting usually land within 10 to 15 cm. */
export const POOR_AGREEMENT = 0.2;

/** No real ball has the most lift the solver looks for, or next to no drag: something else is wrong that this makes up for. */
const isStrange = ({ drag, lift }: CalibrationResult) =>
  (usable(lift) && lift.high != null && lift.value >= 0.99 * lift.high) || (usable(drag) && drag.value < 0.02);

export const isWrong = (result: CalibrationResult) => result.rms > POOR_AGREEMENT || isStrange(result);

/** Why this result can't be used on the robot, or null. */
export const cantExport = (result: CalibrationResult) =>
  result.explainedShots === 0 ? "No shot could be explained, so there is no efficiency to use."
    : result.mechanism.pitchPerHoodDegree === 0 ? "The hood-to-pitch line needs a non-zero slope."
    : toExportMechanism(result).efficiencyAtRef <= 0 ? "The fitted efficiency is not positive; check the shots."
    : null;

/** The drag and lift that the shots showed and the settings don't have yet. Nothing when the shape changed since the fit. */
export function flightChanges(result: CalibrationResult, aerodynamics: AerodynamicParams) {
  const changes: Partial<AerodynamicParams> = {};
  const names: string[] = [];
  if (result.shape !== aerodynamics.shape) return { changes, names };
  const drag = round3(result.drag.value), lift = round3(result.lift.value);
  if (usable(result.drag) && drag !== round3(aerodynamics.dragCoeff)) {
    changes.dragCoeff = drag;
    names.push(`drag ${drag}`);
  }
  if (usable(result.lift) && lift !== round3(liftValueOf(aerodynamics))) {
    const spins = liftFromSpin(result.shape);
    if (spins) changes.spinRPSPerMS = lift;
    else changes.liftCoeff = lift;
    names.push(`${spins ? "spin" : "lift coeff."} ${lift}`);
  }
  return { changes, names };
}

/** What the shooter can do, as the solver counts: the ball's real pitch and its exit speed. */
export function limitsOf(result: CalibrationResult, { minHood, maxHood, minWheel, maxWheel }: ShooterRange) {
  const { pitchAtZero, pitchPerHoodDegree } = realMechanism(result);
  const pitches = [minHood, maxHood].map((hood) => round(Math.max(0, Math.min(90, pitchAtZero + pitchPerHoodDegree * hood)), 1)).sort((a, b) => a - b);
  const exitSpeed = (wheel: number) => round(efficiencyAt(result, (result.minHood + result.maxHood) / 2, wheel) * wheel, 1);
  return { minAngle: pitches[0], maxAngle: pitches[1], minVel: exitSpeed(minWheel), maxVel: exitSpeed(maxWheel) } satisfies Partial<HardwareLimits>;
}

/** The flywheel as the robot measured it: how soon its speed is back and, in newer files, how much a ball takes. Null if it didn't. */
export function measuredWheel(rows: ShotRow[], rapidFire: RapidFire, ballMass: number, efficiency = rapidFire.flywheel.efficiency) {
  const recovery = recoveryOf(rows), lost = speedLostOf(rows);
  if (!recovery) return null;
  const flywheel = { ...rapidFire.flywheel, efficiency, recovery: Math.round(recovery.median) / 1000 };
  const measured: RapidFire = { ...rapidFire, flywheel: lost ? withDrop(flywheel, lost.median / 100, ballMass) : flywheel };
  const share = (wheel: RapidFire) => (dropPerBall(wheel.flywheel, ballMass) * 100).toFixed(1);
  const isUsed = measured.flywheel.recovery === round3(rapidFire.flywheel.recovery) && share(measured) === share(rapidFire);
  return { rapidFire: measured, isUsed, recovery, lost };
}
