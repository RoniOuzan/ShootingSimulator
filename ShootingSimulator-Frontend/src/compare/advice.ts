import { dropPerBall, wheelWeight, type Flywheel } from "../rapidFire";
import type { HardwareLimits } from "../types";
import { averageOf, quicker, reaches, scoreOf, withRecovery, type ComparePoint, type CompareResults, type Score, type ShooterParts } from "./shooters";

// What would help a shooter? Nobody can tell from its numbers, so every change is tried: the solver finds the best shots
// of the shooter with only that changed.

/** One change to a shooter. */
export interface Change {
  name: string;
  /** What a copy that has it is called. */
  saveAs: string;
  /** The numbers that are different. */
  about: string;
  /** What it takes, or what it costs. */
  note?: string;
  shooter: ShooterParts;
}

/** Something that makes balls miss, and the shooter without it. */
interface Cause {
  name: string;
  shooter: ShooterParts;
  /** The rate of fire, if that is what is different. */
  ballsPerSecond?: number;
}

/** Everything that is tried for one shooter. */
interface Plan {
  helps: Change[];
  simpler: Change[];
  /** Only the best of them is shown. */
  fixedHoods: Change[];
  causes: Cause[];
  /** Other than the one it has. */
  rates: number[];
  /** What can't help, because this shooter never needs it. */
  useless: string[];
}

const HEIGHT_STEP = 0.2; // meters
const HOOD_STEP = 10; // degrees
const SPEED_STEP = 2; // m/s
const GEAR_STEP = 1.25;
const MOST_MOTORS = 4;
/** Raising the gain of a wheel's controller by this much usually still works. A heavier wheel can take as much more. */
const TUNED = 4 / 3;
const HEAVIER = 4 / 3, LIGHTER = 2 / 3;
/** Closer than this to a limit counts as at it. */
const NEAR = { pitch: 0.5, speed: 0.1 };
/** Nothing is perfect, but this is as good as it. */
const NO_ERROR = 0.01;
const RATES = [5, 10, 15, 20, 25, 30];

const short = (v: number, digits = 2) => String(+v.toFixed(digits));
const milliseconds = (wheel: Flywheel) => Math.round(wheel.recovery * 1000);

