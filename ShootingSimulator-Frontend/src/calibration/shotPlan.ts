import type { MeasuredAt, Mechanism } from "./calibration";

// Which shots to fire for the step-by-step calibration. No imports but types, so Node can run it.

export interface ShooterRange {
  /** Degrees, as the robot reports them. */
  minHood: number;
  maxHood: number;
  /** Surface speed, m/s. */
  minWheel: number;
  maxWheel: number;
}

export interface PlannedShot {
  hood: number;
  wheelSpeed: number;
  /** Robot speed toward the target, m/s: below 0 is away from it. */
  radialVelocity: number;
  at: MeasuredAt;
}

interface Situation {
  range: ShooterRange;
  mechanism: Mechanism;
  exitHeight: number;
  targetHeight: number;
  /** Exit speed / wheel speed, as good as it is known before. */
  efficiency: number;
}

const GRAVITY = 9.81;
/** Flatter than this it slides along the floor; steeper it lands on the robot. */
const FLATTEST = 30, STEEPEST = 78;
/** How far above the target's height a ball must get to be seen coming down through it, m. */
const CLEARANCE = 0.4;
/** What is left of the height and distance a ball would fly without drag. */
const AFTER_DRAG = 0.85;
const DRIVING_SPEED = 2;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(2));

/** This many values from one end to the other, or the middle if they are (nearly) the same. */
function spread(from: number, to: number, count: number, closest: number): number[] {
  const fitting = Math.min(count, Math.floor(Math.abs(to - from) / closest) + 1);
  if (fitting < 2) return [(from + to) / 2];
  return Array.from({ length: fitting }, (_, i) => from + ((to - from) * i) / (fitting - 1));
}

const pitchOf = (mechanism: Mechanism, hood: number) => mechanism.pitchAtZero + mechanism.pitchPerHoodDegree * hood;
const hoodOf = (mechanism: Mechanism, pitch: number) => (pitch - mechanism.pitchAtZero) / mechanism.pitchPerHoodDegree;

/** The pitches that are worth a shot, flattest first. */
function pitches({ range, mechanism }: Situation): [number, number] {
  const ends = [pitchOf(mechanism, range.minHood), pitchOf(mechanism, range.maxHood)].sort((a, b) => a - b);
  return [clamp(ends[0], FLATTEST, STEEPEST), clamp(ends[1], FLATTEST, STEEPEST)];
}

/**
 * 14 shots from standing still: at 4 hood angles a slow and a fast one that land on the floor, and at 3 a slower and a
 * fast one measured at the target's height. In simulated calibrations fewer shots were worse and more hardly better,
 * and measuring every ball at both heights was no better than another ball.
 */
export function planShots(situation: Situation): PlannedShot[] {
  const { range, mechanism, exitHeight, targetHeight, efficiency } = situation;
  const [flattest, steepest] = pitches(situation);
  const shot = (pitch: number, wheelSpeed: number, at: MeasuredAt): PlannedShot => ({
    hood: round(hoodOf(mechanism, pitch), 0.5), wheelSpeed: round(wheelSpeed, 0.1), radialVelocity: 0, at,
  });
  const { minWheel, maxWheel } = range;

  // A hood that hardly moves gets more wheel speeds instead
  const onFloor = spread(steepest, flattest, 4, 2);
  const floorSpeeds = spread(minWheel, maxWheel, Math.round(8 / onFloor.length), 0.5);
  const floor = onFloor.flatMap((pitch) => floorSpeeds.map((wheel) => shot(pitch, wheel, "FLOOR")));

  // Only shots that get well above the target's height
  const climb = Math.sqrt((2 * GRAVITY * Math.max(0, targetHeight + CLEARANCE - exitHeight)) / AFTER_DRAG);
  const slowestAt = (pitch: number) => climb / Math.sin(radians(pitch)) / efficiency;
  const flattestOver = Math.max(flattest, (Math.asin(Math.min(1, climb / (efficiency * maxWheel * 0.95))) * 180) / Math.PI);
  if (flattestOver > steepest) return floor;
  const overTarget = spread(steepest, flattestOver, 3, 2);
  const target = overTarget.flatMap((pitch) => {
    const slow = clamp(minWheel + 0.35 * (maxWheel - minWheel), slowestAt(pitch), maxWheel);
    return spread(slow, maxWheel, Math.round(6 / overTarget.length), 0.3).map((wheel) => shot(pitch, wheel, "TARGET"));
  });
  return [...floor, ...target];
}

/** 6 more while driving toward and away from the target. Only these show the ball's lift. */
export function planDrivingShots(situation: Situation): PlannedShot[] {
  const [flattest, steepest] = pitches(situation);
  const { range, mechanism } = situation;
  const wheelSpeed = round((range.minWheel + range.maxWheel) / 2, 0.1);
  const inside = [0.15, 0.5, 0.85].map((share) => steepest + (flattest - steepest) * share);
  return inside.flatMap((pitch) => [DRIVING_SPEED, -DRIVING_SPEED].map((radialVelocity) => (
    { hood: round(hoodOf(mechanism, pitch), 0.5), wheelSpeed, radialVelocity, at: "FLOOR" as const }
  )));
}

/** About how much space these shots need, m. */
export function spaceFor(shots: PlannedShot[], { mechanism, exitHeight, efficiency }: Situation) {
  let far = 0, high = 0;
  for (const shot of shots) {
    const pitch = radians(pitchOf(mechanism, shot.hood));
    const speed = efficiency * shot.wheelSpeed;
    const up = speed * Math.sin(pitch), along = speed * Math.cos(pitch) + Math.max(0, shot.radialVelocity);
    far = Math.max(far, (AFTER_DRAG * along * (up + Math.sqrt(up * up + 2 * GRAVITY * exitHeight))) / GRAVITY);
    high = Math.max(high, exitHeight + (AFTER_DRAG * up * up) / (2 * GRAVITY));
  }
  return { far: Math.ceil(far), high: Math.ceil(high) };
}
