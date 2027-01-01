import type { ProjectileShape } from "../types";

// Types and helpers for the Calibration tab. The request and reply mirror the backend's CalibratePacket and
// Calibrator.CalibrationResult; field names must match the Java names exactly.

/** One shot as typed into the table. Kept as text so a half-typed number is not lost. */
export interface ShotRow {
  id: string;
  distance: string;
  radialVelocity: string;
  hood: string;
  wheelSpeed: string;
  /** Where the ball crossed the measurement height, relative to the mark: + long, − short (cm). */
  missCm: string;
  /** Where this landing was measured, if not where most of them were. */
  landedAt?: MeasuredAt;
  /** Its number in the list of the step-by-step calibration. */
  step?: number;
  /** Of a shot while driving in that list: where on the tape the ball left and landed (m), as typed. */
  onTape?: { left: string; landed: string };
  /** The number and time the robot logged this shot with, to find it in the notes of where the shots landed. */
  robotShot?: { number: string; time: string };
  /** How long the wheel took to get 90% of its speed back (ms), if the robot saw it. */
  recoveryMs?: number;
  /** The share of the wheel's speed the ball took (%), if the robot saw it. */
  speedLostPercent?: number;
}

export const SHOT_FIELDS = ["distance", "radialVelocity", "hood", "wheelSpeed", "missCm"] as const;
export type ShotField = (typeof SHOT_FIELDS)[number];

export interface ParsedShot {
  distance: number;
  radialVelocity: number;
  hood: number;
  wheelSpeed: number;
  miss: number; // m
  landingHeight: number; // m
}

/** pitch = pitchAtZero + pitchPerHoodDegree × hood */
export interface Mechanism {
  pitchAtZero: number;
  pitchPerHoodDegree: number;
}

export const MECHANISM_PRESETS: { id: string; label: string; mechanism: Mechanism | null }[] = [
  { id: "pivot", label: "Pivot: reports the pitch", mechanism: { pitchAtZero: 0, pitchPerHoodDegree: 1 } },
  { id: "hood", label: "Hood from vertical (90 − hood)", mechanism: { pitchAtZero: 90, pitchPerHoodDegree: -1 } },
  { id: "custom", label: "Custom line", mechanism: null },
];

export type MeasuredAt = "TARGET" | "FLOOR";
export const otherHeight = (at: MeasuredAt): MeasuredAt => (at === "TARGET" ? "FLOOR" : "TARGET");
/** As the solver: fewer shots at one of the heights don't show the hood's angle. */
export const ENOUGH_AT_EACH_HEIGHT = 4;

export type Status = "KEPT" | "FITTED" | "LOOSE" | "UNDETERMINED";

export interface Determination {
  value: number;
  status: Status;
  low: number | null;
  high: number | null;
}

export interface ShotResult {
  pitch: number;
  exitSpeed: number | null;
  eta: number | null;
  predictedMiss: number | null;
  residual: number | null;
  /** It landed too far from where all the others say, so it was not used. */
  leftOut: boolean;
}

/** One standard deviation. low to high holds the real error 8 times out of 10; if it is not known, only that it is below high. */
export interface ErrorEstimate {
  value: number;
  low: number;
  high: number;
  isKnown: boolean;
}

/** How much the balls of one and the same setting differ. */
export interface ShooterErrors {
  /** Degrees. */
  pitch: ErrorEstimate;
  /** m/s, for a shot of 8 m/s. */
  speed: ErrorEstimate;
  /** How many shots had another one with the same setting. */
  shots: number;
}

export interface CalibrationResult {
  drag: Determination;
  /** The lift is the spin (rps per m/s) for a BALL, otherwise the lift coefficient. */
  lift: Determination;
  /** How many degrees steeper the ball leaves than the hood says. UNDETERMINED without a range: not measured at two heights. */
  hoodOffset: Determination;
  /** The shape this was fitted for. */
  shape: ProjectileShape;
  /** The hood-to-pitch line that was asked for: what the hood says, without hoodOffset. */
  mechanism: Mechanism;
  eta: { hoodRef: number; atRef: number; slope: number };
  /** The ball leaves at eta(hood) × wheel + this (m/s): not 0 when the efficiency changes with wheel speed. */
  extraSpeed: Determination;
  /** Of the shots that were used. */
  minHood: number;
  maxHood: number;
  minWheel: number;
  maxWheel: number;
  rms: number;
  explainedShots: number;
  shots: ShotResult[];
  /** Null when too few shots were fired with the same setting. */
  errors: ShooterErrors | null;
}

