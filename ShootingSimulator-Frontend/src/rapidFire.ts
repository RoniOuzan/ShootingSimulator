import type { ExportMechanism } from "./surface/mechanismExport";

/** The backend's Motor: the same names, and the same torque when it is held still (Nm at 12 V). */
export const MOTORS = [
  { value: "KRAKEN_X60", label: "Kraken X60", stallTorque: 7.09 },
  { value: "KRAKEN_X44", label: "Kraken X44", stallTorque: 4.11 },
  { value: "FALCON_500", label: "Falcon 500", stallTorque: 4.69 },
  { value: "NEO_VORTEX", label: "NEO Vortex", stallTorque: 3.6 },
  { value: "NEO", label: "NEO", stallTorque: 2.6 },
  { value: "MINION", label: "Minion", stallTorque: 3.17 },
] as const;

export interface Flywheel {
  motor: (typeof MOTORS)[number]["value"];
  motors: number;
  /** Motor turns for one turn of the wheel. */
  gearRatio: number;
  wheelRadius: number;
  /** Of everything that turns, seen at the wheel, in kg·m². */
  inertia: number;
  supplyLimit: number;
  statorLimit: number;
  /** Seconds from when a ball slows the wheel down until 90% of the lost speed is back. */
  recovery: number;
  /** Exit speed for every m/s of the wheel's surface. */
  efficiency: number;
  /** How much of its speed a ball takes, for what its momentum alone would take. 1 until it is measured. */
  loss: number;
}

export interface RapidFire {
  ballsPerSecond: number;
  flywheel: Flywheel;
}

/**
 * Last year's shooter. The inertia is what its feedforward (kA) says, and the recovery what a simulation of its
 * controller gives (kP 0.6, kV 0.126, kA 0.02, and a ball that stays on the wheel for 20 ms).
 */
export const DEFAULT_RAPID_FIRE: RapidFire = {
  ballsPerSecond: 12,
  flywheel: {
    motor: "KRAKEN_X60",
    motors: 2,
    gearRatio: 1.22,
    wheelRadius: 0.051,
    inertia: 0.0056,
    supplyLimit: 60,
    statorLimit: 120,
    recovery: 0.08,
    efficiency: 0.65,
    loss: 1,
  },
};

/** What was saved, with the default for anything an older version did not have. */
export const completeRapidFire = (saved?: Partial<RapidFire>): RapidFire => ({
  ballsPerSecond: saved?.ballsPerSecond ?? DEFAULT_RAPID_FIRE.ballsPerSecond,
  flywheel: { ...DEFAULT_RAPID_FIRE.flywheel, ...saved?.flywheel },
});

const TYPICAL_EXIT_SPEED = 8; // m/s

/** How fast a calibrated shooter shoots for its wheel speed: a typical shot, in the middle of the hood angles it was measured at. */
export function averageEfficiency(m: ExportMechanism) {
  const efficiency = m.efficiencyAtRef + m.efficiencyPerHoodDegree * ((m.minHood + m.maxHood) / 2 - m.hoodRef);
  return (efficiency * TYPICAL_EXIT_SPEED) / (TYPICAL_EXIT_SPEED - (m.extraSpeed ?? 0));
}

/** What the wheel would weigh if it were solid: easier to know than its inertia, and close enough. */
export const wheelWeight = ({ inertia, wheelRadius }: Flywheel) => (2 * inertia) / wheelRadius ** 2;
export const inertiaOf = (weight: number, wheelRadius: number) => (weight * wheelRadius ** 2) / 2;

/** The share of its speed the wheel loses to one ball. The same as Flywheel.drop in the backend. */
export const dropPerBall = ({ efficiency, wheelRadius, inertia, loss }: Flywheel, ballMass: number) =>
  Math.min(1, (loss * ballMass * efficiency * wheelRadius ** 2) / inertia);

/** The same wheel, when one ball takes this share of its speed. */
export const withDrop = (wheel: Flywheel, drop: number, ballMass: number): Flywheel =>
  ({ ...wheel, loss: drop / dropPerBall({ ...wheel, loss: 1 }, ballMass) });

/** The rate of fire that scores the most every second. Of rates that are about as good, the slowest. */
export function bestRate({ byRate }: WheelResult): { rate: number; scored: number } {
  const scored = byRate.map((chance, i) => (i + 1) * chance);
  const most = Math.max(...scored);
  const i = scored.findIndex((value) => value >= 0.99 * most);
  return { rate: i + 1, scored: scored[i] };
}

/** The wheel around one ball. Speeds are what it would give a ball at that moment, in m/s. */
export interface WheelShot {
  time: number;
  before: number;
  after: number;
  /** Seconds until 90% of the speed that is missing then is back. */
  recovery: number;
}

/** How the flywheel keeps up with one mode's shot. */
export interface WheelResult {
  /** Slower than the shot asks for when the motors can't get there. */
  setpoint: number;
  /** Seconds from one ball until 90% of the speed it took is back. */
  recoveryTime: number;
  /** The share of balls that score, over many bursts. */
  hitChance: number;
  /** The speeds that score at this pitch. */
  scoring?: { low: number; high: number };
  /** The hit chance at 1, 2, 3, ... balls per second. */
  byRate: number[];
  balls: WheelShot[];
}
