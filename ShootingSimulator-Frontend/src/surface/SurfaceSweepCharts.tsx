import PlotlyComponent from "react-plotly.js";
import { useMemo, type ReactNode } from "react";
import type { ModelState } from "./CodeExporter";
import { 
  type ValidationResult, 
  type RegimeValidation, 
} from "./SurfaceSweepView";
import { PHONE, useMediaQuery } from "../hooks/useMediaQuery";
import { getQualityColor, SHOT_ONLY_KEYS, TARGET_VARIABLES, VAR_KEYS } from "./shooterConfig";

interface SurfaceSweepChartsProps {
  data: any;
  /** The polynomials, null where the robot never shoots. */
  values: Record<string, (number | null)[][]> | null;
  residuals: Record<string, (number | null)[][]> | null;
  validation: ValidationResult;
  models: {
    normal: ModelState | null;
    min: ModelState | null;
    max: ModelState | null;
  };
  hardware: { minAngle: number; maxAngle: number }; // <-- Added hardware prop
  /** Goes between the accuracy table and the charts. */
  children?: ReactNode;
}

const Plot = (PlotlyComponent as any).default || PlotlyComponent;

const makeScene = (zTitle: string, isPhone: boolean): Partial<Plotly.Scene> => ({
  xaxis: {
    title: { text: "Distance (m)" },
    gridcolor: "rgba(255,252,235,0.08)",
    backgroundcolor: "#121211",
    showbackground: true,
    tickfont: { color: "#a3a29a", size: 10 },
  },
  yaxis: {
    title: { text: "Radial vel (m/s)" },
    gridcolor: "rgba(255,252,235,0.08)",
    backgroundcolor: "#121211",
    showbackground: true,
    tickfont: { color: "#a3a29a", size: 10 },
  },
  zaxis: {
    title: { text: zTitle },
    gridcolor: "rgba(255,252,235,0.08)",
    backgroundcolor: "#121211",
    showbackground: true,
    tickfont: { color: "#a3a29a", size: 10 },
  },
  // On a phone from further away, or its sides are cut off
  camera: isPhone ? { eye: { x: 1.95, y: 1.95, z: 1.15 }, center: { x: 0, y: 0, z: -0.2 } } : { eye: { x: 1.6, y: 1.6, z: 1.1 } },
});

const baseLayout: Partial<Plotly.Layout> = {
  autosize: true,
  paper_bgcolor: "transparent",
  plot_bgcolor: "transparent",
  font: { color: "#a3a29a", family: "Cascadia Mono, Consolas, monospace", size: 11 },
  margin: { l: 0, r: 0, b: 0, t: 28 },
  hovermode: "closest",
  legend: {
    x: 0.02,
    y: 0.98,
    bgcolor: "rgba(25,25,23,0.9)",
    bordercolor: "rgba(255,252,235,0.11)",
    borderwidth: 1,
    font: { size: 11 },
  },
};

const plotConfig = {
  displayModeBar: true,
  modeBarButtonsToRemove: [
    "toImage",
    "sendDataToCloud",
    "hoverClosest3d",
  ] as any[],
  displaylogo: false,
  responsive: true,
};

const ERROR_COLORS: [number, string][] = [
  [0, "#003300"],
  [0.05, "#00aa44"],
  [0.4, "#ffd740"],
  [1, "#ff5252"],
];
/** Points without an error, because the robot never shoots there, are drawn grey: just under 0, as a share of the worst error shown. */
const NO_ERROR = -0.05;
const NO_ERROR_COLOR = "#4a4a47";
const ERROR_COLORS_WITH_GREY: [number, string][] = [
  [0, NO_ERROR_COLOR],
  [0.04, NO_ERROR_COLOR],
  ...ERROR_COLORS.map(([share, color]): [number, string] => [(share - NO_ERROR) / (1 - NO_ERROR), color]),
];

// Colorscale for the regimes
const regimeColorscale = [
  [0, "#448aff"],   // Min regime (Blue)
  [0.01, "#ffffff"], // Normal regime (White)
  [0.5, "#ffffff"], // Normal regime (White)
  [0.99, "#ffffff"], // Normal regime (White)
  [1, "#ff9100"],   // Max regime (Orange)
];