/** What is wrong with all the shots at once. */
export type Mistake = "HEIGHT" | "METERS" | "LANDING_SIGN" | "DRIVING_SIGN" | "HOOD_FROM_VERTICAL" | "ONE_ROW_LOW" | "ONE_ROW_HIGH";

export interface CalibrationReply {
  result: CalibrationResult | null;
  /** The shots agree this many times better with this mistake undone. */
  suspicion: { mistake: Mistake; closer: number } | null;
  error: string | null;
}

let nextId = 0;
export const newRowId = () => `${Date.now().toString(36)}-${(nextId++).toString(36)}`;

export const emptyRow = (): ShotRow => ({
  id: newRowId(),
  distance: "",
  radialVelocity: "0",
  hood: "",
  wheelSpeed: "",
  missCm: "",
});

const toNumber = (text: string) => (text.trim() === "" ? NaN : Number(text));

/** Below this driving speed (m/s) the robot is standing: a logged speed is never exactly 0. */
const STANDING_SPEED = 0.1;
export const isStanding = (shot: ParsedShot) => Math.abs(shot.radialVelocity) < STANDING_SPEED;

export interface ParsedShots {
  shots: ParsedShot[];
  /** The table row each shot came from. */
  rowIds: string[];
  /** How many rows are left out because their landing is not filled in. */
  withoutLanding: number;
  problem: string | null;
}

export const hasLanding = (row: ShotRow) => row.missCm.trim() !== "";

/**
 * The shots as numbers, or the first problem found. Rows without a landing are left out.
 *
 * @param measuredAt where the landings were measured of rows that don't say so themselves
 */
export function parseShots(rows: ShotRow[], measuredAt: MeasuredAt | null, heights: Record<MeasuredAt, number>): ParsedShots {
  const shots: ParsedShot[] = [];
  const rowIds: string[] = [];
  const failed = (problem: string): ParsedShots => ({ shots: [], rowIds: [], withoutLanding: 0, problem });

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!hasLanding(r)) continue;
    const values = SHOT_FIELDS.map((f) => toNumber(r[f]));
    if (values.some((v) => !Number.isFinite(v))) {
      return failed(`Shot ${i + 1} has an empty or non-numeric cell.`);
    }
    const [distance, radialVelocity, hood, wheelSpeed, missCm] = values;
    if (distance <= 0 || wheelSpeed <= 0) {
      return failed(`Shot ${i + 1} needs a positive distance and wheel speed.`);
    }
    const at = r.landedAt ?? measuredAt;
    if (at == null) return failed("Choose where you measured the landings: on the floor or at the target's height.");
    shots.push({ distance, radialVelocity, hood, wheelSpeed, miss: missCm / 100, landingHeight: heights[at] });
    rowIds.push(r.id);
  }
  if (shots.length === 0) return failed(rows.length === 0 ? "Add at least one shot." : "Fill in where the shots landed.");
  return { shots, rowIds, withoutLanding: rows.length - shots.length, problem: null };
}

/** The columns of a CSV file with a header: what the robot's ShotLogger writes (shotLoggerExport.ts) and toCsv copies. */
const CSV_COLUMNS = {
  shot: "shot", time: "time",
  distance: "distance_m", radialVelocity: "radial_velocity_mps", hood: "hood_deg", wheelSpeed: "wheel_speed_mps", recovery: "recovery_ms", speedLost: "speed_lost_percent", missCm: "miss_cm", landedAt: "measured_at",
} as const;
type CsvColumn = keyof typeof CSV_COLUMNS;

const isNumber = (text: string) => text !== "" && Number.isFinite(Number(text));

/**
 * Reads shots from text. With a header, as in the robot's file, columns go by name and the landing may still be
 * empty. Without one, each line is distance, radial velocity, hood, wheel speed, miss (cm), separated by commas, tabs
 * or semicolons.
 */
