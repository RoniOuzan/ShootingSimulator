import { useRef, useState } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import { gamePieceOf } from "../gamePieces";
import type { HardwareLimits, SharedConfig } from "../types";
import { averageEfficiency } from "../rapidFire";
import type { ExportMechanism } from "../surface/mechanismExport";
import { cantExport, flightChanges, isWrong, limitsOf, measuredWheel, sameConversion, toExportMechanism, usable } from "./applyResult";
import { ENOUGH_RECOVERIES, efficiencyAt, hasLanding, parseCsv, type CalibrationReply, type CalibrationResult, type Mechanism, type ParsedShot, type ShotRow } from "./calibration";
import { MistakeCard, ShotNotes } from "./Findings";
import { planDrivingShots, planShots, spaceFor, type ShooterRange } from "./shotPlan";
import { isDrivingShot, isOdd, landingOf, rowsFor, withLanding, withLog, withTape } from "./steps";
import ShotPicture from "./ShotPicture";
import "./CalibrationSteps.css";

interface Props {
  /** Only the shots of the list. */
  rows: ShotRow[];
  setRows: (rows: ShotRow[]) => void;
  mechanism: Mechanism;
  setMechanism: (mechanism: Mechanism) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(section: K, updates: Partial<SharedConfig[K]>) => void;
  isConnected: boolean;
  isCalculating: boolean;
  /** Of these shots as they are now, or null. */
  result: CalibrationResult | null;
  shots: ParsedShot[];
  rowIds: string[];
  suspicion: CalibrationReply["suspicion"];
  error: string | null;
  onUndoMistake: () => void;
  onCalibrate: () => void;
  resultRef: React.Ref<HTMLDivElement>;
  exportMechanism: ExportMechanism | null;
  onUseInExport: (mechanism: ExportMechanism) => void;
  onOpenTab: (tab: "quick" | "surface") => void;
  /** Where the settings are not already beside this tab. */
  onOpenSettings?: () => void;
}

/** Fewer than this say too little. */
const ENOUGH = 8;
const FROM_VERTICAL: Mechanism = { pitchAtZero: 90, pitchPerHoodDegree: -1 };
const PITCH: Mechanism = { pitchAtZero: 0, pitchPerHoodDegree: 1 };
const isSame = (a: Mechanism, b: Mechanism) => a.pitchAtZero === b.pitchAtZero && a.pitchPerHoodDegree === b.pitchPerHoodDegree;
const hoodOf = (m: Mechanism, pitch: number) => (pitch - m.pitchAtZero) / m.pitchPerHoodDegree;
const half = (value: number) => Math.round(value * 2) / 2;

/** The range that the settings say, in the robot's own angles and wheel speeds. */
function rangeIn({ hardware, rapidFire }: SharedConfig, mechanism: Mechanism): ShooterRange {
  const hoods = [hoodOf(mechanism, hardware.minAngle), hoodOf(mechanism, hardware.maxAngle)].sort((a, b) => a - b);
  const { efficiency } = rapidFire.flywheel;
  return { minHood: half(hoods[0]), maxHood: half(hoods[1]), minWheel: half(hardware.minVel / efficiency), maxWheel: half(hardware.maxVel / efficiency) };
}

/** A number that can be typed freely and counts once it is one. */
function NumberField({ value, onChange, label }: { value: number; onChange: (value: number) => void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="step-input small"
      inputMode="decimal"
      value={text ?? String(value)}
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const next = e.target.value.replace(",", ".");
        setText(next);
        if (next.trim() !== "" && Number.isFinite(Number(next))) onChange(Number(next));
      }}
      onBlur={() => setText(null)}
    />
  );
}