/** What is worth trying for a shooter that shoots like this now. */
export function planFor({ shooter: base, own, ballsPerSecond, ballMass }: AdviceSettings): Plan {
  const { pitch: used, fastest } = scoreOf(own);
  const isOutOfReach = !own.every(reaches);
  const { hardware, flywheel, releaseHeight } = base;
  const { minAngle, maxAngle } = hardware;
  const isFixed = minAngle === maxAngle;
  const withWheel = (changes: Partial<Flywheel>): ShooterParts => ({ ...base, flywheel: withRecovery(flywheel, { ...flywheel, ...changes }) });
  const withHardware = (changes: Partial<HardwareLimits>): ShooterParts => ({ ...base, hardware: { ...hardware, ...changes } });
  const withHeight = (height: number): ShooterParts => ({ ...base, releaseHeight: +height.toFixed(2) });
  const backAfter = ({ flywheel: changed }: ShooterParts) => `The wheel is back after ${milliseconds(changed)} ms, not ${milliseconds(flywheel)}.`;
  const weighs = ({ flywheel: changed }: ShooterParts) =>
    `${short(wheelWeight(changed), 1)} kg that spins, not ${short(wheelWeight(flywheel), 1)}. A ball takes ${short(dropPerBall(changed, ballMass) * 100, 1)}% of its speed, not ${short(dropPerBall(flywheel, ballMass) * 100, 1)}%.`;

  const helps: Change[] = [];
  const simpler: Change[] = [];
  const useless: string[] = [];

  if (flywheel.motors < MOST_MOTORS) {
    const shooter = withWheel({ motors: flywheel.motors + 1 });
    helps.push({ name: "One more motor", saveAs: `${flywheel.motors + 1} motors`, about: `${flywheel.motors + 1} motors. ${backAfter(shooter)}`, shooter });
  }
  const tuned = { ...base, flywheel: quicker(flywheel, TUNED) };
  helps.push({
    name: "A quicker controller", saveAs: "Quicker controller", about: backAfter(tuned),
    note: "Free: raise its gain (kP) by a third. Too much, and the speed starts to swing.", shooter: tuned,
  });
  // With as much more gain as it is heavier, so it is back as soon as before
  const heavier = { ...base, flywheel: { ...flywheel, inertia: flywheel.inertia * HEAVIER } };
  helps.push({
    name: "A wheel a third heavier", saveAs: "Heavier wheel", about: weighs(heavier),
    note: "Only with its gain (kP) raised by a third too. Raising the gain alone helps about as much, so try that first.", shooter: heavier,
  });
  const strong = withWheel({ gearRatio: flywheel.gearRatio * GEAR_STEP });
  helps.push({ name: "Stronger gears", saveAs: "Stronger gears", about: `${short(strong.flywheel.gearRatio)} motor turns for one of the wheel, not ${short(flywheel.gearRatio)}. ${backAfter(strong)}`, note: "The wheel can't spin as fast.", shooter: strong });
  const fast = withWheel({ gearRatio: flywheel.gearRatio / GEAR_STEP });
  helps.push({
    name: "Faster gears", saveAs: "Faster gears", about: `${short(fast.flywheel.gearRatio)} motor turns for one of the wheel, not ${short(flywheel.gearRatio)}.`,
    note: "The motors can't push as hard.", shooter: fast,
  });
  const [supplyLimit, statorLimit] = [flywheel.supplyLimit, flywheel.statorLimit].map((limit) => Math.round((limit * 4) / 3));
  helps.push({
    name: "Higher current limits", saveAs: "Higher limits", about: `${supplyLimit} A supply and ${statorLimit} A stator for each motor.`,
    note: "Takes more from the battery.", shooter: withWheel({ supplyLimit, statorLimit }),
  });
  helps.push({
    name: "The same speed for every ball", saveAs: "Half the speed error", about: `Half the speed error: ${short(hardware.velocityError / 2, 3)} m/s, not ${short(hardware.velocityError, 3)}.`,
    note: "The same squeeze on every ball, clean wheels, and balls that are alike.", shooter: withHardware({ velocityError: hardware.velocityError / 2 }),
  });
  helps.push({
    name: "A more exact hood", saveAs: "Half the pitch error", about: `Half the pitch error: ${short(hardware.angleError / 2)}°, not ${short(hardware.angleError)}°.`,
    note: "Less play in its gears.", shooter: withHardware({ angleError: hardware.angleError / 2 }),
  });
  helps.push({ name: `Shoot from ${HEIGHT_STEP * 100} cm higher`, saveAs: `${HEIGHT_STEP * 100} cm higher`, about: `${short(releaseHeight + HEIGHT_STEP)} m, not ${short(releaseHeight)}.`, shooter: withHeight(releaseHeight + HEIGHT_STEP) });
  if (isOutOfReach || (fastest !== null && fastest > hardware.maxVel - NEAR.speed)) {
    const maxVel = hardware.maxVel + SPEED_STEP;
    helps.push({ name: "A faster top speed", saveAs: `Up to ${short(maxVel)} m/s`, about: `Up to ${short(maxVel)} m/s, not ${short(hardware.maxVel)}.`, shooter: withHardware({ maxVel }) });
  } else {
    useless.push("a faster top speed");
  }
  const range = { minAngle: Math.max(0, minAngle - HOOD_STEP), maxAngle: Math.min(90, maxAngle + HOOD_STEP) };
  const isHeldBack = isOutOfReach || (used !== null && (used.from < minAngle + NEAR.pitch || used.to > maxAngle - NEAR.pitch));
  if (!isHeldBack) {
    useless.push("a hood that moves further");
  } else if (range.minAngle < minAngle || range.maxAngle > maxAngle) {
    helps.push({
      name: isFixed ? "A hood that moves" : "A hood that moves further", saveAs: `Hood ${short(range.minAngle)}–${short(range.maxAngle)}°`,
      about: `${short(range.minAngle)}–${short(range.maxAngle)}°, not ${isFixed ? `fixed at ${short(minAngle)}` : `${short(minAngle)}–${short(maxAngle)}`}°.`, shooter: withHardware(range),
    });
  }

  if (flywheel.motors > 1) {
    const shooter = withWheel({ motors: flywheel.motors - 1 });
    simpler.push({ name: "One motor less", saveAs: flywheel.motors === 2 ? "1 motor" : `${flywheel.motors - 1} motors`, about: `${flywheel.motors - 1 === 1 ? "1 motor" : `${flywheel.motors - 1} motors`}. ${backAfter(shooter)}`, shooter });
  }
  const lighter = withWheel({ inertia: flywheel.inertia * LIGHTER });
  simpler.push({
    name: "A wheel a third lighter", saveAs: "Lighter wheel", about: weighs(lighter),
    note: "With the gain (kP) it has now. If the speed starts to swing and you have to lower it, it scores less.", shooter: lighter,
  });
  if (releaseHeight >= HEIGHT_STEP) {
    simpler.push({
      name: `Shoot from ${HEIGHT_STEP * 100} cm lower`, saveAs: `${HEIGHT_STEP * 100} cm lower`, about: `${short(releaseHeight - HEIGHT_STEP)} m, not ${short(releaseHeight)}.`,
      shooter: withHeight(releaseHeight - HEIGHT_STEP),
    });
  }

  const fixedHoods: Change[] = [];
  // The best one is among the angles it uses now
  for (let angle = Math.ceil((used?.from ?? 90) / 5) * 5; !isFixed && used && angle <= used.to; angle += 5) {
    fixedHoods.push({ name: `A fixed hood at ${angle}°`, saveAs: `Fixed hood ${angle}°`, about: "The best angle for one that can't move.", shooter: withHardware({ minAngle: angle, maxAngle: angle }) });
  }

  return {
    helps, simpler, fixedHoods, useless,
    causes: [
      { name: "Not every ball gets the same speed", shooter: withHardware({ velocityError: NO_ERROR }) },
      { name: "The hood is not exact", shooter: withHardware({ angleError: NO_ERROR }) },
      { name: "The wheel slows down in a burst", shooter: base, ballsPerSecond: 1 },
    ],
    rates: RATES.filter((rate) => rate !== ballsPerSecond),
  };
}