export function parseCsv(text: string): { rows: ShotRow[]; skipped: number } {
  const rows: ShotRow[] = [];
  let skipped = 0;
  let header: { names: string[]; separator: string } | null = null;

  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (line.replace(/[,;\s]/g, "") === "") continue;

    if (line.includes(CSV_COLUMNS.distance) && line.includes(CSV_COLUMNS.wheelSpeed)) {
      const separator = [";", "\t"].find((s) => line.includes(s)) ?? ",";
      header = { names: line.split(separator).map((n) => n.trim()), separator };
      continue;
    }

    let row: ShotRow;
    if (header) {
      const { names, separator } = header;
      const cells = line.split(separator).map((c) => c.trim());
      const cell = (column: CsvColumn) => cells[names.indexOf(CSV_COLUMNS[column])] ?? "";
      // Excel separates by semicolons where the decimal point is a comma
      const number = (column: CsvColumn) => (separator === "," ? cell(column) : cell(column).replace(",", "."));
      const robotShot = cell("shot") === "" ? undefined : { number: cell("shot"), time: cell("time") };
      row = {
        // The same shot always gets the same id, so loading a file twice doesn't add it twice
        id: robotShot ? `robot-${robotShot.time}-${robotShot.number}` : newRowId(),
        distance: number("distance"),
        radialVelocity: number("radialVelocity"),
        hood: number("hood"),
        wheelSpeed: number("wheelSpeed"),
        missCm: number("missCm"),
        ...(["FLOOR", "TARGET"].includes(cell("landedAt").toUpperCase()) && { landedAt: cell("landedAt").toUpperCase() as MeasuredAt }),
        robotShot,
        ...(isNumber(number("recovery")) && { recoveryMs: Number(number("recovery")) }),
        ...(isNumber(number("speedLost")) && { speedLostPercent: Number(number("speedLost")) }),
      };
    } else {
      const cells = line.split(/[,;\t]/).map((c) => c.trim()).filter((c) => c !== "");
      const [distance = "", radialVelocity = "", hood = "", wheelSpeed = "", missCm = "?"] = cells;
      row = { id: newRowId(), distance, radialVelocity, hood, wheelSpeed, missCm };
    }

    const complete = SHOT_FIELDS.every((f) => isNumber(row[f]) || (f === "missCm" && row[f] === ""));
    if (complete) rows.push(row);
    else skipped++;
  }
  return { rows, skipped };
}

export const toCsv = (rows: ShotRow[]) =>
  [
    Object.values(CSV_COLUMNS).join(","),
    ...rows.map((r) => {
      const cells: Record<CsvColumn, string | number> = {
        shot: r.robotShot?.number ?? "", time: r.robotShot?.time ?? "",
        distance: r.distance, radialVelocity: r.radialVelocity, hood: r.hood, wheelSpeed: r.wheelSpeed,
        recovery: r.recoveryMs ?? "", speedLost: r.speedLostPercent ?? "", missCm: r.missCm, landedAt: r.landedAt?.toLowerCase() ?? "",
      };
      return (Object.keys(CSV_COLUMNS) as CsvColumn[]).map((column) => cells[column]).join(",");
    }),
  ].join("\n");

/** With fewer shots than this, the robot's 20 ms loops leave the recovery time too uncertain. */
export const ENOUGH_RECOVERIES = 8;

interface Measured {
  median: number;
  /** How far off it may be. */
  uncertainty: number | null;
  count: number;
}

/** The wheel's recovery time over all the shots the robot could time (ms). Null without any. */
export const recoveryOf = (rows: ShotRow[]) => measured(rows.map((r) => r.recoveryMs));

/** How much of the wheel's speed one ball takes (%). Null without any. */
export const speedLostOf = (rows: ShotRow[]) => measured(rows.map((r) => r.speedLostPercent));

function measured(values: (number | undefined)[]): Measured | null {
  const known = values.filter((v) => v != null && v > 0).sort((a, b) => a! - b!) as number[];
  const count = known.length;
  if (count === 0) return null;
  const median = (known[Math.floor((count - 1) / 2)] + known[Math.ceil((count - 1) / 2)]) / 2;
  const mean = known.reduce((sum, v) => sum + v, 0) / count;
  const spread = Math.sqrt(known.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, count - 1));
  return { median, uncertainty: count < 2 ? null : (1.25 * spread) / Math.sqrt(count), count };
}

export interface Entered {
  rows: ShotRow[];
  mechanism: Mechanism;
  measuredAt: MeasuredAt | null;
}

