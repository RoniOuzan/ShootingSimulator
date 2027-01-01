import { hasLanding, newRowId, type ShotRow } from "./calibration";
import type { PlannedShot } from "./shotPlan";

// The shots of the step-by-step calibration. They are rows of the same table, so "All details" shows them too, but
// where they landed is measured from the shooter: nobody can mix up + and − or cm and m that way.

const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));
const meters = (value: number) => String(Number(value.toFixed(3)));

export const isDrivingShot = (row: ShotRow) => row.onTape != null;

export const rowsFor = (shots: PlannedShot[], firstNumber: number): ShotRow[] =>
  shots.map((shot, i) => ({
    id: newRowId(),
    step: firstNumber + i,
    distance: "",
    radialVelocity: String(shot.radialVelocity),
    hood: String(shot.hood),
    wheelSpeed: String(shot.wheelSpeed),
    missCm: "",
    landedAt: shot.at,
    ...(shot.radialVelocity !== 0 && { onTape: { left: "", landed: "" } }),
  }));

/** How far from the shooter it was measured, as typed. */
export function landingOf(row: ShotRow): string {
  if (!hasLanding(row)) return row.distance;
  const miss = Number(row.missCm);
  return miss === 0 ? row.distance : meters(Number(row.distance) + miss / 100);
}

/** A phone may type a comma for the decimal point. */
const typed = (text: string) => text.replace(",", ".").trim();

export function withLanding(row: ShotRow, text: string): ShotRow {
  const distance = typed(text);
  return { ...row, distance, missCm: isNumber(distance) ? "0" : "" };
}

/** Where on the tape the ball left the driving robot, and where it landed. */
export function withTape(row: ShotRow, change: Partial<NonNullable<ShotRow["onTape"]>>): ShotRow {
  const before = row.onTape ?? { left: "", landed: "" };
  const onTape = { left: typed(change.left ?? before.left), landed: typed(change.landed ?? before.landed) };
  const flown = isNumber(onTape.left) && isNumber(onTape.landed) ? Number(onTape.landed) - Number(onTape.left) : NaN;
  return { ...row, onTape, distance: flown > 0 ? meters(flown) : "", missCm: flown > 0 ? "0" : "" };
}

/** Nobody reads these off a tape from the shooter: centimeters, or a slip of the finger. */
const SHORTEST = 0.2, LONGEST = 30;
export function isOdd(row: ShotRow) {
  const text = isDrivingShot(row) ? row.distance : landingOf(row);
  if (row.onTape && isNumber(row.onTape.left) && isNumber(row.onTape.landed) && text === "") return true;
  return text !== "" && !(Number(text) >= SHORTEST && Number(text) <= LONGEST);
}

/** How different a shot in the robot's log may be from the one in the list to be the same one. */
const SAME = { hood: 2.5, wheel: 0.08, driving: 0.9 };

/** The listed shots with the hood and wheel speed that the robot measured. Of a shot that was fired again, the last one. */
export function withLog(rows: ShotRow[], logged: ShotRow[]): { rows: ShotRow[]; matched: number } {
  const pairs = rows.flatMap((row, r) => logged.flatMap((log, l) => {
    const off = [
      (Number(log.hood) - Number(row.hood)) / SAME.hood,
      (Number(log.wheelSpeed) / Number(row.wheelSpeed) - 1) / SAME.wheel,
      (Number(log.radialVelocity) - Number(row.radialVelocity)) / SAME.driving,
    ];
    if (off.some((each) => !(Math.abs(each) <= 1))) return [];
    return [{ r, l, off: off.reduce((sum, each) => sum + each * each, 0) }];
  }));
  // The list asks for some settings more than once: those go in the order they were fired
  const isAgain = (l: number) => logged.slice(l + 1).some((later) => Math.abs(Number(later.hood) - Number(logged[l].hood)) < 0.5
    && Math.abs(Number(later.wheelSpeed) / Number(logged[l].wheelSpeed) - 1) < 0.02
    && Math.abs(Number(later.radialVelocity) - Number(logged[l].radialVelocity)) < 0.5);
  pairs.sort((a, b) => Number(isAgain(a.l)) - Number(isAgain(b.l)) || a.off - b.off);
  const found = new Map<number, ShotRow>();
  const taken = new Set<number>();
  for (const { r, l } of pairs) {
    if (found.has(r) || taken.has(l)) continue;
    found.set(r, logged[l]);
    taken.add(l);
  }
  return {
    matched: found.size,
    rows: rows.map((row, r) => {
      const log = found.get(r);
      if (!log) return row;
      const { hood, wheelSpeed, robotShot, recoveryMs, speedLostPercent } = log;
      return { ...row, hood, wheelSpeed, robotShot, recoveryMs, speedLostPercent, ...(isDrivingShot(row) && { radialVelocity: log.radialVelocity }) };
    }),
  };
}
