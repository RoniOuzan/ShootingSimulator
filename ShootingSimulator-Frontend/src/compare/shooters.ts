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

/** A shooter to add to the saved ones, with the first line that none of them has. */
export function newShooter(saved: Shooter[], parts: ShooterParts, name: string): Shooter {
  const line = LINES.findIndex((_, i) => i > 0 && !saved.some((shooter) => shooter.line === i));
  const { releaseHeight, hardware, flywheel, mechanism } = parts;
  return { releaseHeight, hardware, flywheel, mechanism, id: String(Date.now()), name, line };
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

/** Seconds of the recovery in which the ball is still on the wheel. No motor makes that shorter. */
const PUSHED = 0.016;

/** How hard the motors push the wheel for every bit of speed it is missing, with the same controller. */
const push = ({ motor, motors, gearRatio, inertia }: Flywheel) =>
  (motors * (MOTORS.find((m) => m.value === motor)?.stallTorque ?? 1) * gearRatio ** 2) / inertia;

/**
 * More motors or a lighter wheel bring the speed back sooner. Nobody can measure how much on a shooter that does not
 * exist, so it follows from what the recovery time was before, unless that is what was changed.
 */
export function withRecovery(before: Flywheel, after: Flywheel): Flywheel {
  if (after.recovery !== before.recovery) return after;
  return quicker(after, push(after) / push(before));
}

/** The same wheel, pushed this many times as hard for the speed it is missing. */
export const quicker = (wheel: Flywheel, times: number): Flywheel => ({
  ...wheel,
  recovery: PUSHED + Math.max(0, wheel.recovery - PUSHED) / times,
});

// --- The comparison ---

/** The best shot from one distance. Only the distance if there is none. */
export interface ComparePoint {
  distance: number;
  hitChance?: number | null;
  /** The same when the battery is weak: 9 V. */
  weakChance?: number | null;
  pitch?: number | null;
  speed?: number | null;
  /** How high the ball flies, in meters. */
  highest?: number | null;
  /** Seconds the wheel needs for it from standing still. */
  spinUp?: number | null;
}

export interface CompareResults {
  /** What it was solved for, as it was sent. */
  settings: string;
  /** In the order of the request. */
  shooters: ComparePoint[][];
}

/** From here a shot counts as a good one. */
export const GOOD = 0.9;
/** The solver also finds the best shot where the wheel is far too slow for it. */
const LEAST = 0.01;

/** Whether it scores from there at all. */
export const reaches = ({ hitChance }: ComparePoint) => (hitChance ?? 0) >= LEAST;

export interface Score {
  /** The share of balls that score, on average over all the distances. From where it can't reach, none do. */
  average: number;
  /** The same when the battery is weak. */
  weak: number;
  /** The longest stretch from which 9 of 10 balls score. */
  good: { from: number; to: number } | null;
  /** The fastest and the highest shot, from anywhere it can shoot, and the longest the wheel spins up for one. */
  fastest: number | null;
  highest: number | null;
  spinUp: number | null;
  /** The hood angles it shoots at. */
  pitch: { from: number; to: number } | null;
}

/** The share of balls that score, on average from the first distance to the last. */
export function averageOf(points: ComparePoint[], key: "hitChance" | "weakChance" = "hitChance") {
  if (points.length < 2) return points[0]?.[key] ?? 0;
  // The first and the last stand for half as much of the way as the others
  const sum = points.reduce((sum, p, i) => sum + (p[key] ?? 0) * (i === 0 || i === points.length - 1 ? 0.5 : 1), 0);
  return sum / (points.length - 1);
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

  const all = (key: "speed" | "highest" | "spinUp" | "pitch") => points.filter(reaches).map((p) => p[key]).filter((v) => v != null);
  const most = (key: "speed" | "highest" | "spinUp") => (all(key).length ? Math.max(...all(key)) : null);
  return {
    average: averageOf(points),
    weak: averageOf(points, "weakChance"),
    good,
    fastest: most("speed"),
    highest: most("highest"),
    spinUp: most("spinUp"),
    pitch: all("pitch").length ? { from: Math.min(...all("pitch")), to: Math.max(...all("pitch")) } : null,
  };
}
