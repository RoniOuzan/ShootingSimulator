import { useMemo } from "react";
import ControlSlider from "../components/ControlSlider";
import ProgressOverlay from "../components/ProgressOverlay";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToProgress } from "../hooks/useScrollToResult";
import { physicalValuesOf, settingsFor, type SharedConfig, type SimulationType } from "../types";
import CodeExporter, {
  type ModelState,
  type SweepGrid,
} from "./CodeExporter";
import type { ExportMechanism } from "./mechanismExport";
import { fitPolynomial, fitPolynomialPastLimits, getPolynomialFeatures, termCount, type FitSample, type LimitSample } from "./polynomialFit";
import SurfaceSweepCharts from "./SurfaceSweepCharts";
import { SHOT_ONLY_KEYS, TARGET_VARIABLES, TOLERANCE_KEYS, VAR_KEYS } from "./shooterConfig";
import SimulationTypeToggle from "../components/SimulationTypeToggle";
import { Play } from "../components/Icons";
import StaleNote from "../components/StaleNote";
import { SOLVES_HERE } from "../solver/solver";

// ── Configuration Constants ──────────────────────────────────────────────────
export const REGIME_MARGIN = 0.05;

// ── Interfaces ───────────────────────────────────────────────────────────────
export interface DataPoint {
  distance: number;
  radialVelocity: number;
  outputs: Record<string, number>;
  /** The robot may shoot in at least one grid cell around this point. */
  usable: boolean;
}

export interface DatasetState {
  normal: DataPoint[];
  min: DataPoint[];
  max: DataPoint[];
}

export interface VariableValidation {
  /** 99% of the points are within this. */
  error: string;
  maxError: string;
  rmse: string;
  r2: string;
}

export interface RegimeValidation {
  metrics: Record<string, VariableValidation>;
  count: number;
}

export interface ValidationResult {
  normal: RegimeValidation | null;
  min: RegimeValidation | null;
  max: RegimeValidation | null;
}

interface Props {
  isConnected: boolean;
  surfaceData: any;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  isCalculating: boolean;
  calcProgress: number;
  eta: number;
  /** The calibration the export converts hood angle and wheel speed with (null: not calibrated). */
  exportMechanism: ExportMechanism | null;
}

/** Points per term a fit needs: with fewer, a high degree follows the points but wiggles between them. */
const POINTS_PER_TERM = 1.5;

/** What the outputs with a free pitch have to get right, besides the points they are fitted to. */
interface FreePitchGoal {
  /** Where the pitch must stay past the pivot limit. */
  limits: LimitSample[];
  /** The simulator's values of an output everywhere the robot may shoot, also between the grid points. */
  checks: (key: string) => FitSample[];
  minAngle: number;
  maxAngle: number;
}

/**
 * Keeping the pitch past the pivot limits can bend a curve of one degree a lot, everywhere, and hardly touch one of
 * the next degree, and the tilt of a high shot's tolerance needs more than a flat one's. Which degree is best differs
 * per surface, so this tries them all and keeps the most accurate.
 */
function fitBest(key: string, samples: FitSample[], degrees: number[], { limits, checks, minAngle, maxAngle }: FreePitchGoal) {
  const isPitch = TARGET_VARIABLES[key].isBoundaryAxis;
  const known = checks(key);
  const fits = degrees.map((degree) => {
    const model = isPitch ? fitPolynomialPastLimits(samples, limits, degree) : fitPolynomial(samples, degree);
    const errors = known.map(({ distance, radialVelocity, value }) => {
      const fitted = model.predict([getPolynomialFeatures(distance, radialVelocity, degree).features])[0][0];
      return Math.abs((isPitch ? Math.min(maxAngle, Math.max(minAngle, fitted)) : fitted) - value);
    });
    return { model, degree, error: withinShare(errors, 0.99) };
  });
  return fits.reduce((best, fit) => (fit.error < best.error ? fit : best));
}

/** The value this share of the values stays within. */
function withinShare(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * share) - 1] ?? 0;
}