/** What was entered, with this mistake undone the way the solver tried it. */
export function undo(mistake: Mistake, entered: Entered): Entered {
  const { rows, mechanism, measuredAt } = entered;
  const times = (text: string, factor: number) => (Number.isFinite(toNumber(text)) ? String(Number((Number(text) * factor).toFixed(4))) : text);
  const withLanding = rows.filter(hasLanding);
  const landingsFrom = (further: number) => rows.map((row) => {
    if (!hasLanding(row)) return row;
    const from = withLanding[withLanding.indexOf(row) + further];
    return { ...row, missCm: from?.missCm ?? "", landedAt: from?.landedAt };
  });
  switch (mistake) {
    case "HEIGHT":
      return { ...entered, measuredAt: measuredAt && otherHeight(measuredAt), rows: rows.map((r) => (r.landedAt ? { ...r, landedAt: otherHeight(r.landedAt) } : r)) };
    case "METERS":
      return { ...entered, rows: rows.map((r) => ({ ...r, missCm: times(r.missCm, 100) })) };
    case "LANDING_SIGN":
      return { ...entered, rows: rows.map((r) => ({ ...r, missCm: times(r.missCm, -1) })) };
    case "DRIVING_SIGN":
      return { ...entered, rows: rows.map((r) => ({ ...r, radialVelocity: times(r.radialVelocity, -1) })) };
    case "HOOD_FROM_VERTICAL":
      return { ...entered, mechanism: { pitchAtZero: 90 - mechanism.pitchAtZero, pitchPerHoodDegree: -mechanism.pitchPerHoodDegree } };
    case "ONE_ROW_LOW":
      return { ...entered, rows: landingsFrom(1) };
    case "ONE_ROW_HIGH":
      return { ...entered, rows: landingsFrom(-1) };
  }
}

/** The share of the wheel's speed that the ball gets. */
export const efficiencyAt = ({ eta, extraSpeed }: CalibrationResult, hood: number, wheelSpeed: number) =>
  eta.atRef + eta.slope * (hood - eta.hoodRef) + extraSpeed.value / wheelSpeed;

/** The hood-to-pitch line with the ball's real angle. */
export const realMechanism = (result: CalibrationResult): Mechanism => ({
  pitchAtZero: Number((result.mechanism.pitchAtZero + result.hoodOffset.value).toFixed(2)),
  pitchPerHoodDegree: result.mechanism.pitchPerHoodDegree,
});

/**
 * Example shots from a made-up shooter (generated by the backend's CalibratorTest generator): hood measured from
 * vertical, efficiency 0.62 + 0.003 per degree from 25°, drag 0.6, spin 1.4, with the default config's 0.5 m shooter
 * and 2.0 m target, plus 3 cm of measurement noise (generator seed 10). Measured at the target height, the last ones
 * on the floor.
 */
const EXAMPLE: [number, number, number, number, number][] = [
  [1.5, 0, 18, 10.72, 5], [1.5, 0, 18, 10.49, -2], [1.5, 0, 24, 10.17, 22], [1.5, 0, 24, 10.2, 19],
  [2.5, 0, 22, 11.44, -19], [2.5, 0, 22, 12.08, 15], [2.5, 0, 28, 11.22, 26], [2.5, 0, 28, 11.13, 14],
  [3.5, 0, 26, 12.47, -16], [3.5, 0, 26, 12.67, -6], [3.5, 0, 32, 11.77, -5], [3.5, 0, 32, 12.05, 12],
  [4.5, 0, 30, 13.67, 18], [4.5, 0, 30, 13.43, 1], [4.5, 0, 36, 12.71, -3], [4.5, 0, 36, 12.51, -16],
  [2.5, 1.5, 17, 10.49, 3], [2.5, -1.5, 21, 15.35, -17], [3.5, 1.5, 25, 11.15, 12],
  [3.5, -2.5, 29, 16.58, -10], [4.5, 2.5, 29, 11.0, 1], [4.5, -1.5, 33, 15.07, 1],
];
const EXAMPLE_ON_FLOOR: typeof EXAMPLE = [
  [2.5, 0, 18, 10.57, -24], [3, 0, 18, 11.95, -18], [3.5, 0, 26, 11.12, 13], [4.5, 0, 26, 12.66, -6],
  [4.5, 0, 34, 10.84, -11], [5.5, 0, 34, 12.15, -20],
];

export const EXAMPLE_MECHANISM: Mechanism = { pitchAtZero: 90, pitchPerHoodDegree: -1 };

export const exampleRows = (): ShotRow[] =>
  [...EXAMPLE, ...EXAMPLE_ON_FLOOR].map(([distance, radialVelocity, hood, wheelSpeed, missCm], i) => ({
    id: newRowId(),
    distance: String(distance),
    radialVelocity: String(radialVelocity),
    hood: String(hood),
    wheelSpeed: String(wheelSpeed),
    missCm: String(missCm),
    ...(i >= EXAMPLE.length && { landedAt: "FLOOR" as const }),
  }));

export const STATUS_LABEL: Record<Status, string> = {
  KEPT: "kept",
  FITTED: "fitted",
  LOOSE: "loosely fitted",
  UNDETERMINED: "not enough data, kept",
};

export const STATUS_TONE: Record<Status, string> = {
  KEPT: "var(--text-tertiary)",
  FITTED: "var(--status-good)",
  LOOSE: "var(--status-warn)",
  UNDETERMINED: "var(--status-bad)",
};