export default function SurfaceSweepCharts({
  data,
  values,
  residuals,
  validation,
  models,
  hardware,
  children,
}: SurfaceSweepChartsProps) {
  const { distances, radialVels, angleMatrix, velocityMatrix } = data;
  const isPhone = useMediaQuery(PHONE);

  if (!distances || !radialVels || !angleMatrix || !velocityMatrix) {
    return (
      <div className="empty-state boxed">
        <strong>No surface yet</strong>
        Pick the distance and radial velocity ranges, then press Generate surface.
      </div>
    );
  }

  const transposedData = useMemo(() => {
    const result: Record<string, (number | null)[][]> = {};
    for (const key of VAR_KEYS) {
      result[key] = [];
      const matrixKey = TARGET_VARIABLES[key].matrixKey;
      for (let j = 0; j < radialVels.length; j++) {
        const row: (number | null)[] = [];
        for (let i = 0; i < distances.length; i++) {
          // Next to the last safe shot these fall straight to 0: a wall that means nothing and hides the rest
          const isMeaningless = SHOT_ONLY_KEYS.includes(key) && values?.[key][j][i] === null;
          row.push(isMeaningless ? null : data[matrixKey]?.[i]?.[j] ?? null);
        }
        result[key].push(row);
      }
    }
    return result;
  }, [distances, radialVels, data, values]);

  // Generate a matrix that identifies which regime every coordinate belongs to
  const regimeMatrix = useMemo(() => {
    if (!values || !hardware) return null;
    
    // Find the boundary key (e.g., 'angle') that dictates the regimes
    const boundaryKey = VAR_KEYS.find(k => TARGET_VARIABLES[k].isBoundaryAxis) || VAR_KEYS[0];
    const bValues = values[boundaryKey];
    if (!bValues) return null;

    const matrix: number[][] = [];
    for (let j = 0; j < bValues.length; j++) {
      const row: number[] = [];
      for (let i = 0; i < bValues[j].length; i++) {
        const val = bValues[j][i];
        if (val === null) {
          row.push(0.5);
          continue;
        }
        
        // Map to 0 (Min), 0.5 (Normal), or 1 (Max) for the custom colorscale
        if (val <= hardware.minAngle + 0.05) row.push(0);
        else if (val >= hardware.maxAngle - 0.05) row.push(1);
        else row.push(0.5);
      }
      matrix.push(row);
    }
    return matrix;
  }, [values, hardware]);

  const hoverTexts = useMemo(() => {
    const result: Record<string, string[][]> = {};
    for (const key of VAR_KEYS) {
      const config = TARGET_VARIABLES[key];
      
      result[key] = transposedData[key].map((row, j) =>
        row.map((zVal, i) => {
          if (zVal === null) return "";
          const err = residuals?.[key][j][i] ?? null;
          const errStr = err !== null ? `Error: ${err.toFixed(3)}${config.unit}` : "The robot never shoots here";
          return `Distance: ${distances[i]}m<br>Radial Vel: ${radialVels[j]}m/s<br>${config.name}: ${zVal.toFixed(2)}${config.unit}<br>${errStr}`;
        })
      );
    }
    return result;
  }, [transposedData, residuals, distances, radialVels]);
  
  // Updated trace to accept the regime color matrix
  const polynomialSurfaceTrace = (z: (number | null)[][], name: string, colors: number[][] | null) => ({
    z, x: distances, y: radialVels, type: "surface" as const,
    surfacecolor: colors || undefined,
    colorscale: colors ? regimeColorscale : [[0, "#ffffff"], [1, "#ffffff"]],
    cmin: 0, cmax: 1, // Locks the colorscale mapping to exactly 0, 0.5, and 1
    name, 
    opacity: 0.3, // Bumped up slightly so colors are visible over the simulated data
    showscale: false, 
    hoverinfo: "skip" as const,
    contours: { 
      x: { show: true, color: "#ffffff", width: 1 }, 
      y: { show: true, color: "#ffffff", width: 1 }, 
      z: { show: false } 
    },
  });

  return (
    <div>
      {(validation.normal || validation.min || validation.max) && (
        <AccuracyPanel validation={validation} models={models} />
      )}
      {children}
      <div className="surface-grid">
        {VAR_KEYS.map((key) => {
          const config = TARGET_VARIABLES[key];
          const hasGrey = !SHOT_ONLY_KEYS.includes(key);
          return (
            <section key={key} className="view-panel">
              <header className="panel-header">
                <h3 className="panel-title">{config.name}</h3>
                <span className="panel-sub">colour: fit error · mesh: polynomial{hasGrey && " · grey: never shoots"}</span>
              </header>
              <Plot
                data={[
                  {
                    z: transposedData[key],
                    surfacecolor: residuals?.[key].map((row) => row.map((err) => err ?? NO_ERROR * config.thresholds.acceptable)),
                    text: hoverTexts[key],
                    hoverinfo: "text",
                    cmin: hasGrey ? NO_ERROR * config.thresholds.acceptable : 0,
                    cmax: config.thresholds.acceptable, 
                    x: distances,
                    y: radialVels,
                    type: "surface",
                    colorscale: hasGrey ? ERROR_COLORS_WITH_GREY : ERROR_COLORS,
                    name: "Simulated",
                    colorbar: {
                      title: { text: `Error (${config.unit})`, side: isPhone ? "top" : "right" }, thickness: 12, len: 0.7, tickfont: { color: "#a3a29a", size: 10 },
                      // Under the graph, which needs the whole width
                      ...(isPhone && { orientation: "h", x: 0.5, y: 0, yanchor: "top", thickness: 8, len: 0.9 }),
                    },
                    hovertemplate: "%{text}<extra></extra>",
                  },
                  ...(values?.[key] ? [polynomialSurfaceTrace(values[key], "Polynomial", regimeMatrix)] : []),
                ]}
                layout={{
                  ...baseLayout,
                  ...(isPhone && { font: { ...baseLayout.font, family: "system-ui, sans-serif" }, margin: { l: 0, r: 0, b: 50, t: 0 } }),
                  scene: makeScene(`${config.name} (${config.unit})`, isPhone),
                }}
                config={isPhone ? { ...plotConfig, displayModeBar: false } : plotConfig}
                useResizeHandler
                style={{ width: "100%", flex: 1, minHeight: isPhone ? 380 : 560 }}
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}

const QUALITY_LABEL: Record<string, string> = {
  "#00e676": "Fit is excellent",
  "#ffd740": "Fit is acceptable",
  "#ff5252": "Fit is poor",
};

// Map the raw quality colours from shooterConfig onto the app palette
const QUALITY_TONE: Record<string, string> = {
  "#00e676": "var(--status-good)",
  "#ffd740": "var(--status-warn)",
  "#ff5252": "var(--status-bad)",
};

function worstQuality(metrics: RegimeValidation["metrics"]) {
  let worst = "#00e676";
  for (const key of VAR_KEYS) {
    const color = getQualityColor(key, parseFloat(metrics[key]?.error || "0"));
    if (color === "#ff5252") worst = "#ff5252";
    else if (color === "#ffd740" && worst !== "#ff5252") worst = "#ffd740";
  }
  return worst;
}

function AccuracyPanel({ validation, models }: { validation: ValidationResult; models: any }) {
  const regimes: { label: string; data: RegimeValidation | null; model: ModelState | null }[] = [
    { label: "Free pitch", data: validation.normal, model: models.normal },
    { label: "At min pitch", data: validation.min, model: models.min },
    { label: "At max pitch", data: validation.max, model: models.max },
  ];
  const found = regimes.flatMap((r) => (r.data ? [worstQuality(r.data.metrics)] : []));
  const worst = ["#ff5252", "#ffd740"].find((color) => found.includes(color)) ?? "#00e676";

  return (
    <section className="accuracy">
      <div className="accuracy-head">
        <span className="quality-dot" style={{ background: QUALITY_TONE[worst] }} />
        <h3 className="panel-title">Polynomial fit accuracy</h3>
        <span className="panel-sub">{QUALITY_LABEL[worst]} · error that 99% of the points the robot may shoot from stay within</span>
      </div>

      <div className="accuracy-scroll">
        <table className="accuracy-table">
          <thead>
            <tr>
              <th>Output</th>
              {regimes.map((r) => (
                <th key={r.label}>
                  {r.label}
                  <span className="th-sub">{r.data ? `${r.data.count.toLocaleString()} pts` : "no points"}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {VAR_KEYS.map((key) => {
              const config = TARGET_VARIABLES[key];
              return (
                <tr key={key}>
                  <td className="var-name">{config.name}</td>
                  {regimes.map((r) => {
                    const m = r.data?.metrics[key];
                    if (!m || !r.model) return <td key={r.label} className="na">—</td>;
                    const deg = r.model.degrees[key];
                    const tone = QUALITY_TONE[getQualityColor(key, parseFloat(m.error))];
                    return (
                      <td key={r.label} title={`Worst point ${m.maxError}${config.unit}, RMSE ${m.rmse}${config.unit}, ${deg === null ? "held at the limit" : `R² ${m.r2}%, degree ${deg}`}`}>
                        <span className="cell">
                          <span className="quality-dot" style={{ background: tone }} />
                          <b>{m.error}{config.unit === "°" ? "" : " "}{config.unit}</b>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