/**
 * Fits every output of one regime. goal: only for the normal regime, the one with a free pitch.
 * The tolerances and their tilt are fitted only to points the robot may shoot from. Next to the last safe shot the
 * tolerance falls straight to 0, and a polynomial that has to follow that drop is wrong at the good points too.
 */
function fitRegime(data: DataPoint[], regime: "normal" | "min" | "max", goal?: FreePitchGoal): ModelState {
  const result: ModelState = { models: {}, degrees: {} };
  if (data.length === 0) return result;

  const usable = data.filter((p) => p.usable);
  for (const key of VAR_KEYS) {
    const config = TARGET_VARIABLES[key];
    const targetDeg = config.degrees[regime];
    
    if (targetDeg !== null) {
      const points = SHOT_ONLY_KEYS.includes(key) && usable.length >= termCount(1) ? usable : data;
      const hasPointsFor = (degree: number) => points.length >= termCount(degree) * POINTS_PER_TERM;
      let safeDeg = targetDeg;
      while (safeDeg > 1 && !hasPointsFor(safeDeg)) safeDeg--;

      const samples = points.map((p) => ({ distance: p.distance, radialVelocity: p.radialVelocity, value: p.outputs[key] }));
      if (config.tryDegreesUpTo && goal) {
        const degrees = [safeDeg];
        for (let d = safeDeg + 1; d <= config.tryDegreesUpTo && hasPointsFor(d); d++) degrees.push(d);
        const { model, degree } = fitBest(key, samples, degrees, goal);
        result.models[key] = model;
        result.degrees[key] = degree;
      } else {
        result.models[key] = fitPolynomial(samples, safeDeg);
        result.degrees[key] = safeDeg;
      }
    } else {
      result.models[key] = null;
      result.degrees[key] = null;
    }
  }
  return result;
}

type Regime = "normal" | "min" | "max";

/** A surface sweep result: its axes, one matrix per output (null where there was no shot), and the cell centres. */
interface SweepData {
  distances: number[];
  radialVels: number[];
  cellCenters?: SweepData | null;
  [matrixKey: string]: unknown;
}

/** The simulator's values at one point, or null if it found no shot there. */
function readPoint(data: SweepData | null | undefined, i: number, j: number): Record<string, number> | null {
  const outputs: Record<string, number> = {};
  for (const key of VAR_KEYS) {
    const matrix = data?.[TARGET_VARIABLES[key].matrixKey] as (number | null)[][] | undefined;
    const val = matrix?.[i]?.[j];
    if (typeof val !== "number") return null;
    outputs[key] = val;
  }
  return outputs;
}

/** A shot the robot may use: the simulator found one, and it still hits with the hardware error (nonzero tolerance). */
function isSafeShot(outputs: Record<string, number> | null): boolean {
  return outputs !== null && TOLERANCE_KEYS.every((key) => outputs[key] > 0);
}

/** The robot may shoot in grid cell (i, j): a safe shot at all four corners and at the centre. */
function isShotCell(surfaceData: SweepData, i: number, j: number): boolean {
  const corners = [readPoint(surfaceData, i, j), readPoint(surfaceData, i + 1, j),
    readPoint(surfaceData, i, j + 1), readPoint(surfaceData, i + 1, j + 1)];
  return corners.every(isSafeShot) && isSafeShot(readPoint(surfaceData.cellCenters, i, j));
}

/** The grid points ("i,j") at a corner of a cell the robot may shoot in. */
function usablePoints(surfaceData: SweepData): Set<string> {
  const points = new Set<string>();
  for (let i = 0; i + 1 < surfaceData.distances.length; i++) {
    for (let j = 0; j + 1 < surfaceData.radialVels.length; j++) {
      if (!isShotCell(surfaceData, i, j)) continue;
      for (const point of [`${i},${j}`, `${i + 1},${j}`, `${i},${j + 1}`, `${i + 1},${j + 1}`]) points.add(point);
    }
  }
  return points;
}

/**
 * The simulator's values of an output at every grid point and cell centre the robot may shoot from. At a pivot limit
 * only the pitch counts: the other outputs have their own polynomials there.
 */
