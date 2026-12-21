import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import { ChartTooltip } from "../components/ChartParts";
import { liftFromSpin, liftValueOf, type AerodynamicParams } from "../types";
import { STATUS_LABEL, STATUS_TONE, type CalibrationResult, type Determination, type Mechanism, type ParsedShot } from "./calibration";

interface Props {
  result: CalibrationResult;
  shots: ParsedShot[];
  mechanism: Mechanism;
  aerodynamics: AerodynamicParams;
  onApply: (values: Partial<AerodynamicParams>) => void;
}

const usable = (d: Determination) => d.status === "FITTED" || d.status === "LOOSE";
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** {@code current}: the sidebar's value now, or null when it is not comparable (the shape changed since the fit). */
function FlightStat({ label, d, current, digits }: { label: string; d: Determination; current: number | null; digits: number }) {
  const range = d.low != null && d.high != null && d.status !== "KEPT"
    ? `fits from ${d.low.toFixed(digits)} to ${d.high.toFixed(digits)}`
    : null;
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{d.value.toFixed(digits)}</span>
      <span className="calib-status" style={{ color: STATUS_TONE[d.status] }}>
        {STATUS_LABEL[d.status]}
        {usable(d) && current != null && round3(d.value) !== round3(current) ? ` (now ${current})` : ""}
      </span>
      {range && <span className="hint">{range}</span>}
    </div>
  );
}

