import { DEFAULT_RAPID_FIRE } from "./rapidFire";
import type { SharedConfig } from "./types";

export const DEFAULT_CONFIG: SharedConfig = {
  origin: {
    initialY: 0.5,
    radialVelocity: 0,
  },
  target: {
    center: { x: 0, y: 2.0 },
    minHitAngle: -90,
    maxHitAngle: -10,
    axis: "HORIZONTAL",
    radius: 0.3,
  },
  aerodynamics: {
    mass: 0.22,
    radius: 0.075,
    dragCoeff: 0.5,
    spinRPSPerMS: 1,
    shape: "BALL",
  },
  hardware: {
    minAngle: 50,
    maxAngle: 90,
    minVel: 6,
    maxVel: 12,
    angleRobustness: 0.01,
    velocityRobustness: 0.002,
    angleError: 0.35,
    velocityError: 0.1,
  },
  cost: {
    preset: "BALANCED",
    robustnessWeight: 1.0,
    initialVelocityWeight: 0.05,
    impactVelocityWeight: 0.1,
    timeOfFlightWeight: 0.5,
    entryAngleWeight: 0.2,
    targetImpactAngle: -50,
  },
  obstacles: [],
  resolutionMode: "BALANCED",
  rapidFire: DEFAULT_RAPID_FIRE,
};