function usableValues(surfaceData: SweepData, dataset: DatasetState, key: string, minAngle: number, maxAngle: number): FitSample[] {
  const checks: FitSample[] = [];
  const add = (distance: number, radialVelocity: number, outputs: Record<string, number>) => {
    const isFree = outputs.angle > minAngle + REGIME_MARGIN && outputs.angle < maxAngle - REGIME_MARGIN;
    if (isFree || key === "angle") checks.push({ distance, radialVelocity, value: outputs[key] });
  };
  for (const p of [...dataset.normal, ...dataset.min, ...dataset.max]) if (p.usable) add(p.distance, p.radialVelocity, p.outputs);
  const centers = surfaceData.cellCenters;
  centers?.distances.forEach((distance, i) => centers.radialVels.forEach((radialVelocity, j) => {
    if (isShotCell(surfaceData, i, j)) add(distance, radialVelocity, readPoint(centers, i, j)!);
  }));
  return checks;
}

function predict(modelState: ModelState, key: string, d: number, vr: number): number | null {
  const model = modelState.models[key];
  const degree = modelState.degrees[key];
  if (!model || degree === null) return null;
  return model.predict([getPolynomialFeatures(d, vr, degree).features])[0][0];
}

/**
 * How much the exported code's tolerance ellipse overshoots the real one at a point, along the velocity axis
 * (m/s) and the pitch axis (degrees). Computes what the exported ShootingModel computes there (the same pitch
 * clamp and regime choice) and compares it with the simulator: the robot's ellipse is centred on its fitted
 * setpoint, so the setpoint error eats into the tolerance along both axes, and the fitted tolerance itself
 * can be too wide.
 */
function fitErrorAt(
  models: Record<Regime, ModelState>, minAngle: number, maxAngle: number,
  d: number, vr: number, truth: Record<string, number>,
): { velocity: number; pitch: number } {
  const rawPitch = predict(models.normal, "angle", d, vr);
  if (rawPitch === null) return { velocity: Infinity, pitch: Infinity };
  const pitch = Math.min(maxAngle, Math.max(minAngle, rawPitch));
  const regime: Regime = pitch <= minAngle ? "min" : pitch >= maxAngle ? "max" : "normal";
  const speed = predict(models[regime], "velocity", d, vr);
  if (speed === null) return { velocity: Infinity, pitch: Infinity };

  const pitchError = Math.abs(pitch - truth.angle);
  const speedError = Math.abs(speed - truth.velocity);
  const tilt = (truth.toleranceEllipseAngle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(tilt)), sin = Math.abs(Math.sin(tilt));
  const tooWide = (key: string) => (predict(models[regime], key, d, vr) ?? 0) - truth[key];

  return {
    velocity: speedError * cos + pitchError * sin + Math.max(tooWide("toleranceVelPositive"), tooWide("toleranceVelNegative")),
    pitch: pitchError * cos + speedError * sin + Math.max(tooWide("toleranceAnglePositive"), tooWide("toleranceAngleNegative")),
  };
}

/**
 * Per grid cell, the largest fit error at its four corners and its centre (which the fit never saw), rounded
 * up: the robot takes these off its tolerances in that cell. Cells the robot never shoots in get 0.
 */
function computeCellMargins(surfaceData: SweepData, models: Record<Regime, ModelState>, minAngle: number, maxAngle: number) {
  const { distances, radialVels } = surfaceData;
  const velocity: number[][] = [];
  const pitch: number[][] = [];

  for (let i = 0; i + 1 < distances.length; i++) {
    velocity.push([]);
    pitch.push([]);
    for (let j = 0; j + 1 < radialVels.length; j++) {
      let worstVelocity = 0, worstPitch = 0;
      if (isShotCell(surfaceData, i, j)) {
        const points: [number, number, Record<string, number> | null][] = [
          [distances[i], radialVels[j], readPoint(surfaceData, i, j)],
          [distances[i + 1], radialVels[j], readPoint(surfaceData, i + 1, j)],
          [distances[i], radialVels[j + 1], readPoint(surfaceData, i, j + 1)],
          [distances[i + 1], radialVels[j + 1], readPoint(surfaceData, i + 1, j + 1)],
          [surfaceData.cellCenters!.distances[i], surfaceData.cellCenters!.radialVels[j], readPoint(surfaceData.cellCenters, i, j)],
        ];
        for (const [d, vr, truth] of points) {
          const error = fitErrorAt(models, minAngle, maxAngle, d, vr, truth!);
          worstVelocity = Math.max(worstVelocity, error.velocity);
          worstPitch = Math.max(worstPitch, error.pitch);
        }
      }
      velocity[i].push(isFinite(worstVelocity) ? Math.ceil(worstVelocity * 1000) / 1000 : 99);
      pitch[i].push(isFinite(worstPitch) ? Math.ceil(worstPitch * 1000) / 1000 : 99);
    }
  }
  return { velocity, pitch };
}