// --- Asking the solver ---

/** One of the shooters to solve. */
export interface Trial {
  shooter: ShooterParts;
  ballsPerSecond: number;
  /** Only at every so many of the distances. */
  every: number;
}

/** A change makes a smooth difference, so a quarter of the distances show it. Where a fixed hood stops scoring takes more. */
const FEW = 4, HALF = 2;
const LEAST_PARTS = 4, MOST_PARTS = 8;

/** Enough distances for a smooth line, and no more: a phone needs a while for each. The advice uses every fourth, about a meter apart. */
export function distancesFor(minDist: number, maxDist: number) {
  const parts = Math.max(LEAST_PARTS, Math.min(MOST_PARTS, Math.ceil(maxDist - minDist)));
  return { minDist, maxDist, distStep: (maxDist - minDist) / (parts * FEW) };
}

/** Everything in the plan, in the order adviceOf reads it. */
export function trialsOf(settings: AdviceSettings): Trial[] {
  const { shooter, ballsPerSecond } = settings;
  const plan = planFor(settings);
  return [
    ...[...plan.helps, ...plan.simpler].map(({ shooter }) => ({ shooter, ballsPerSecond, every: FEW })),
    ...plan.fixedHoods.map(({ shooter }) => ({ shooter, ballsPerSecond, every: HALF })),
    ...plan.causes.map((cause) => ({ shooter: cause.shooter, ballsPerSecond: cause.ballsPerSecond ?? ballsPerSecond, every: FEW })),
    ...plan.rates.map((rate) => ({ shooter, ballsPerSecond: rate, every: FEW })),
  ];
}

// --- What came out ---

/** What the advice was solved for. It is sent as the request's settings, and comes back with the result. */
export interface AdviceSettings {
  /** The shooter's id. Only advice has this. */
  adviceFor: string;
  shooter: ShooterParts;
  /** Its line in the comparison. */
  own: ComparePoint[];
  ballsPerSecond: number;
  ballMass: number;
}

export interface TriedChange extends Change {
  /** Balls of 100 that score more. Less than zero: fewer. */
  gain: number;
  /** The same with a weak battery, compared with this shooter at a weak battery. */
  weakGain: number;
  /** The same shot from the furthest distance, before and after: of 100. */
  far: { before: number; after: number };
  /** Seconds the wheel takes longer for its fastest shot. */
  spinUp: number;
}

