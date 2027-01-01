import { isStanding, type CalibrationReply, type CalibrationResult, type Determination, type MeasuredAt, type Mechanism, type Mistake, type ParsedShot } from "./calibration";

/** More than this and something is wrong, m: balls of one setting usually land within 10 to 15 cm. */
const POOR_AGREEMENT = 0.2;

interface MistakeProps {
  suspicion: NonNullable<CalibrationReply["suspicion"]>;
  mechanism: Mechanism;
  measuredAt: MeasuredAt | null;
  onUndo: () => void;
}

function describe(mistake: Mistake, mechanism: Mechanism, measuredAt: MeasuredAt | null): { title: string; fix: string } {
  switch (mistake) {
    case "HEIGHT":
      return measuredAt === "FLOOR"
        ? { title: "It looks like you measured the landings at the target's height, not on the floor.", fix: "Change it to the target's height" }
        : { title: "It looks like you measured the landings on the floor, not at the target's height.", fix: "Change it to the floor" };
    case "METERS":
      return { title: "It looks like the landings are in meters, not in centimeters.", fix: "Make them centimeters" };
    case "LANDING_SIGN":
      return { title: "It looks like + and − of the landings are swapped. + is past the mark.", fix: "Swap + and −" };
    case "DRIVING_SIGN":
      return { title: "It looks like + and − of the driving speed are swapped. + is toward the mark.", fix: "Swap + and −" };
    case "HOOD_FROM_VERTICAL":
      return mechanism.pitchPerHoodDegree < 0
        ? { title: "It looks like the robot reports the pitch itself, not a hood angle from vertical.", fix: "Change hood angle to pitch" }
        : { title: "It looks like the hood angle is measured from vertical, so it isn't the pitch itself.", fix: "Change hood angle to pitch" };
    case "ONE_ROW_LOW":
      return { title: "It looks like every landing is one row too low: it belongs to the shot before.", fix: "Move them one row up" };
    case "ONE_ROW_HIGH":
      return { title: "It looks like every landing is one row too high: it belongs to the next shot.", fix: "Move them one row down" };
  }
}

/** Something that is wrong with all the shots, and one button to fix it. */
export function MistakeCard({ suspicion, mechanism, measuredAt, onUndo }: MistakeProps) {
  const { title, fix } = describe(suspicion.mistake, mechanism, measuredAt);
  const closer = suspicion.closer < 3 ? suspicion.closer.toFixed(1) : Math.round(suspicion.closer);
  return (
    <section className="view-panel calib-finding" role="alert">
      <h3>{title}</h3>
      <p>
        The shots agree {closer} times better that way. Don't use the values below before you have checked it. The button
        changes it and calibrates again.
      </p>
      <button className="calculate-btn" onClick={onUndo}>{fix}</button>
    </section>
  );
}

const list = (numbers: number[]) =>
  numbers.length === 1 ? `Shot ${numbers[0]} is` : `Shots ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]} are`;

const isFitted = (d: Determination) => d.status === "FITTED" || d.status === "LOOSE";
/** No real ball has the most lift the solver looks for, or next to no drag: something else is wrong that this makes up for. */
const isStrange = ({ drag, lift }: CalibrationResult) =>
  (isFitted(lift) && lift.high != null && lift.value >= 0.99 * lift.high) || (isFitted(drag) && drag.value < 0.02);

interface ShotNotesProps {
  result: CalibrationResult;
  shots: ParsedShot[];
  /** The number in the table of each shot. */
  numbers: number[];
  /** Where too few of the landings were measured, in words. */
  missingHeight: string;
  hasSuspicion: boolean;
}

/** Shots that were left out, or that don't agree. */
export function ShotNotes({ result, shots, numbers, missingHeight, hasSuspicion }: ShotNotesProps) {
  const leftOut = result.shots.flatMap((shot, i) => (shot.leftOut ? [i] : []));
  const off = leftOut.flatMap((i) => (result.shots[i].residual == null ? [] : [Math.abs(result.shots[i].residual!)]));
  const [least, most] = [Math.min(...off).toFixed(1), Math.max(...off).toFixed(1)];
  const driving = shots.flatMap((shot, i) => (isStanding(shot) ? [] : [i]));
  const noDrivingLeft = driving.length > 0 && driving.every((i) => result.shots[i].leftOut);
  if (hasSuspicion) return null;
  const { hoodOffset } = result;
  return (
    <>
      {(result.rms > POOR_AGREEMENT || isStrange(result)) && (
        <p className="calib-note-box">
          <b>{result.rms > POOR_AGREEMENT ? "The shots don't agree well." : "Something is probably wrong."}</b>{" "}
          {result.rms > POOR_AGREEMENT
            ? `They are typically ${(result.rms * 100).toFixed(0)} cm off. Look for the red ones under “Model off”.`
            : "The shots only fit with a drag or lift that no real projectile has."}{" "}
          Check where you measured the landings, the exit height{hoodOffset.status === "UNDETERMINED" ? ", the hood's angle" : ""} and
          the + and − signs.
        </p>
      )}
      {leftOut.length > 0 && (
        <p className="calib-note-box">
          <b>{list(leftOut.map((i) => numbers[i]))} left out.</b>{" "}
          {off.length === 0 ? "No speed lands it there." : `The other shots say ${off.length === 1 ? "it lands" : "they land"} ${least === most ? least : `${least} to ${most}`} m from there.`}{" "}
          {noDrivingLeft ? "Those are all your driving shots, so check the driving speed." : "Check what you wrote down. A ball that jammed can stay out."}
        </p>
      )}
      {hoodOffset.status === "UNDETERMINED" && hoodOffset.low == null && result.explainedShots > 0 && (
        <p className="calib-note-box">
          <b>The hood's real angle isn't checked.</b> If the ball leaves 3° off what the hood says, about half of the shots
          miss, and nothing here shows it. Measure about 6 shots {missingHeight} too.
        </p>
      )}
    </>
  );
}