/** The short calibration: the shooter, a list of shots made for it, and one button that uses what they show. */
export default function CalibrationSteps({
  rows, setRows, mechanism, setMechanism, sharedConfig, updateConfig, isConnected, isCalculating, result, shots, rowIds, suspicion, error,
  onUndoMistake, onCalibrate, resultRef, exportMechanism, onUseInExport, onOpenTab, onOpenSettings,
}: Props) {
  const [savedRange, setRange] = usePersistedState<ShooterRange | null>("calibration_range", null);
  const [isEditing, setIsEditing] = useState(false);
  const [logNote, setLogNote] = useState<string | null>(null);
  const logInput = useRef<HTMLInputElement>(null);

  const { origin, target, aerodynamics, rapidFire } = sharedConfig;
  const range = savedRange ?? rangeIn(sharedConfig, mechanism);
  const { wheelRadius, efficiency } = rapidFire.flywheel;
  const rpm = (speed: number) => Math.round((speed / (2 * Math.PI * wheelRadius)) * 60 / 10) * 10;
  const situation = { range, mechanism, exitHeight: origin.initialY, targetHeight: target.center.y, efficiency };
  const isListed = rows.length > 0;
  const rangeProblem = range.maxHood < range.minHood ? "The biggest hood angle is below the smallest."
    : !(range.minWheel > 0) || range.maxWheel <= range.minWheel ? "The fastest wheel must be faster than the slowest."
    : mechanism.pitchPerHoodDegree === 0 ? "The hood-to-pitch line under All details needs a slope."
    : null;

  const reports = (next: Mechanism) => {
    if (isSame(next, mechanism)) return;
    const flip = (hood: number) => half(hoodOf(next, mechanism.pitchAtZero + mechanism.pitchPerHoodDegree * hood));
    const [minHood, maxHood] = [flip(range.minHood), flip(range.maxHood)].sort((a, b) => a - b);
    setRange({ ...range, minHood, maxHood });
    setMechanism(next);
  };

  const makeList = () => {
    if (rows.some(hasLanding) && !window.confirm("Make a new list? The landings you filled in are deleted.")) return;
    setRange(range);
    setRows(rowsFor(planShots(situation), 1));
    setIsEditing(false);
    setLogNote(null);
  };

  const change = (row: ShotRow) => setRows(rows.map((r) => (r.id === row.id ? row : r)));
  const standing = rows.filter((r) => !isDrivingShot(r));
  const onFloor = standing.filter((r) => r.landedAt === "FLOOR");
  const atTarget = standing.filter((r) => r.landedAt === "TARGET");
  const driving = rows.filter(isDrivingShot);
  const filled = rows.filter(hasLanding).length;
  const odd = rows.filter(isOdd).length;
  const missing = ENOUGH - filled;
  const space = isListed ? spaceFor(rows.map((r) => ({ hood: Number(r.hood), wheelSpeed: Number(r.wheelSpeed), radialVelocity: Number(r.radialVelocity), at: "FLOOR" })), situation) : null;

  const stepOf = (id: string) => rows.find((r) => r.id === id)?.step ?? 0;

  const toggleDriving = () => {
    if (driving.length === 0) return setRows([...rows, ...rowsFor(planDrivingShots(situation), standing.length + 1)]);
    if (!driving.some(hasLanding) || window.confirm("Delete the driving shots you filled in?")) setRows(standing);
  };

  const loadLog = async (input: HTMLInputElement) => {
    const texts = await Promise.all([...(input.files ?? [])].map((file) => file.text()));
    input.value = ""; // so the same file can be chosen again
    if (texts.length === 0) return;
    const logged = parseCsv(texts.join("\n")).rows;
    const { rows: known, matched } = withLog(rows, logged);
    setRows(known);
    setLogNote(logged.length === 0 ? "No shots found in this file."
      : `Found ${matched} of these ${rows.length} shots in the robot's log. They now have the hood angle and wheel speed it measured.`);
  };

  /** Which shots to look at when they don't agree: the ones that are furthest off. */
  const advice = () => {
    const furthest = (result?.shots ?? [])
      .map((shot, i) => ({ step: stepOf(rowIds[i]), off: shot.residual == null ? Infinity : Math.abs(shot.residual) }))
      .sort((a, b) => b.off - a.off).slice(0, 3).map(({ step }) => step).sort((a, b) => a - b);
    return `Check shots ${furthest.slice(0, -1).join(", ")} and ${furthest[furthest.length - 1]} first, and the heights in Settings.`
      + (atTarget.some(hasLanding) ? ` B is where the ball is still ${target.center.y} m up, not where it lands.` : "");
  };

  const shotRow = (row: ShotRow) => (
    <ShotLine key={row.id} row={row} rpm={rpm(Number(row.wheelSpeed))} onChange={change} isLeftOut={result?.shots[rowIds.indexOf(row.id)]?.leftOut ?? false} />
  );

  return (
    <div className="calib-steps">
      {/* ---- The shooter ---- */}
      <section className="view-panel step-card">
        <StepTitle number={1} title="Your shooter" isDone={isListed && !isEditing}>
          {isListed && !isEditing && <button className="btn-secondary" onClick={() => setIsEditing(true)}>Change</button>}
        </StepTitle>
        {isListed && !isEditing ? (
          <p className="step-summary">
            Hood {range.minHood}–{range.maxHood}°, wheel {range.minWheel}–{range.maxWheel} m/s, {(wheelRadius * 200).toFixed(1)} cm wide
          </p>
        ) : (
          <>
            <div className="step-fields">
              <div className="step-field">
                <span>Hood angle</span>
                <div className="segmented" role="radiogroup" aria-label="What the hood angle is">
                  <button className="segment" role="radio" aria-checked={isSame(mechanism, PITCH)} onClick={() => reports(PITCH)}>pitch</button>
                  <button className="segment" role="radio" aria-checked={isSame(mechanism, FROM_VERTICAL)} onClick={() => reports(FROM_VERTICAL)}>from vertical</button>
                </div>
              </div>
              <div className="step-field">
                <span>Hood range</span>
                <span className="step-range">
                  <NumberField value={range.minHood} onChange={(minHood) => setRange({ ...range, minHood })} label="Smallest hood angle" /> to
                  <NumberField value={range.maxHood} onChange={(maxHood) => setRange({ ...range, maxHood })} label="Biggest hood angle" /> °
                </span>
              </div>
              <div className="step-field">
                <span>Flywheel diameter</span>
                <span className="step-range">
                  <NumberField
                    value={Number((wheelRadius * 200).toFixed(2))}
                    onChange={(cm) => cm > 0 && updateConfig("rapidFire", { flywheel: { ...rapidFire.flywheel, wheelRadius: cm / 200 } })}
                    label="Flywheel diameter in cm"
                  /> cm
                </span>
              </div>
              <div className="step-field">
                <span>Surface speed<small>{rpm(range.minWheel)} to {rpm(range.maxWheel)} rpm</small></span>
                <span className="step-range">
                  <NumberField value={range.minWheel} onChange={(minWheel) => setRange({ ...range, minWheel })} label="Slowest wheel in m/s" /> to
                  <NumberField value={range.maxWheel} onChange={(maxWheel) => setRange({ ...range, maxWheel })} label="Fastest wheel in m/s" /> m/s
                </span>
              </div>
            </div>
            <p className="step-check">
              From Settings: the ball ({aerodynamics.pieceName ?? gamePieceOf(aerodynamics)?.name ?? "your own"}, {Math.round(aerodynamics.mass * 1000)} g) leaves{" "}
              {origin.initialY} m up, the target is {target.center.y} m up.
              {onOpenSettings && <button className="link-btn" onClick={onOpenSettings}>Change</button>}
            </p>
            {rangeProblem && <p className="calib-problem">{rangeProblem}</p>}
            <div className="step-buttons">
              <button className="calculate-btn" disabled={rangeProblem != null} onClick={makeList}>{isListed ? "Make a new list" : "Make my shot list"}</button>
              {isListed && <button className="btn-secondary" onClick={() => setIsEditing(false)}>Cancel</button>}
            </div>
          </>
        )}
      </section>

      {/* ---- The shots ---- */}
      <section className={`view-panel step-card ${isListed ? "" : "waiting"}`}>
        <StepTitle number={2} title="Fire these shots" isDone={isListed && filled === rows.length}>
          {isListed && <span className="step-count">{filled} of {rows.length}</span>}
        </StepTitle>
        {isListed && space && (
          <>
            <div className="step-how">
              <ShotPicture targetHeight={target.center.y} />
              <ul>
                <li>Lay a tape on the floor. 0 is right under where the ball leaves.</li>
                <li>Stand still and let the wheel settle before each shot. They don't have to score.</li>
                <li>You need about {space.far} m of floor and {space.high} m of height. Too much? Lower the fastest speed above.</li>
              </ul>
            </div>

            <ShotGroup letter="A" title="Where it lands" unit="m">{onFloor.map(shotRow)}</ShotGroup>
            {atTarget.length > 0 ? (
              <ShotGroup letter="B" title={`Where it comes down past ${target.center.y} m`} unit="m" hint={`Film straight from the side, with something ${target.center.y} m high in the picture. Skip balls that don't get that high.`}>
                {atTarget.map(shotRow)}
              </ShotGroup>
            ) : (
              <p className="calib-note-box"><b>No shot of this shooter gets well above {target.center.y} m,</b> so its real hood angle can't be checked.</p>
            )}
            {driving.length > 0 && (
              <ShotGroup letter="C" title="While driving 2 m/s along the tape" unit="m" hint="Film from the side: where did the ball leave the robot, and where did it land?">
                {driving.map(shotRow)}
              </ShotGroup>
            )}

            {odd > 0 && <p className="calib-problem">{odd === 1 ? "One distance looks" : `${odd} distances look`} wrong. Type meters, like 4.35.</p>}
            <div className="step-buttons">
              <button className="btn-secondary" onClick={toggleDriving}>{driving.length > 0 ? "Remove the driving shots" : "Shooting while driving? Add 6 shots"}</button>
              <button className="btn-secondary" onClick={() => logInput.current?.click()}>Use the robot's log (optional)</button>
              <input ref={logInput} type="file" accept=".csv,text/csv" multiple hidden onChange={(e) => void loadLog(e.target)} aria-label="Robot log files" />
            </div>
            {logNote && <p className="hint step-note">{logNote}</p>}
          </>
        )}
      </section>

      {/* ---- The result ---- */}
      <section className={`view-panel step-card ${filled > 0 ? "" : "waiting"}`} ref={resultRef}>
        <StepTitle number={3} title="Result" isDone={false} />
        {filled > 0 && (
          <>
            {!result && (
              <div className="step-buttons">
                <button className="calculate-btn" disabled={!isConnected || isCalculating || missing > 0 || odd > 0} onClick={onCalibrate}>
                  {isCalculating ? "Calibrating…" : "Calibrate"}
                </button>
                {missing > 0 && <span className="hint">{missing} more {missing === 1 ? "shot" : "shots"} first. All {rows.length} is best.</span>}
              </div>
            )}
            {error && <p className="calib-problem">The solver could not calibrate: {error}</p>}
            {result && suspicion && <MistakeCard suspicion={suspicion} mechanism={mechanism} measuredAt={null} onUndo={onUndoMistake} />}
            {result && (
              <ShotNotes
                result={result}
                shots={shots}
                numbers={rowIds.map(stepOf)}
                missingHeight={`where they come down past ${target.center.y} m (B)`}
                hasSuspicion={suspicion != null}
                advice={advice()}
              />
            )}
            {result && (
              <Verdict
                {...{ rows, sharedConfig, updateConfig, exportMechanism, onUseInExport, onOpenTab, result, range }}
                hasDriving={driving.some(hasLanding)}
                isTrusted={!suspicion && !isWrong(result)}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

function StepTitle({ number, title, isDone, children }: { number: number; title: string; isDone: boolean; children?: React.ReactNode }) {
  return (
    <header className="step-title">
      <span className={`step-number ${isDone ? "done" : ""}`}>{isDone ? "✓" : number}</span>
      <h3>{title}</h3>
      {children}
    </header>
  );
}

function ShotGroup({ letter, title, hint, unit, children }: { letter: string; title: string; hint?: string; unit: string; children: React.ReactNode }) {
  return (
    <div className="shot-group">
      <h4>
        <span className={`shot-letter ${letter.toLowerCase()}`}>{letter}</span>
        {title} <small>({unit})</small>
      </h4>
      {hint && <p className="hint">{hint}</p>}
      <ol>{children}</ol>
    </div>
  );
}

/** One shot: what to set, and the field for what came out. */
function ShotLine({ row, rpm, onChange, isLeftOut }: { row: ShotRow; rpm: number; onChange: (row: ShotRow) => void; isLeftOut: boolean }) {
  const isBad = isOdd(row);
  const speed = Number(row.radialVelocity);
  const field = (value: string, label: string, onType: (text: string) => void, placeholder = "") => (
    <input
      className={`step-input ${isBad ? "invalid" : ""}`}
      inputMode="decimal"
      enterKeyHint="next"
      value={value}
      placeholder={placeholder}
      aria-label={`Shot ${row.step}: ${label}`}
      onChange={(e) => onType(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        const all = [...(e.currentTarget.closest(".calib-steps")?.querySelectorAll<HTMLInputElement>(".shot-line input") ?? [])];
        all[all.indexOf(e.currentTarget) + 1]?.focus();
      }}
    />
  );
  return (
    <li className={`shot-line ${hasLanding(row) ? "done" : ""} ${isLeftOut ? "left-out" : ""}`}>
      <span className="shot-number">{row.step}</span>
      <span className="shot-set">
        <b>{row.hood}°</b> <b>{row.wheelSpeed} m/s</b>
        <small>
          {rpm} rpm{speed !== 0 && (speed > 0 ? ", forward" : ", backward")}{row.robotShot && ", from the log"}{isLeftOut && ", left out"}
        </small>
      </span>
      {row.onTape ? (
        <span className="shot-fields">
          {field(row.onTape.left, "where the ball left", (left) => onChange(withTape(row, { left })), "left")}
          {field(row.onTape.landed, "where it landed", (landed) => onChange(withTape(row, { landed })), "landed")}
        </span>
      ) : field(landingOf(row), "distance", (text) => onChange(withLanding(row, text)))}
    </li>
  );
}

interface VerdictProps extends Pick<Props, "rows" | "sharedConfig" | "updateConfig" | "exportMechanism" | "onUseInExport" | "onOpenTab"> {
  result: CalibrationResult;
  range: ShooterRange;
  hasDriving: boolean;
  /** Nothing looks wrong. */
  isTrusted: boolean;
}

/** What came out in a few numbers, and one button for all of it. */
function Verdict({ result, range, hasDriving, isTrusted, rows, sharedConfig, updateConfig, exportMechanism, onUseInExport, onOpenTab }: VerdictProps) {
  const { aerodynamics, hardware, rapidFire } = sharedConfig;
  const forExport = toExportMechanism(result);
  const blocker = cantExport(result);
  const { changes } = flightChanges(result, aerodynamics);
  const limits = limitsOf(result, range);
  const wheel = measuredWheel(rows, rapidFire, aerodynamics.mass, averageEfficiency(forExport));
  const timedWheel = wheel && wheel.recovery.count >= ENOUGH_RECOVERIES ? wheel : null;
  const isUsed = exportMechanism != null && sameConversion(exportMechanism, forExport) && Object.keys(changes).length === 0
    && (Object.keys(limits) as (keyof typeof limits)[]).every((key) => limits[key] === (hardware as HardwareLimits)[key]);

  const use = () => {
    onUseInExport(forExport);
    updateConfig("aerodynamics", changes);
    updateConfig("hardware", limits);
    if (timedWheel) updateConfig("rapidFire", timedWheel.rapidFire);
  };

  const hood = (result.minHood + result.maxHood) / 2;
  const share = (speed: number) => `${(efficiencyAt(result, hood, speed) * 100).toFixed(0)}%`;
  const [slow, fast] = [share(result.minWheel), share(result.maxWheel)];
  const offset = result.hoodOffset.value;
  const isHoodKnown = usable(result.hoodOffset);
  return (
    <>
      <p className={`step-verdict ${isTrusted && isHoodKnown ? "good" : "bad"}`}>
        {!isTrusted ? "Don't use this yet" : isHoodKnown ? "Good calibration" : "Good, if the hood angle is right"}
      </p>
      {isTrusted && <div className="calib-stats">
        <div className="stat">
          <span className="stat-label">Typical miss</span>
          <span className="stat-value">{(result.rms * 100).toFixed(0)}<small>cm</small></span>
          <span className="hint">up to 20 is normal</span>
        </div>
        <div className="stat">
          <span className="stat-label">Exit ÷ wheel speed</span>
          <span className="stat-value">{slow === fast ? slow : `${slow} → ${fast}`}</span>
          <span className="hint">{slow === fast ? "slow and fast wheel" : "slow → fast wheel"}</span>
        </div>
        <div className="stat">
          <span className="stat-label">The ball leaves</span>
          <span className="stat-value">{isHoodKnown ? `${Math.abs(offset).toFixed(1)}°` : "?"}</span>
          <span className="hint">{isHoodKnown ? `${offset < 0 ? "flatter" : "steeper"} than the hood says` : "hood angle not checked"}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Drag coefficient</span>
          <span className="stat-value">{result.drag.value.toFixed(2)}</span>
          {!usable(result.drag) && <span className="hint">the shots can't tell, kept</span>}
        </div>
      </div>}
      {blocker ? <p className="calib-problem">{blocker}</p> : isUsed ? (
        <div className="step-next">
          <p><b>In use.</b> Take a few numbers from Quick shot and check that they score from close and from far. Then make the robot code again.</p>
          <div className="step-buttons">
            <button className="calculate-btn" onClick={() => onOpenTab("quick")}>Open Quick shot</button>
            <button className="btn-secondary" onClick={() => onOpenTab("surface")}>Make the robot code</button>
          </div>
        </div>
      ) : (
        <div className="step-buttons">
          <button className={isTrusted ? "calculate-btn" : "btn-secondary"} onClick={use}>{isTrusted ? "Use this calibration" : "Use it anyway"}</button>
          {isTrusted && (
            <span className="hint">
              For the robot code and Quick shot. Also sets the limits in Settings to {limits.minAngle}–{limits.maxAngle}° and {limits.minVel}–{limits.maxVel} m/s.
            </span>
          )}
        </div>
      )}
      {isTrusted && !hasDriving && <p className="hint step-note">Good for shooting while standing. To shoot while driving, add the 6 driving shots too.</p>}
    </>
  );
}