/** How far the exported code is from the simulator, at the points of one regime the robot may shoot from. */
function computeRegimeValidation(
  allData: DataPoint[],
  modelState: ModelState | null,
  minAngle: number,
  maxAngle: number,
  constantBounds: Record<string, number | null> = {}
): RegimeValidation | null {
  const data = allData.filter((p) => p.usable);
  if (!modelState || data.length === 0) return null;

  const metrics: Record<string, VariableValidation> = {};

  for (const key of VAR_KEYS) {
    const errors: number[] = [];
    let sumSq = 0;
    let ssTot = 0;
    const mean = data.reduce((s, p) => s + p.outputs[key], 0) / data.length;

    const model = modelState.models[key];
    const degree = modelState.degrees[key];
    const constantVal = constantBounds[key];

    for (const p of data) {
      let predicted: number;

      if (constantVal != null) {
        predicted = constantVal;
      } else if (model !== null && degree !== null) {
        const features = getPolynomialFeatures(p.distance, p.radialVelocity, degree).features;
        const raw = model.predict([features]);
        predicted = raw?.[0]?.[0];
        // The robot never aims past the pivot limits
        if (TARGET_VARIABLES[key].isBoundaryAxis) predicted = Math.min(maxAngle, Math.max(minAngle, predicted));
      } else {
        continue;
      }

      if (predicted == null || !isFinite(predicted)) continue;

      const actual = p.outputs[key];
      const err = Math.abs(predicted - actual);
      if (!isFinite(err)) continue;

      errors.push(err);
      sumSq += err * err;
      ssTot += (actual - mean) ** 2;
    }

    const r2 = ssTot === 0 ? 1 : 1 - sumSq / ssTot;
    metrics[key] = {
      error: withinShare(errors, 0.99).toFixed(3),
      maxError: withinShare(errors, 1).toFixed(3),
      rmse: Math.sqrt(sumSq / data.length).toFixed(3),
      r2: (r2 * 100).toFixed(2),
    };
  }

  return { metrics, count: data.length };
}

