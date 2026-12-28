import { CHART } from "../components/chartTheme";
import type { SharedConfig, SimulationType } from "../types";
import type { RapidFire, WheelResult } from "./rapidFire";

export const MODE_NAMES: Record<SimulationType, string> = { CENTER: "Centre", OPTIMAL: "Optimal" };
export const MODE_COLORS: Record<SimulationType, string> = { CENTER: CHART.blue, OPTIMAL: CHART.accent };

export interface FiredShot {
  scored: boolean;
  /** Metres from the target centre where it crossed the target's plane. Missing if it never did. */
  landing?: number;
  /** Seconds until it crossed the target's plane, or until it ended if it never did. */
  landingTime: number;
  endTime: number;
  /** x0, y0, x1, y1, ... every pathPeriod seconds, then the point at endTime. */
  path: number[];
}

export interface ModeShots {
  type: SimulationType;
  /** Missing when the mode finds no shot from here. */
  pitch?: number;
  speed?: number;
  hitChance?: number;
  missed: number;
  shots: FiredShot[];
  /** Only of rapid fire. */
  wheel?: WheelResult;
}

export interface ShotTestReply {
  settings: string;
  shotCount: number;
  pathPeriod: number;
  modes: ModeShots[];
}

export interface ShotTestResults extends ShotTestReply {
  /** performance.now() when the reply came in: the animation starts here. */
  receivedAt: number;
}

/** What the shots are fired with. Sent along and sent back, so a result is drawn with its own settings. */
export type ShotSettings = SharedConfig & { initialX: number; rapidFire?: RapidFire };

// The first shots go one at a time so you can follow them, the rest in a stream
const SLOW_SHOTS = 8;
const SLOW_INTERVAL = 0.45;
const STREAM_SECONDS = 18;

/** Seconds after the start that shot i is fired. Rapid fire is shown as fast as it is. */
export function fireTime(mode: ModeShots, i: number, count: number): number {
  if (mode.wheel) return mode.wheel.balls[i].time;
  if (i < SLOW_SHOTS) return i * SLOW_INTERVAL;
  const interval = Math.min(SLOW_INTERVAL / 3, STREAM_SECONDS / count);
  return SLOW_SHOTS * SLOW_INTERVAL + (i - SLOW_SHOTS) * interval;
}

/** Seconds until the last ball is down. */
export function animationLength(results: ShotTestReply): number {
  let length = 0;
  for (const mode of results.modes) {
    mode.shots.forEach((shot, i) => {
      length = Math.max(length, fireTime(mode, i, results.shotCount) + shot.endTime);
    });
  }
  // A little more, so that rounding can't leave the last ball in the air
  return length + 0.05;
}

export interface Bounds {
  minX: number;
  maxX: number;
  maxY: number;
}

/** The part of the field that every shot stays in. Both modes are drawn at this scale, so their heights compare. */
export function boundsOf(results: ShotTestReply, settings: ShotSettings): Bounds {
  const { center, radius } = settings.target;
  const bounds = {
    minX: Math.min(settings.initialX, center.x - radius),
    maxX: Math.max(settings.initialX, center.x + radius),
    maxY: Math.max(center.y + radius, settings.origin.initialY),
  };
  for (const mode of results.modes) {
    for (const shot of mode.shots) {
      for (let i = 0; i < shot.path.length; i += 2) {
        bounds.minX = Math.min(bounds.minX, shot.path[i]);
        bounds.maxX = Math.max(bounds.maxX, shot.path[i]);
        bounds.maxY = Math.max(bounds.maxY, shot.path[i + 1]);
      }
    }
  }
  return bounds;
}

const BINS_ACROSS_TARGET = 24;

export interface LandingScale {
  binWidth: number;
  /** Bins shown on each side of the centre one. Landings further out go in the last one. */
  sideBins: number;
  /** The tallest bar at the end, over both modes. */
  tallest: number;
}

export const landingBin = (landing: number, scale: Pick<LandingScale, "binWidth" | "sideBins">) =>
  Math.max(-scale.sideBins, Math.min(scale.sideBins, Math.round(landing / scale.binWidth)));

export function landingScaleOf(results: ShotTestReply, radius: number): LandingScale {
  const scale = { binWidth: (2 * radius) / BINS_ACROSS_TARGET, sideBins: BINS_ACROSS_TARGET };
  let tallest = 1;
  for (const mode of results.modes) {
    const counts = new Map<number, number>();
    for (const shot of mode.shots) {
      if (shot.landing == null) continue;
      const bin = landingBin(shot.landing, scale);
      const count = (counts.get(bin) ?? 0) + 1;
      counts.set(bin, count);
      tallest = Math.max(tallest, count);
    }
  }
  return { ...scale, tallest };
}

export type Verdict = { better: SimulationType | null; fewerMisses: number };

/**
 * Which mode did better, or null when the gap could be luck. Both modes get the same errors, so only the shots
 * that one scored and the other missed say anything; by luck alone those split evenly.
 */
export function verdictOf(center: ModeShots, optimal: ModeShots): Verdict {
  let onlyCenter = 0;
  let onlyOptimal = 0;
  center.shots.forEach((shot, i) => {
    const other = optimal.shots[i];
    if (shot.scored && !other.scored) onlyCenter++;
    if (!shot.scored && other.scored) onlyOptimal++;
  });
  const gap = onlyOptimal - onlyCenter;
  // Two standard deviations, and never on a handful of shots
  const sure = Math.abs(gap) > Math.max(4, 2 * Math.sqrt(onlyCenter + onlyOptimal));
  return { better: sure ? (gap > 0 ? "OPTIMAL" : "CENTER") : null, fewerMisses: Math.abs(gap) };
}