export default function CalibrationResults({ result, shots, mechanism, aerodynamics, onApply }: Props) {
  const standing = result.shots.flatMap((s, i) => (s.eta != null && shots[i]?.radialVelocity === 0 ? [{ hood: shots[i].hood, eta: s.eta }] : []));
  const driving = result.shots.flatMap((s, i) => (s.eta != null && shots[i] && shots[i].radialVelocity !== 0 ? [{ hood: shots[i].hood, eta: s.eta }] : []));
  const line = [
    { hood: result.minHood, fit: result.etaAtMinHood },
    { hood: result.maxHood, fit: result.etaAtMaxHood },
  ];

  // The fit belongs to the shape it was run for; after a shape change its values would land in the wrong place.
  const sameShape = result.shape === aerodynamics.shape;
  const spinLift = liftFromSpin(result.shape);
  const liftName = spinLift ? "spin" : "lift coeff.";
  const currentLift = liftValueOf(aerodynamics);
  const newDrag = usable(result.drag) ? round3(result.drag.value) : null;
  const newLift = usable(result.lift) ? round3(result.lift.value) : null;
  const changes: Partial<AerodynamicParams> = {};
  const changeNames: string[] = [];
  if (sameShape && newDrag != null && newDrag !== round3(aerodynamics.dragCoeff)) {
    changes.dragCoeff = newDrag;
    changeNames.push(`drag ${newDrag}`);
  }
  if (sameShape && newLift != null && newLift !== round3(currentLift)) {
    if (spinLift) changes.spinRPSPerMS = newLift;
    else changes.liftCoeff = newLift;
    changeNames.push(`${liftName} ${newLift}`);
  }
  const hasChanges = changeNames.length > 0;

  const slope = result.eta.slope;
  const snippet = [
    "// From the exported model's pitch and exit speed to the shooter's setpoints (from calibration)",
    `double hoodDegrees = (pitchDegrees - ${mechanism.pitchAtZero}) / ${mechanism.pitchPerHoodDegree};`,
    "// Wheel efficiency = exit speed / wheel surface speed, by hood angle (from calibration)",
    `double eta = ${result.etaAtMinHood.toFixed(4)} + (hoodDegrees - ${result.minHood.toFixed(1)}) * ${slope.toFixed(5)};`,
    `// hood ${result.minHood.toFixed(1)}° -> ${result.etaAtMinHood.toFixed(3)},  hood ${result.maxHood.toFixed(1)}° -> ${result.etaAtMaxHood.toFixed(3)}`,
    "double wheelSurfaceSpeed = exitSpeed / eta;",
  ].join("\n");

  const speed = result.speedCheck;
  const speedTone = !speed.enoughData ? "var(--text-tertiary)" : speed.significant ? "var(--status-warn)" : "var(--status-good)";

  return (
    <>
      <section className="view-panel calib-summary">
        <header className="panel-header">
          <h3 className="panel-title">Result</h3>
          <span className="panel-sub">
            {result.explainedShots} of {shots.length} shots explained · typical miss {(result.rms * 100).toFixed(1)} cm
          </span>
        </header>

        <div className="calib-stats">
          <div className="stat">
            <span className="stat-label">Wheel efficiency</span>
            <span className="stat-value">
              {result.etaAtMinHood.toFixed(3)}
              {Math.abs(slope) > 0 && <> → {result.etaAtMaxHood.toFixed(3)}</>}
            </span>
            <span className="hint">
              {Math.abs(slope) > 0
                ? `hood ${result.minHood.toFixed(1)}° to ${result.maxHood.toFixed(1)}°`
                : "one value: all shots used about the same hood angle"}
            </span>
          </div>
          <FlightStat label="Drag coefficient" d={result.drag} current={sameShape ? aerodynamics.dragCoeff : null} digits={2} />
          <FlightStat
            label={spinLift ? "Spin (lift)" : "Lift coefficient"}
            d={result.lift}
            current={sameShape ? currentLift : null}
            digits={spinLift ? 2 : 3}
          />
          <div className="stat">
            <span className="stat-label">Typical miss after fitting</span>
            <span className="stat-value">
              {(result.rms * 100).toFixed(1)}
              <small>cm</small>
            </span>
            <span className="hint">about your measuring error is as good as it gets</span>
          </div>
        </div>

        <div className="calib-actions">
          <button className="calculate-btn" onClick={() => onApply(changes)} disabled={!hasChanges}>
            {hasChanges ? "Use these drag and lift values" : sameShape ? "Config already uses these values" : "Shape changed since this fit"}
          </button>
          <span className="hint">
            {!sameShape
              ? `Fitted for a ${result.shape.toLowerCase()}, but the sidebar now has a ${aerodynamics.shape.toLowerCase()}. Calibrate again to use it.`
              : hasChanges
                ? `Sets ${changeNames.join(" and ")} in the sidebar. Re-export afterwards.`
                : "Values marked “not enough data” are never applied."}
          </span>
        </div>

        <p className="calib-speed" style={{ borderColor: speedTone }}>
          <b style={{ color: speedTone }}>Wheel speed check.</b> {speed.message}
        </p>
      </section>

      <section className="view-panel calib-chart">
        <header className="panel-header">
          <h3 className="panel-title">Wheel efficiency by hood angle</h3>
          <span className="panel-sub">each dot is one shot; the line is what the robot should use</span>
        </header>
        <div style={{ flexGrow: 1, minHeight: 0 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="hood" type="number" domain={["dataMin - 1", "dataMax + 1"]} {...axisProps} unit="°" tickFormatter={(v: number) => v.toFixed(0)} />
              <YAxis type="number" domain={["auto", "auto"]} {...axisProps} width={56} tickFormatter={(v: number) => v.toFixed(2)} />
              <Tooltip content={<ChartTooltip title={(label) => `Hood ${Number(label).toFixed(1)}°`} />} cursor={{ stroke: CHART.axis }} />
              <Legend wrapperStyle={legendStyle} />
              <Line data={line} dataKey="fit" name="Fitted line" stroke={CHART.accent} strokeWidth={2.5} dot={false} isAnimationActive={false} />
              <Scatter data={standing} dataKey="eta" name="Standing" fill={CHART.blue} isAnimationActive={false} />
              <Scatter data={driving} dataKey="eta" name="Driving" fill={CHART.orange} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="view-panel calib-robot">
        <header className="panel-header">
          <h3 className="panel-title">For the robot code</h3>
          <button className="btn-secondary" onClick={() => void navigator.clipboard?.writeText(snippet)}>Copy</button>
        </header>
        <pre className="calib-code">{snippet}</pre>
        <p className="hint">
          The exported model gives exit speed and pitch; this turns the exit speed into the flywheel's surface speed at
          the hood angle the shot uses.
        </p>
      </section>
    </>
  );
}