export default function SurfaceSweepView({
  isConnected,
  surfaceData,
  sendMessage,
  sharedConfig: currentConfig,
  isCalculating,
  calcProgress,
  eta,
  exportMechanism,
}: Props) {
  const [minDist, setMinDist] = usePersistedState("surface_minDist", 1);
  const [maxDist, setMaxDist] = usePersistedState("surface_maxDist", 8);
  const [distStep, setDistStep] = usePersistedState("surface_distStep", 0.2);
  const [minRadialVel, setMinRadialVel] = usePersistedState("surface_minRadialVel", -4);
  const [maxRadialVel, setMaxRadialVel] = usePersistedState("surface_maxRadialVel", 4);
  const [radialVelStep, setRadialVelStep] = usePersistedState("surface_radialVelStep", 0.2);
  const [simulationType, setSimulationType] = usePersistedState<SimulationType>("sweep_simulationType", "CENTER");

  const sweepBounds = { minDist, maxDist, distStep, minRadialVel, maxRadialVel, radialVelStep };
  // The sweep sets its own radial velocities, so the sidebar's does not make a surface out of date
  const settings = JSON.stringify({ ...settingsFor(simulationType, currentConfig), origin: { ...currentConfig.origin, radialVelocity: 0 }, simulationType, sweepBounds });
  const isStale = surfaceData?.settings != null && surfaceData.settings !== settings;
  // Fit and export with the settings the surface was made with. The sliders may have moved since, and new pivot or
  // flywheel limits on an old fit would be wrong robot code.
  const surfaceConfig = useMemo<SharedConfig | null>(() => (surfaceData?.settings ? JSON.parse(surfaceData.settings) : null), [surfaceData]);
  const sharedConfig = surfaceConfig ?? currentConfig;

  const boundaryKey = VAR_KEYS.find(k => TARGET_VARIABLES[k].isBoundaryAxis) || VAR_KEYS[0];

  const exportDataset = useMemo((): DatasetState => {
    const dataset: DatasetState = { normal: [], min: [], max: [] };
    if (!surfaceData?.distances || !surfaceData.radialVels) return dataset;

    const { distances, radialVels } = surfaceData;
    const usable = usablePoints(surfaceData);

    for (let i = 0; i < distances.length; i++) {
      for (let j = 0; j < radialVels.length; j++) {
        
        let isValid = true;
        const outputs: Record<string, number> = {};
        
        for (const key of VAR_KEYS) {
          const matrix = surfaceData[TARGET_VARIABLES[key].matrixKey];
          const val = matrix?.[i]?.[j];
          if (typeof val !== "number") isValid = false;
          outputs[key] = val;
        }

        if (!isValid) continue;

        const point: DataPoint = { distance: distances[i], radialVelocity: radialVels[j], outputs, usable: usable.has(`${i},${j}`) };
        const boundaryVal = outputs[boundaryKey];

        if (boundaryVal <= sharedConfig.hardware.minAngle + REGIME_MARGIN) {
          dataset.min.push(point);
        } else if (boundaryVal >= sharedConfig.hardware.maxAngle - REGIME_MARGIN) {
          dataset.max.push(point);
        } else {
          dataset.normal.push(point);
        }
      }
    }
    return dataset;
  }, [surfaceData, sharedConfig.hardware, boundaryKey]);


  const models = useMemo(() => {
    const { minAngle, maxAngle } = sharedConfig.hardware;
    const atLimit = (points: DataPoint[], limit: number, side: "min" | "max"): LimitSample[] =>
      points.map((p) => ({ distance: p.distance, radialVelocity: p.radialVelocity, limit, side }));
    return {
      normal: fitRegime(exportDataset.normal, "normal", {
        limits: [...atLimit(exportDataset.min, minAngle, "min"), ...atLimit(exportDataset.max, maxAngle, "max")],
        checks: (key) => usableValues(surfaceData, exportDataset, key, minAngle, maxAngle),
        minAngle, maxAngle,
      }),
      min: fitRegime(exportDataset.min, "min"),
      max: fitRegime(exportDataset.max, "max"),
    };
  }, [surfaceData, exportDataset, sharedConfig.hardware]);

  // The sweep grid the polynomials were fitted on, which of its cells the robot may shoot in, and each cell's
  // measured fit error. Read from the data, not the sliders, which may have moved since the sweep ran.
  const sweepGrid = useMemo((): SweepGrid | undefined => {
    if (!surfaceData?.distances?.length || !surfaceData.radialVels?.length) return undefined;
    const { distances, radialVels } = surfaceData;
    const shotCells = distances.slice(1).map((_: number, i: number) =>
      radialVels.slice(1).map((_: number, j: number) => (isShotCell(surfaceData, i, j) ? "1" : "0")).join("")
    );
    const margins = computeCellMargins(surfaceData, models, sharedConfig.hardware.minAngle, sharedConfig.hardware.maxAngle);
    return {
      distances, radialVelocities: radialVels, shotCells,
      cellVelocityMargins: margins.velocity, cellPitchMargins: margins.pitch,
    };
  }, [surfaceData, models, sharedConfig.hardware]);

  // What the exported polynomials say, only where the robot may shoot (null elsewhere). Further out they run off to
  // hundreds of m/s, which would squash everything else in the graphs flat.
  const values = useMemo(() => {
    if (!models.normal || !surfaceData?.distances?.length) return null;
    
    const usable = usablePoints(surfaceData);
    const result: Record<string, (number | null)[][]> = {};
    for (const key of VAR_KEYS) result[key] = [];

    const { minAngle, maxAngle } = sharedConfig.hardware;

    for (let j = 0; j < surfaceData.radialVels.length; j++) {
      const rows: Record<string, (number | null)[]> = {};
      for (const key of VAR_KEYS) rows[key] = [];

      for (let i = 0; i < surfaceData.distances.length; i++) {
        const d = surfaceData.distances[i];
        const vr = surfaceData.radialVels[j];
        
        if (!usable.has(`${i},${j}`)) {
          for (const key of VAR_KEYS) rows[key].push(null);
          continue;
        }

        const actualBoundary = surfaceData[TARGET_VARIABLES[boundaryKey].matrixKey][i][j];
        let regimeModel = models.normal;
        const cBounds: Record<string, number | null> = {};
        if (actualBoundary <= minAngle + REGIME_MARGIN) {
          regimeModel = models.min;
          cBounds[boundaryKey] = minAngle;
        } else if (actualBoundary >= maxAngle - REGIME_MARGIN) {
          regimeModel = models.max;
          cBounds[boundaryKey] = maxAngle;
        }

        // Generate the final values for all variables
        for (const key of VAR_KEYS) {
          try {
            // If this variable is clamped (like the Angle), push the constant and skip math
            if (cBounds[key] != null) {
              rows[key].push(cBounds[key]!);
              continue;
            }

            const model = regimeModel.models[key];
            const degree = regimeModel.degrees[key];

            if (model && degree !== null) {
              const f = getPolynomialFeatures(d, vr, degree).features;
              const val = model.predict([f])[0][0];
              rows[key].push(isFinite(val) ? val : (surfaceData[TARGET_VARIABLES[key].matrixKey]?.[i]?.[j] ?? 0));
            } else {
              rows[key].push(surfaceData[TARGET_VARIABLES[key].matrixKey]?.[i]?.[j] ?? 0);
            }
          } catch {
            rows[key].push(0);
          }
        }
      }
      for (const key of VAR_KEYS) result[key].push(rows[key]);
    }
    return result;
  }, [models, surfaceData, sharedConfig.hardware, boundaryKey]);

  const residuals = useMemo(() => {
    if (!values || !surfaceData?.distances) return null;
    const result: Record<string, (number | null)[][]> = {};

    for (const key of VAR_KEYS) {
      result[key] = [];
      const matrixKey = TARGET_VARIABLES[key].matrixKey;
      for (let j = 0; j < surfaceData.radialVels.length; j++) {
        const row: (number | null)[] = [];
        for (let i = 0; i < surfaceData.distances.length; i++) {
          const act = surfaceData[matrixKey]?.[i]?.[j];
          const pre = values[key][j]?.[i];
          row.push(act != null && pre != null ? Math.abs(pre - act) : null);
        }
        result[key].push(row);
      }
    }
    return result;
  }, [values, surfaceData]);

  const validation = useMemo((): ValidationResult => {
    const { minAngle, maxAngle } = sharedConfig.hardware;
    return {
      normal: computeRegimeValidation(exportDataset.normal, models.normal, minAngle, maxAngle),
      min: computeRegimeValidation(exportDataset.min, models.min, minAngle, maxAngle, { [boundaryKey]: minAngle }),
      max: computeRegimeValidation(exportDataset.max, models.max, minAngle, maxAngle, { [boundaryKey]: maxAngle }),
    };
  }, [exportDataset, models, sharedConfig.hardware, boundaryKey]);

  const [resultRef, scrollToProgress] = useScrollToProgress();
  const handleCalculate = () => {
    if (!isConnected || isCalculating) return;
    sendMessage(
      {
        type: "surface",
        data: {
          simulationType,
          ...currentConfig,
          physicalValues: physicalValuesOf(currentConfig),
          sweepBounds,
          settings,
        },
      },
      true
    );
    scrollToProgress();
  };

  const distPoints = Math.max(0, Math.floor((maxDist - minDist) / distStep + 1e-9) + 1);
  const velPoints = Math.max(0, Math.floor((maxRadialVel - minRadialVel) / radialVelStep + 1e-9) + 1);
  const totalPoints = distPoints * velPoints;
  const hasData = exportDataset.normal.length + exportDataset.min.length + exportDataset.max.length > 0;

  return (
    <div className="surface-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Surface map</h2>
            <span className="view-meta">
              Solves every distance × radial velocity pair, fits polynomials, and exports them as robot code.
              {SOLVES_HERE && " This can take many minutes on a phone: the PC app is much faster."}
            </span>
          </div>
          <button
            className="calculate-btn"
            onClick={handleCalculate}
            disabled={!isConnected || isCalculating}
            title={!isConnected ? "Waiting for the solver" : undefined}
          >
            <span className="icon"><Play size={14} /></span>
            {isCalculating ? "Running…" : "Generate surface"}
          </button>
        </div>

        <div className="charts-content" ref={resultRef}>
          {isCalculating && (
            <ProgressOverlay
              progress={calcProgress}
              eta={eta}
              message={`Solving ${totalPoints.toLocaleString()} grid points`}
            />
          )}

          {isStale && !isCalculating && (
            <StaleNote>
              The code and charts below still use the settings this surface was made with. Generate it again to update them.
            </StaleNote>
          )}

          <SurfaceSweepCharts
            data={surfaceData}
            values={values}
            residuals={residuals}
            validation={validation}
            models={models}
            hardware={sharedConfig.hardware}
          >
            {hasData && (
              <CodeExporter
                models={models}
                sharedConfig={sharedConfig}
                sweepGrid={sweepGrid}
                mechanism={exportMechanism}
                datasetCounts={{
                  normal: exportDataset.normal.length,
                  min: exportDataset.min.length,
                  max: exportDataset.max.length,
                }}
              />
            )}
          </SurfaceSweepCharts>
        </div>
      </div>

      <aside className="tab-sidebar" aria-label="Surface settings">
        <h2 className="sidebar-title">Surface settings</h2>

        <div className="tab-config-card">
          <h3>Aim mode</h3>
          <SimulationTypeToggle value={simulationType} onChange={setSimulationType} />
        </div>

        <div className="tab-config-card">
          <h3>Distance</h3>
          <div className="control-pair">
            <ControlSlider label="From" value={minDist} min={0.5} max={maxDist - 1} step={0.5} unit="m" onChange={setMinDist} />
            <ControlSlider label="To" value={maxDist} min={minDist + 1} max={20} step={0.5} unit="m" onChange={setMaxDist} />
          </div>
          <ControlSlider label="Step" value={distStep} min={0.05} max={1} step={0.05} unit="m" onChange={setDistStep} />
        </div>

        <div className="tab-config-card">
          <h3>Radial velocity</h3>
          <div className="control-pair">
            <ControlSlider label="From" value={minRadialVel} min={-6} max={maxRadialVel - 0.5} step={0.5} unit="m/s" onChange={setMinRadialVel} />
            <ControlSlider label="To" value={maxRadialVel} min={minRadialVel + 0.5} max={6} step={0.5} unit="m/s" onChange={setMaxRadialVel} />
          </div>
          <ControlSlider label="Step" value={radialVelStep} min={0.05} max={1} step={0.05} unit="m/s" onChange={setRadialVelStep} />
        </div>

        <div className="sweep-info">
          <p>
            <span className="big">{distPoints} × {velPoints}</span> = {totalPoints.toLocaleString()} points
          </p>
          {totalPoints > 5000 && (
            <p className="hint warn">Large grid. Expect a long run, especially above Balanced resolution.</p>
          )}
          {hasData && (
            <div className="regime-list">
              <span>Free pitch</span><b>{exportDataset.normal.length}</b>
              <span>At min pitch</span><b>{exportDataset.min.length}</b>
              <span>At max pitch</span><b>{exportDataset.max.length}</b>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