export interface Advice {
  settings: AdviceSettings;
  score: Score;
  /** The one that helps the most first. */
  helps: TriedChange[];
  /** The one that costs the least first. */
  simpler: TriedChange[];
  /** Balls of 100 that would score without each cause, the biggest first. */
  causes: { name: string; lost: number }[];
  /** Of 100, and how many balls score every second. */
  rates: { rate: number; chance: number; scored: number }[];
  furthest: number;
  /** What makes no difference, without a try. */
  useless: string[];
}

/** A difference of fewer balls of 100 than this is none. */
export const NO_DIFFERENCE = 0.3;

export function adviceOf(results: CompareResults): Advice {
  const settings: AdviceSettings = JSON.parse(results.settings);
  const { own, ballsPerSecond } = settings;
  const plan = planFor(settings);
  const tried = [...results.shooters];
  const next = (count: number) => tried.splice(0, count);

  // Compared at the same distances
  const ownAt = (points: ComparePoint[]) => own.filter((_, i) => i % Math.round((own.length - 1) / (points.length - 1)) === 0);
  const gain = (points: ComparePoint[], key: "hitChance" | "weakChance" = "hitChance") => (averageOf(points, key) - averageOf(ownAt(points), key)) * 100;
  const last = (points: ComparePoint[]) => (points[points.length - 1].hitChance ?? 0) * 100;
  const ownScore = scoreOf(own);
  const judge = (change: Change, points: ComparePoint[]): TriedChange => ({
    ...change,
    gain: gain(points),
    weakGain: gain(points, "weakChance"),
    far: { before: last(own), after: last(points) },
    spinUp: (scoreOf(points).spinUp ?? 0) - (scoreOf(ownAt(points)).spinUp ?? 0),
  });
  const byGain = (a: TriedChange, b: TriedChange) => b.gain - a.gain;

  const helps = next(plan.helps.length).map((points, i) => judge(plan.helps[i], points)).sort(byGain);
  const simpler = next(plan.simpler.length).map((points, i) => judge(plan.simpler[i], points));
  const [fixedHood] = next(plan.fixedHoods.length).map((points, i) => judge(plan.fixedHoods[i], points)).sort(byGain);
  const causes = next(plan.causes.length).map((points, i) => ({ name: plan.causes[i].name, lost: gain(points) }));
  const atRate = (rate: number, points: ComparePoint[]) => ({ rate, chance: averageOf(points), scored: averageOf(points) * rate });
  const rates = [atRate(ballsPerSecond, own), ...next(plan.rates.length).map((points, i) => atRate(plan.rates[i], points))].sort((a, b) => a.rate - b.rate);
  const unreached = (averageOf(own.map((p) => ({ ...p, hitChance: reaches(p) ? 0 : 1 })))) * 100;

  return {
    settings, score: ownScore, helps,
    simpler: [...simpler, ...(fixedHood ? [fixedHood] : [])].sort(byGain),
    causes: [...causes, { name: "It can't reach the target from there", lost: unreached }].filter(({ lost }) => lost >= 0.1).sort((a, b) => b.lost - a.lost),
    rates,
    furthest: own[own.length - 1].distance,
    useless: plan.useless,
  };
}

/** The changes that help, those that only help while the battery is full, and those that don't. The best first. */
export function sortedHelps({ helps }: Advice) {
  return {
    good: helps.filter(({ gain, weakGain }) => gain >= NO_DIFFERENCE && weakGain > -NO_DIFFERENCE),
    risky: helps.filter(({ gain, weakGain }) => gain >= NO_DIFFERENCE && weakGain <= -NO_DIFFERENCE),
    same: helps.filter(({ gain }) => Math.abs(gain) < NO_DIFFERENCE),
    bad: helps.filter(({ gain }) => gain <= -NO_DIFFERENCE),
  };
}

/** The rate of fire that scores the most every second. Of rates that are about as good, the slowest. */
export function bestRateOf({ rates }: Advice) {
  const most = Math.max(...rates.map(({ scored }) => scored));
  return rates.find(({ scored }) => scored >= 0.97 * most)!;
}
