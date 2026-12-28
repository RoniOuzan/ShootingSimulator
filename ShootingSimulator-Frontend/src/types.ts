import type { RapidFire } from "./rapidFire";

export type TargetAxis = "VERTICAL" | "HORIZONTAL";

export interface Translation2d {
  x: number;
  y: number;
}

export type ProjectileShape = "BALL" | "RING" | "DISK" | "FRISBEE" | "FOOTBALL";

export interface AerodynamicParams {
  mass: number;
  radius: number;
  innerRadius?: number;
  dragCoeff: number;
  spinRPSPerMS: number;
  shape: ProjectileShape;
  /** Lift coefficient for every shape but BALL (whose lift comes from spin). Unset means the shape's default. */
  liftCoeff?: number;
  /** The name of the user's own projectile these are (GamePieces). The backend ignores it. */
  pieceName?: string;
}

/** Each shape's lift coefficient when none is set. Must match the backend's ProjectileShape. Unused for BALL. */
export const DEFAULT_LIFT_COEFF: Record<ProjectileShape, number> = {
  BALL: 0,
  RING: 0.05,
  DISK: 0,
  FRISBEE: 0.15,
  FOOTBALL: 0.12,
};

/** A ball's lift comes from its spin; every other shape flies with a fixed lift coefficient. */
export const liftFromSpin = (shape: ProjectileShape) => shape === "BALL";

export const liftCoeffOf = (aero: AerodynamicParams) => aero.liftCoeff ?? DEFAULT_LIFT_COEFF[aero.shape];

/**
 * A ring's inner radius: the one set, or else the 2024 note's proportions (10 in hole, 14 in across). Always less than
 * the outer radius, or the ring would have no area to make lift with.
 */
export const innerRadiusOf = (aero: AerodynamicParams) =>
  Math.max(0, Math.min(aero.innerRadius || Math.round(((aero.radius * 5) / 7) * 1000) / 1000, aero.radius - 0.001));

/** The value calibration fits as "lift": the spin for a ball, the lift coefficient otherwise. */
export const liftValueOf = (aero: AerodynamicParams) => (liftFromSpin(aero.shape) ? aero.spinRPSPerMS : liftCoeffOf(aero));

export interface HardwareLimits {
  minAngle: number;
  maxAngle: number;
  minVel: number;
  maxVel: number;
  angleRobustness: number;
  velocityRobustness: number;
  angleError: number;
  /** For a shot of 8 m/s: it is a share of the speed. */
  velocityError: number;
}

export interface TargetParams {
  center: Translation2d;
  minHitAngle: number;
  maxHitAngle: number;
  axis: TargetAxis;
  radius: number;
}

export interface OriginParams {
  initialY: number;
  radialVelocity: number;
}

export interface SharedConfig {
  origin: OriginParams;
  target: TargetParams;
  aerodynamics: AerodynamicParams;
  hardware: HardwareLimits;
  cost: CostConfig;
  obstacles: ObstacleConfig[];
  resolutionMode: ResolutionMode;
  /** How fast it shoots, which Optimal picks its arc for. */
  rapidFire: RapidFire;
}

/** What the solver has to know about the shooter and the projectile. */
export const physicalValuesOf = ({ hardware, aerodynamics, rapidFire }: SharedConfig) => ({ ...hardware, ...aerodynamics, rapidFire });

/** Centre doesn't look at the rate of fire, so what it solved is not out of date when that changes. */
export const settingsFor = (simulationType: SimulationType, config: SharedConfig) =>
  simulationType === "CENTER" ? { ...config, rapidFire: undefined } : config;

export type CostPreset =
  | "ROBUST"
  | "SLOW_SHOT"
  | "FAST_ARRIVAL"
  | "SWISH"
  | "BALANCED"
  | "CUSTOM";

export interface CostConfig {
  preset: CostPreset;
  robustnessWeight: number;
  initialVelocityWeight: number;
  impactVelocityWeight: number;
  timeOfFlightWeight: number;
  entryAngleWeight: number;
  targetImpactAngle: number;
}

export interface Sample {
  time: number;
  position: Translation2d;
  velocity: Translation2d;
}

export interface Trajectory {
  samples: Sample[];
  /** Where it passes the target. */
  hitSample?: Sample;
  initialShootingVelocity: Translation2d;
  tolerance: Tolerance | null;
  /** Chance to score with the expected mechanism error, 0 to 1. Only on a best shot. */
  hitChance?: number;
}

export interface TrajectoryCouple {
  closeTrajectory: Trajectory;
  farTrajectory: Trajectory;
  optimalTrajectory: Trajectory;
}

export interface Tolerance {
  velocityPositive: number;
  velocityNegative: number;
  anglePositive: number;
  angleNegative: number;
  ellipseAngle: number;
}

/** The answer to a quickShot request: only the best shot. */
export interface SolvedShot {
  /** What it was solved for, as it was sent. */
  settings: string;
  /** Not there when no shot scores. */
  best?: Trajectory | null;
}

export interface SimulationResults {
  /** What it was solved for, as it was sent. */
  settings?: string;
  trajectories: Trajectory[];
  closeTrajectories: Trajectory[];
  farTrajectories: Trajectory[];
  bestTrajectory: Trajectory | null;
  bestInfo: { angle: number; velocity: number } | null;
  robustnessData: any[];
  costData: any[];
}

/** The best shot at one pitch, and how big an error it can take. */
export interface PitchScore {
  angle: number;
  speed: number;
  room: ErrorRoom;
  cost: number;
}

/** The biggest ellipse of errors around a shot that all score: half its height (m/s) and half its width (degrees). */
export interface ErrorRoom {
  speed: number;
  pitch: number;
}

export interface OptimalResults {
  /** What it was solved for, as it was sent. */
  settings?: string;
  trajectories: TrajectoryCouple[];
  bestTrajectory: Trajectory | null;
  errorRoom: ErrorRoom | null;
  pitchScores: PitchScore[];
}

export interface Translation2d {
  x: number;
  y: number;
}

export type ObstacleConfig =
  | {
      type: "CIRCLE";
      id: string;
      name: string;
      center: Translation2d;
      radius: number;
    }
  | { type: "POLYGON"; id: string; name: string; vertices: Translation2d[] };

export const parseVelocityVector = (
  vector: Translation2d | null | undefined,
) => {
  if (!vector) return { angle: 0, velocity: 0 };
  const velocity = Math.hypot(vector.x, vector.y);
  const angle = Math.atan2(vector.y, vector.x) * (180 / Math.PI);
  return { angle, velocity };
};

/** The path up to where it passes the target. */
export const untilTarget = (t: Trajectory): Trajectory =>
  t.hitSample ? { ...t, samples: [...t.samples.filter((s) => s.time < t.hitSample!.time), t.hitSample] } : t;

export type SimulationType = "CENTER" | "OPTIMAL";

export type ResolutionMode = "FAST" | "BALANCED" | "ACCURATE" | "ORBIT";
