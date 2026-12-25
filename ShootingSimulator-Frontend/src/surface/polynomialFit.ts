import MultivariateLinearRegression from "ml-regression-multivariate-linear";

// Fits the exported polynomials of distance (d) and radial velocity (vr).

/** A fitted polynomial: one weight per term, in the order of getPolynomialFeatures. */
export interface PolynomialModel {
  weights: number[][];
  predict(features: number[][]): number[][];
}

/** One value to fit: at this distance and radial velocity. */
export interface FitSample {
  distance: number;
  radialVelocity: number;
  value: number;
}

/** A point where the value is held at a hardware limit, so the curve only has to be at or past the limit there. */
export interface LimitSample {
  distance: number;
  radialVelocity: number;
  limit: number;
  side: "min" | "max";
}

/** How far (in the value's unit) the curve may come back inside a limit, and how many refits to spend on it. */
const LIMIT_SLACK = 0.1;
const LIMIT_ROUNDS = 10;

export const getPolynomialFeatures = (
  d: number,
  vr: number,
  degree: number,
) => {
  const features: number[] = [];
  const names: { pD: number; pVR: number }[] = [];

  features.push(1.0);
  names.push({ pD: 0, pVR: 0 });

  for (let i = 1; i <= degree; i++) {
    for (let j = 0; j <= i; j++) {
      const k = i - j;
      features.push(Math.pow(d, k) * Math.pow(vr, j));
      names.push({ pD: k, pVR: j });
    }
  }
  return { features, names };
};

export const termCount = (degree: number) => ((degree + 1) * (degree + 2)) / 2;

function centerAndHalfRange(values: number[]): [number, number] {
  const min = values.reduce((a, b) => Math.min(a, b)), max = values.reduce((a, b) => Math.max(a, b));
  return [(min + max) / 2, (max - min) / 2 || 1];
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 0; i < k; i++) result = (result * (n - i)) / (i + 1);
  return result;
}

/**
 * Least squares fit. The library loses all precision on raw high powers (8 m to the 7th is 2 million), so the fit
 * runs on distance and radial velocity scaled to -1..1, and its weights are then expanded back to plain d and vr.
 */
export function fitPolynomial(samples: FitSample[], degree: number): PolynomialModel {
  const [dCenter, dHalf] = centerAndHalfRange(samples.map((s) => s.distance));
  const [vrCenter, vrHalf] = centerAndHalfRange(samples.map((s) => s.radialVelocity));

  const scaled = new MultivariateLinearRegression(
    samples.map((s) => getPolynomialFeatures((s.distance - dCenter) / dHalf, (s.radialVelocity - vrCenter) / vrHalf, degree).features),
    samples.map((s) => [s.value]),
    { intercept: false, statistics: false },
  ).weights;

  // Expand every w * ((d - dCenter) / dHalf)^pD * ((vr - vrCenter) / vrHalf)^pVR
  const { names } = getPolynomialFeatures(1, 1, degree);
  const indexOf = new Map(names.map(({ pD, pVR }, i) => [`${pD},${pVR}`, i]));
  const weights = names.map(() => [0]);
  names.forEach(({ pD, pVR }, i) => {
    const w = scaled[i][0] / Math.pow(dHalf, pD) / Math.pow(vrHalf, pVR);
    for (let a = 0; a <= pD; a++) {
      for (let b = 0; b <= pVR; b++) {
        weights[indexOf.get(`${a},${b}`)!][0] +=
          w * binomial(pD, a) * Math.pow(-dCenter, pD - a) * binomial(pVR, b) * Math.pow(-vrCenter, pVR - b);
      }
    }
  });

  return {
    weights,
    predict: (features) => features.map((x) => [x.reduce((sum, feature, i) => sum + feature * weights[i][0], 0)]),
  };
}

/**
 * The same, but the curve also stays at or past the limit at every limit sample. The robot uses the fitted pitch to
 * tell whether the pivot is at its limit, and without this a high degree can bend back inside it far from the data.
 * A limit sample counts only when the curve comes back there; each refit then aims further past the limit by as much
 * as it still came back.
 */
export function fitPolynomialPastLimits(samples: FitSample[], limits: LimitSample[], degree: number): PolynomialModel {
  const push = limits.map(() => 0);
  let model = fitPolynomial(samples, degree);

  for (let round = 0; round < LIMIT_ROUNDS; round++) {
    let cameBack = false;
    limits.forEach((l, i) => {
      const predicted = model.predict([getPolynomialFeatures(l.distance, l.radialVelocity, degree).features])[0][0];
      const inside = l.side === "min" ? predicted - l.limit : l.limit - predicted;
      if (inside > LIMIT_SLACK) cameBack = true;
      if (inside > LIMIT_SLACK || push[i] > 0) push[i] = Math.max(0, push[i] + inside);
    });
    if (!cameBack) break;

    const held = limits.flatMap((l, i) => push[i] > 0
      ? [{ distance: l.distance, radialVelocity: l.radialVelocity, value: l.side === "min" ? l.limit - push[i] : l.limit + push[i] }]
      : []);
    model = fitPolynomial([...samples, ...held], degree);
  }
  return model;
}
