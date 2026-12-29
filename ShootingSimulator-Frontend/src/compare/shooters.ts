import { DEFAULT_CONFIG } from "../defaultConfig";
import { MOTORS, completeRapidFire, type Flywheel } from "../rapidFire";
import type { ExportMechanism } from "../surface/mechanismExport";
import type { HardwareLimits, SharedConfig } from "../types";

/** Everything in the settings that belongs to the shooter. The target, the projectile and the rate of fire are the same for all. */
export interface ShooterParts {
  /** Meters. */
  releaseHeight: number;
  hardware: HardwareLimits;
  flywheel: Flywheel;
  /** Its calibration for the robot export. */
  mechanism: ExportMechanism | null;
}

export interface Shooter extends ShooterParts {
  id: string;
  name: string;
  /** Index in LINES. It keeps it when another one is deleted. */
  line: number;
}

/** What the shooter in the settings is called in a comparison. */
export const IN_SETTINGS = "settings";

/** How each one is drawn. Red and green look the same to some people, so not every line is a full one. The first is for the settings. */
export const LINES = [
  { color: "#f5d409", dash: "7 4" },
  { color: "#6ea8fe" },
  { color: "#f0a04b" },
  { color: "#5fcf8a" },
  { color: "#ef6a5e", dash: "2 4" },
  { color: "#c9c7bd", dash: "10 4 2 4" },
] as const satisfies { color: string; dash?: string }[];

export const lineOf = (index: number): { color: string; dash?: string } => LINES[index] ?? LINES[1];
/** More lines than this can't be told apart. */
export const MOST_SHOOTERS = LINES.length - 1;

export const shooterInSettings = (config: SharedConfig, mechanism: ExportMechanism | null): ShooterParts => ({
  releaseHeight: config.origin.initialY,
  hardware: config.hardware,
  flywheel: config.rapidFire.flywheel,
  mechanism,
});

/** With the defaults for anything an older version did not save. */
export const completeShooter = (saved: Shooter): Shooter => ({
  ...saved,
  hardware: { ...DEFAULT_CONFIG.hardware, ...saved.hardware },
  flywheel: completeRapidFire({ flywheel: saved.flywheel }).flywheel,
});

/** Only the values this version has: the settings may still hold some of an older one. */
function haveSameValues<T extends object>(defaults: T, a: T, b: T) {
  return (Object.keys(defaults) as (keyof T)[]).every((key) => a[key] === b[key]);
}

/** Whether they shoot the same. The calibration does not matter for that. */
export const isSameShooter = (a: ShooterParts, b: ShooterParts) =>
  a.releaseHeight === b.releaseHeight &&
  haveSameValues(DEFAULT_CONFIG.hardware, a.hardware, b.hardware) &&
  haveSameValues(DEFAULT_CONFIG.rapidFire.flywheel, a.flywheel, b.flywheel);

const short = (v: number) => String(+v.toFixed(2));

/** What it is, in one line. */
export function summaryOf({ releaseHeight, hardware, flywheel }: ShooterParts) {
  const motor = MOTORS.find((m) => m.value === flywheel.motor)?.label ?? flywheel.motor;
  const pitch = hardware.minAngle === hardware.maxAngle ? `fixed ${short(hardware.minAngle)}°` : `${short(hardware.minAngle)}–${short(hardware.maxAngle)}°`;
  return `${short(releaseHeight)} m high · ${pitch} · ${flywheel.motors} × ${motor}`;
}

// --- Changing the flywheel of a shooter that was never built ---

/** Seconds until the middle of the push that a ball gets from the wheel. No motor makes that shorter. */
const PUSHED = 0.01;

/** How hard the motors push the wheel for every bit of speed it is missing, with the same controller. */
const push = ({ motor, motors, gearRatio, inertia }: Flywheel) =>
  (motors * (MOTORS.find((m) => m.value === motor)?.stallTorque ?? 1) * gearRatio ** 2) / inertia;

/**
 * More motors or a lighter wheel bring the speed back sooner. Nobody can measure how much on a shooter that does not
 * exist, so it follows from what the recovery time was before, unless that is what was changed.
 */
export function withRecovery(before: Flywheel, after: Flywheel): Flywheel {
  if (after.recovery !== before.recovery) return after;
  return { ...after, recovery: PUSHED + (Math.max(0, before.recovery - PUSHED) * push(before)) / push(after) };
}

// --- The comparison ---

/** The best shot from one distance. Only the distance if there is none. */
export interface ComparePoint {
  distance: number;
  hitChance?: number | null;
  pitch?: number | null;
  speed?: number | null;
  /** How high the ball flies, in meters. */
  highest?: number | null;
}

export interface CompareResults {
  /** What it was solved for, as it was sent. */
  settings: string;
  /** In the order of the request. */
  shooters: ComparePoint[][];
}

/** From here a shot counts as a good one. */
export const GOOD = 0.9;

export interface Score {
  /** The share of balls that score, on average over all the distances. From where it can't reach, none do. */
  average: number;
  /** The longest stretch from which 9 of 10 balls score. */
  good: { from: number; to: number } | null;
  /** The fastest and the highest shot, from anywhere it can shoot. */
  fastest: number | null;
  highest: number | null;
}

export function scoreOf(points: ComparePoint[]): Score {
  const chance = (p: ComparePoint) => p.hitChance ?? 0;
  let good: Score["good"] = null;
  let from: number | null = null;
  points.forEach((point, i) => {
    if (chance(point) < GOOD) {
      from = null;
      return;
    }
    const before = points[i - 1];
    // Between two distances it crosses the line somewhere: from no shot at all, not before this one
    from ??= before?.hitChance != null
      ? before.distance + ((point.distance - before.distance) * (GOOD - before.hitChance)) / (chance(point) - before.hitChance)
      : point.distance;
    const after = points[i + 1];
    const to = after?.hitChance != null && after.hitChance < GOOD
      ? point.distance + ((after.distance - point.distance) * (chance(point) - GOOD)) / (chance(point) - after.hitChance)
      : point.distance;
    if (!good || to - from > good.to - good.from) good = { from, to };
  });

  const most = (key: "speed" | "highest") => {
    const values = points.map((p) => p[key]).filter((v) => v != null);
    return values.length ? Math.max(...values) : null;
  };
  return {
    average: points.reduce((sum, p) => sum + chance(p), 0) / Math.max(1, points.length),
    good,
    fastest: most("speed"),
    highest: most("highest"),
  };
}
