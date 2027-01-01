import type { ReactNode } from "react";
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import { ChartTooltip } from "../components/ChartParts";
import { liftFromSpin, liftValueOf, type AerodynamicParams, type HardwareLimits } from "../types";
import type { ExportMechanism } from "../surface/mechanismExport";
import { ENOUGH_AT_EACH_HEIGHT, STATUS_LABEL, STATUS_TONE, efficiencyAt, isStanding, realMechanism, type CalibrationResult, type Determination, type Mechanism, type ParsedShot } from "./calibration";

interface Props {
  result: CalibrationResult;
  shots: ParsedShot[];
  aerodynamics: AerodynamicParams;
  hardware: HardwareLimits;
  onApply: (values: Partial<AerodynamicParams>) => void;
  /** The hood-to-pitch line in the settings now (the fit used result.mechanism). */
  currentMechanism: Mechanism;
  /** The calibration the robot export uses now (null: not calibrated). */
  exportMechanism: ExportMechanism | null;
  onUseInExport: (mechanism: ExportMechanism) => void;
  /** Comes right after the summary. */
  children?: ReactNode;
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/** The export's calibration from this fit, rounded to what matters. */
function toExportMechanism(result: CalibrationResult): ExportMechanism {
  return {
    ...realMechanism(result),
    hoodRef: round(result.eta.hoodRef, 2),
    efficiencyAtRef: round(result.eta.atRef, 5),
    efficiencyPerHoodDegree: round(result.eta.slope, 6),
    extraSpeed: round(result.extraSpeed.value, 3),
    minHood: round(result.minHood, 2),
    maxHood: round(result.maxHood, 2),
    source: {
      date: new Date().toISOString().slice(0, 10),
      shots: result.explainedShots,
      typicalMissCm: round(result.rms * 100, 1),
    },
  };
}

/** Same conversion, whenever and from however many shots it was made. */
const sameConversion = (a: ExportMechanism, b: ExportMechanism) =>
  a.pitchAtZero === b.pitchAtZero && a.pitchPerHoodDegree === b.pitchPerHoodDegree && a.hoodRef === b.hoodRef
  && a.efficiencyAtRef === b.efficiencyAtRef && a.efficiencyPerHoodDegree === b.efficiencyPerHoodDegree
  && (a.extraSpeed ?? 0) === (b.extraSpeed ?? 0)
  && a.minHood === b.minHood && a.maxHood === b.maxHood;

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

/** How far off the hood's angle is, or how to find out. */
function HoodStat({ d }: { d: Determination }) {
  const offset = round(d.value, 1);
  const signed = (v: number) => (round(v, 1) === 0 ? "0°" : `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(1)}°`);
  if (d.status === "KEPT" || d.low == null || d.high == null) {
    return (
      <div className="stat">
        <span className="stat-label">Hood's real angle</span>
        <span className="stat-value">?</span>
        <span className="calib-status" style={{ color: STATUS_TONE.LOOSE }}>not checked</span>
        <span className="hint">
          {d.status === "KEPT" ? "tick it under “Also fit”" : `needs ${ENOUGH_AT_EACH_HEIGHT} or more shots measured on the floor and at the target's height`}
        </span>
      </div>
    );
  }
  return (
    <div className="stat">
      <span className="stat-label">Hood's real angle</span>
      <span className="stat-value">{usable(d) ? signed(d.value) : "?"}</span>
      <span className="calib-status" style={{ color: STATUS_TONE[d.status] }}>{STATUS_LABEL[d.status]}</span>
      <span className="hint">
        {usable(d) && Math.abs(offset) >= 0.1 && `the ball leaves ${offset > 0 ? "steeper" : "flatter"} than the hood says; `}
        fits from {signed(d.low)} to {signed(d.high)}
      </span>
    </div>
  );
}

/** How the efficiency changes with wheel speed, or how to find out. */
function WheelSpeedNote({ result }: { result: CalibrationResult }) {
  const { extraSpeed, minWheel, maxWheel } = result;
  const isKnown = usable(extraSpeed);
  const hood = (result.minHood + result.maxHood) / 2;
  const [slow, fast] = [efficiencyAt(result, hood, minWheel), efficiencyAt(result, hood, maxWheel)];
  const isSame = Math.abs(slow - fast) < 0.01 * slow;
  const tone = isKnown ? "var(--status-good)" : extraSpeed.status === "KEPT" ? "var(--text-tertiary)" : "var(--status-warn)";
  const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
  return (
    <p className="calib-speed" style={{ borderColor: tone }}>
      <b style={{ color: tone }}>Slow and fast wheel.</b>{" "}
      {!isKnown
        ? extraSpeed.status === "KEPT"
          ? "Not checked: tick it under “Also fit”."
          : `Your shots can't tell whether the ball gets another share of the wheel's speed when the wheel is faster. If it does, far shots miss. Fire one slow and one fast shot at every hood angle, 4 m/s or more apart${result.hoodOffset.low == null ? ", and measure some at both heights" : ""}.`
        : isSame
          ? `The ball gets the same share of the wheel's speed from ${minWheel.toFixed(1)} to ${maxWheel.toFixed(1)} m/s.`
          : `The ball gets ${percent(slow)} of the wheel's speed at ${minWheel.toFixed(1)} m/s and ${percent(fast)} at ${maxWheel.toFixed(1)} m/s. The robot export counts on it.`}
    </p>
  );
}

export default function CalibrationResults({
  result, shots, aerodynamics, hardware, onApply, currentMechanism, exportMechanism, onUseInExport, children,
}: Props) {
  // Everything for one wheel speed, or shots with a slow and a fast wheel would not be on one line
  const wheel = (result.minWheel + result.maxWheel) / 2;
  const dots = (kind: (shot: ParsedShot) => boolean) => result.shots.flatMap((s, i) => {
    const shot = shots[i];
    if (s.eta == null || s.leftOut || !shot || !kind(shot)) return [];
    return [{ hood: shot.hood, eta: s.eta + result.extraSpeed.value * (1 / wheel - 1 / shot.wheelSpeed) }];
  });
  const standing = dots(isStanding);
  const driving = dots((shot) => !isStanding(shot));
  const line = [result.minHood, result.maxHood].map((hood) => ({ hood, fit: efficiencyAt(result, hood, wheel) }));
  const changesWithWheel = result.extraSpeed.value !== 0;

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
  const movedLimit = (limit: number) => round(limit + result.hoodOffset.value, 1);

  // The robot export's hood and wheel conversion.
  const forExport = toExportMechanism(result);
  const fitMechanism = result.mechanism;
  const mechanismChanged = fitMechanism.pitchAtZero !== currentMechanism.pitchAtZero
    || fitMechanism.pitchPerHoodDegree !== currentMechanism.pitchPerHoodDegree;
  const exportBlocker = result.explainedShots === 0 ? "No shot could be explained, so there is no efficiency to use."
    : fitMechanism.pitchPerHoodDegree === 0 ? "The hood-to-pitch line needs a non-zero slope."
    : forExport.efficiencyAtRef <= 0 ? "The fitted efficiency is not positive; check the shots."
    : mechanismChanged ? "The hood-to-pitch line changed since this fit. Calibrate again."
    : null;
  const alreadyInExport = exportBlocker == null && exportMechanism != null && sameConversion(exportMechanism, forExport);
  const sign = (v: number) => (v < 0 ? "−" : "+");
  const conversion = [
    `pitch      = ${forExport.pitchAtZero} ${sign(forExport.pitchPerHoodDegree)} ${Math.abs(forExport.pitchPerHoodDegree)} × hood`,
    ...(forExport.extraSpeed ? [`exit speed = efficiency × wheel surface speed ${sign(forExport.extraSpeed)} ${Math.abs(forExport.extraSpeed)}`] : ["exit speed = efficiency × wheel surface speed"]),
    `efficiency = ${forExport.efficiencyAtRef} ${sign(forExport.efficiencyPerHoodDegree)} ${Math.abs(forExport.efficiencyPerHoodDegree)} × (hood − ${forExport.hoodRef})`
      + `   (held outside hood ${forExport.minHood}° to ${forExport.maxHood}°)`,
  ].join("\n");

  return (
    <>
      <section className="view-panel calib-summary">
        <header className="panel-header">
          <h3 className="panel-title">Result</h3>
          <span className="panel-sub">
            {result.explainedShots} of {shots.length} shots used · typical miss {(result.rms * 100).toFixed(1)} cm
          </span>
        </header>

        <div className="calib-stats">
          <div className="stat">
            <span className="stat-label">Wheel efficiency</span>
            <span className="stat-value">
              {line[0].fit.toFixed(3)}
              {Math.abs(slope) > 0 && <> → {line[1].fit.toFixed(3)}</>}
            </span>
            <span className="hint">
              {Math.abs(slope) > 0
                ? `hood ${result.minHood.toFixed(1)}° to ${result.maxHood.toFixed(1)}°`
                : "one value: all shots used about the same hood angle"}
              {changesWithWheel && `, wheel at ${wheel.toFixed(1)} m/s`}
            </span>
          </div>
          <FlightStat label="Drag coefficient" d={result.drag} current={sameShape ? aerodynamics.dragCoeff : null} digits={2} />
          <FlightStat
            label={spinLift ? "Spin (lift)" : "Lift coefficient"}
            d={result.lift}
            current={sameShape ? currentLift : null}
            digits={spinLift ? 2 : 3}
          />
          <HoodStat d={result.hoodOffset} />
          <div className="stat">
            <span className="stat-label">Typical miss after fitting</span>
            <span className="stat-value">
              {(result.rms * 100).toFixed(1)}
              <small>cm</small>
            </span>
            <span className="hint">your measuring error, and how much the balls differ</span>
          </div>
        </div>

        {usable(result.hoodOffset) && Math.abs(result.hoodOffset.value) >= 0.5 && (
          <p className="hint calib-limits">
            Did you take the pivot limits in Settings ({hardware.minAngle}° to {hardware.maxAngle}°) from the hood? Then make
            them {movedLimit(hardware.minAngle)}° to {movedLimit(hardware.maxAngle)}°, as the ball's angle is what counts.
          </p>
        )}

        <div className="calib-actions">
          <button className="calculate-btn" onClick={() => onApply(changes)} disabled={!hasChanges}>
            {hasChanges ? "Use these drag and lift values" : sameShape ? "Config already uses these values" : "Shape changed since this fit"}
          </button>
          <span className="hint">
            {!sameShape
              ? `Fitted for a ${result.shape.toLowerCase()}, but Settings now has a ${aerodynamics.shape.toLowerCase()}. Calibrate again to use it.`
              : hasChanges
                ? `Sets ${changeNames.join(" and ")} in Settings. Re-export afterwards.`
                : "Values marked “not enough data” are never applied."}
          </span>
        </div>

        <WheelSpeedNote result={result} />
      </section>

      {children}

      <section className="view-panel calib-chart">
        <header className="panel-header">
          <h3 className="panel-title">Wheel efficiency by hood angle</h3>
          <span className="panel-sub">each dot is one shot; the line is what the robot should use{changesWithWheel && `, at ${wheel.toFixed(1)} m/s`}</span>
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
          <span className="panel-sub">ShooterMechanism.java in the Surface map export</span>
        </header>
        <pre className="calib-code">{conversion}</pre>
        <p className="hint">
          The exported ShootingModel stays physical (pitch and exit speed). ShooterMechanism turns each preset into
          hood angle and wheel surface speed with their feedforward, and checks willHitTarget from the hood and wheel
          sensors.
        </p>
        <div className="calib-actions">
          <button
            className="calculate-btn"
            onClick={() => onUseInExport(forExport)}
            disabled={exportBlocker != null || alreadyInExport}
          >
            {alreadyInExport ? "The export already uses this" : "Use in the robot export"}
          </button>
          <span className="hint">
            {exportBlocker
              ?? (alreadyInExport
                ? "Re-export from the Surface map tab if you haven't since."
                : exportMechanism?.source
                  ? `The export now uses the calibration from ${exportMechanism.source.date} (${exportMechanism.source.shots} shots).`
                  : "The export is not calibrated yet: it treats hood angle as pitch and wheel speed as exit speed.")}
          </span>
        </div>
      </section>
    </>
  );
}
