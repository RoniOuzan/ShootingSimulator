import { useMemo } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToResult } from "../hooks/useScrollToResult";
import Section from "../components/Section";
import { Play } from "../components/Icons";
import { liftFromSpin, liftValueOf, physicalValuesOf, type SharedConfig } from "../types";
import type { ExportMechanism } from "../surface/mechanismExport";
import RecoveryCard from "./RecoveryCard";
import ShotTable from "./ShotTable";
import CalibrationResults from "./CalibrationResults";
import CalibrationSteps from "./CalibrationSteps";
import ErrorsCard from "./ErrorsCard";
import { MistakeCard, ShotNotes } from "./Findings";
import {
  ENOUGH_AT_EACH_HEIGHT,
  EXAMPLE_MECHANISM,
  MECHANISM_PRESETS,
  exampleRows,
  hasLanding,
  isStanding,
  parseShots,
  undo,
  type CalibrationReply,
  type Entered,
  type MeasuredAt,
  type Mechanism,
  type ParsedShot,
  type ShotRow,
} from "./calibration";
import "./Calibration.css";

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  reply: CalibrationReply | null;
  sendMessage: (payload: unknown, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(section: K, updates: Partial<SharedConfig[K]>) => void;
  /** The calibration the robot export uses now (null: not calibrated). */
  exportMechanism: ExportMechanism | null;
  onUseInExport: (mechanism: ExportMechanism) => void;
  onOpenTab: (tab: "quick" | "surface") => void;
  /** Where the settings are not already beside this tab. */
  onOpenSettings?: () => void;
}

/** What the steps fit: all that the shots can tell. */
const EVERYTHING = { fitDrag: true, fitLift: true, fitHood: true, fitWheelSpeed: true, leaveOut: true };

const presetOf = (m: Mechanism) =>
  MECHANISM_PRESETS.find((p) => p.mechanism && p.mechanism.pitchAtZero === m.pitchAtZero && p.mechanism.pitchPerHoodDegree === m.pitchPerHoodDegree)?.id ?? "custom";

export default function CalibrationView({
  isConnected, isCalculating, reply, sendMessage, sharedConfig, updateConfig, exportMechanism, onUseInExport, onOpenTab, onOpenSettings,
}: Props) {
  const [allRows, setRows] = usePersistedState<ShotRow[]>("calibration_shots", []);
  // Someone who already has shots in the table knows their way
  const [mode, setMode] = usePersistedState<"steps" | "details">("calibration_mode", allRows.some((r) => r.step == null) ? "details" : "steps");
  const isSteps = mode === "steps";
  const rows = useMemo(() => (isSteps ? allRows.filter((r) => r.step != null) : allRows), [allRows, isSteps]);
  const [mechanism, setMechanism] = usePersistedState<Mechanism>("calibration_mechanism", { pitchAtZero: 0, pitchPerHoodDegree: 1 });
  // Nothing is chosen at first: with the wrong height the shots look fine and the robot misses all of them
  const [measuredAt, setMeasuredAt] = usePersistedState<MeasuredAt | null>("calibration_landedAt", null);
  const [fitDrag, setFitDrag] = usePersistedState("calibration_fitDrag", true);
  const [fitLift, setFitLift] = usePersistedState("calibration_fitLift", true);
  const [fitHood, setFitHood] = usePersistedState("calibration_fitHood", true);
  const [fitWheelSpeed, setFitWheelSpeed] = usePersistedState("calibration_fitWheelSpeed", true);
  const [leaveOut, setLeaveOut] = usePersistedState("calibration_leaveOut", true);

  // The shots the last reply was fitted to
  const [fittedShots, setFittedShots] = usePersistedState("calibration_fittedShots", "");

  const targetHeight = sharedConfig.target.center.y;
  const floorHeight = sharedConfig.aerodynamics.radius;
  const { shots, rowIds, withoutLanding, problem } = useMemo(
    () => parseShots(rows, measuredAt, { TARGET: targetHeight, FLOOR: floorHeight }),
    [rows, measuredAt, targetHeight, floorHeight],
  );
  // Shots for the wheel's recovery don't need a landing
  const onlyTimed = rows.some((r) => r.recoveryMs != null) && !rows.some(hasLanding);
  const onFloor = shots.filter((s) => s.landingHeight === floorHeight).length;
  const missingHeight = onFloor > shots.length / 2 ? "at the target's height" : "on the floor";
  const standingCount = shots.filter(isStanding).length;
  const drivingCount = shots.length - standingCount;
  const spinLift = liftFromSpin(sharedConfig.aerodynamics.shape);

  const result = reply?.result ?? null;
  // The result only says something about the shots it was fitted to.
  const resultMatches = result != null && !isCalculating && result.shots.length === shots.length && fittedShots === JSON.stringify(shots);
  const resultOfRow = new Map(resultMatches ? rowIds.map((id, i) => [id, result.shots[i]]) : []);

  const [resultRef, expectResult] = useScrollToResult(reply);
  const calibrate = (shots: ParsedShot[], mechanism: Mechanism) => {
    expectResult();
    setFittedShots(JSON.stringify(shots));
    sendMessage(
      {
        type: "calibrate",
        data: {
          origin: sharedConfig.origin,
          physicalValues: physicalValuesOf(sharedConfig),
          mechanism,
          floorHeight,
          targetHeight,
          shots,
          ...(isSteps ? EVERYTHING : { fitDrag, fitLift, fitHood, fitWheelSpeed, leaveOut }),
        },
      },
      true,
    );
  };
  const run = () => {
    if (isConnected && !isCalculating && !problem) calibrate(shots, mechanism);
  };

  /** The rows of this view: what the table has besides them stays. */
  const setStepRows = (changed: ShotRow[]) => setRows(isSteps ? [...changed, ...allRows.filter((r) => r.step == null)] : changed);

  const suspicion = resultMatches ? reply?.suspicion : null;
  const undoMistake = () => {
    if (!suspicion || !isConnected) return;
    const fixed: Entered = undo(suspicion.mistake, { rows, mechanism, measuredAt });
    setStepRows(fixed.rows);
    setMechanism(fixed.mechanism);
    setMeasuredAt(fixed.measuredAt);
    const parsed = parseShots(fixed.rows, fixed.measuredAt, { TARGET: targetHeight, FLOOR: floorHeight });
    if (!parsed.problem) calibrate(parsed.shots, fixed.mechanism);
  };

  const loadExample = () => {
    if (rows.length > 0 && !window.confirm("Replace the current shots with the example? Copy them first if you want to keep them.")) return;
    setRows(exampleRows());
    setMechanism(EXAMPLE_MECHANISM);
    setMeasuredAt("TARGET");
  };

  const modes = (
    <div className="segmented calib-modes" role="radiogroup" aria-label="How to calibrate">
      <button className="segment" role="radio" aria-checked={isSteps} onClick={() => setMode("steps")}>Step by step</button>
      <button className="segment" role="radio" aria-checked={!isSteps} onClick={() => setMode("details")}>All details</button>
    </div>
  );

  if (isSteps) {
    return (
      <div className="calib-steps-view">
        {modes}
        <CalibrationSteps
          rows={rows}
          setRows={setStepRows}
          mechanism={mechanism}
          setMechanism={setMechanism}
          sharedConfig={sharedConfig}
          updateConfig={updateConfig}
          isConnected={isConnected}
          isCalculating={isCalculating}
          result={resultMatches ? result : null}
          shots={shots}
          rowIds={rowIds}
          suspicion={suspicion ?? null}
          error={reply?.error ?? null}
          onUndoMistake={undoMistake}
          onCalibrate={run}
          resultRef={resultRef}
          exportMechanism={exportMechanism}
          onUseInExport={onUseInExport}
          onOpenTab={onOpenTab}
          onOpenSettings={onOpenSettings}
        />
      </div>
    );
  }

  return (
    <div className="sweep-view calibration-view">
      <div className="charts-area">
        {modes}
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Calibration</h2>
            <span className="view-meta">
              Fit the wheel efficiency, and the projectile's drag and lift, to where real shots landed.
            </span>
          </div>
          <button
            className="calculate-btn"
            onClick={run}
            disabled={!isConnected || isCalculating || problem != null}
            title={!isConnected ? "Waiting for the solver" : problem ?? undefined}
          >
            <span className="icon"><Play size={14} /></span>
            {isCalculating ? "Fitting…" : "Calibrate"}
          </button>
        </div>

        <Section id="calibration_guide" title="How to calibrate" summary="every step" defaultOpen={false}>
          <ol className="calib-guide">
            <li>
              <b>Measure what needs no tuning</b> and set it in Settings: projectile mass and size, shooter exit
              height, hood and flywheel limits.
            </li>
            <li>
              <b>Let the robot log its shots:</b> add ShotLogger.java from the robot export (Surface map tab) and call
              it every loop. It writes down everything about a shot except where it landed.
            </li>
            <li>
              <b>For fast shooting:</b> fire 10 or more balls, each at least a second after the last. The robot times how
              soon the wheel is back at speed. They don't need a landing.
            </li>
            <li>
              <b>To see how exact it shoots:</b> 20 shots with one setting at a pitch near 50° and 20 with one as steep as
              you can, standing still. How far apart they land shows the pitch and velocity error.
            </li>
            <li>
              <b>Put a mark on the floor</b> at a known distance from the shooter, under the target or on its own.
              Measure where each ball first touches the floor, and choose “Floor” as where you measured.
            </li>
            <li>
              <b>Standing shots:</b> at each of 4 hood angles one with a slow and one with a fast wheel, 4 m/s or more
              apart, as slow and as fast as your shots get. They give the wheel efficiency, which can differ between close
              and far, and roughly the drag. They don't have to score.
            </li>
            <li>
              <b>Driving shots:</b> about 6 shots while driving toward and away from the mark at 1–2.5 m/s. Only these
              show the projectile's lift; standing shots cannot tell it apart from the wheel efficiency.
            </li>
            <li>
              <b>The hood's real angle:</b> about 6 more standing shots at 3 hood angles, again slow and fast, measured where
              the ball crosses the target's height. Film them from the side. Most hoods shoot a few degrees off what they say, which the
              floor alone can't show. Then switch these shots from “floor” to “target” in the table.
            </li>
            <li>
              <b>For each shot write down</b> its number from the Driver Station console, and how far past (+) or
              short (−) of the mark the ball landed, in cm.
            </li>
            <li>
              <b>Load the robot's file</b> below and fill in the landings. Leave one empty to skip a bad shot.
            </li>
            <li>
              <b>Calibrate,</b> check that every shot's “Model off” is within your measuring error, then use the
              values and the efficiency in the robot export, then re-export from the Surface map tab.
            </li>
          </ol>
        </Section>

        <ShotTable rows={rows} setRows={setRows} onLoadExample={loadExample} measuredAt={measuredAt} resultOfRow={resultOfRow} />

        <RecoveryCard rows={rows} rapidFire={sharedConfig.rapidFire} ballMass={sharedConfig.aerodynamics.mass} onUse={(rapidFire) => updateConfig("rapidFire", rapidFire)} />

        <div className="result-block" ref={resultRef}>
          {withoutLanding > 0 && (
            <p className="hint">
              {withoutLanding === 1 ? "1 shot has no landing filled in and is left out." : `${withoutLanding} shots have no landing filled in and are left out.`}
            </p>
          )}
          {problem && rows.length > 0 && (
            onlyTimed ? <p className="hint">To calibrate the wheel's efficiency too, fill in where the shots landed.</p> : <p className="calib-problem">{problem}</p>
          )}
          {reply?.error && <p className="calib-problem">The solver could not calibrate: {reply.error}</p>}

          {suspicion && <MistakeCard suspicion={suspicion} mechanism={mechanism} measuredAt={measuredAt} onUndo={undoMistake} />}
          {result && resultMatches && (
            <ShotNotes
              result={result}
              shots={shots}
              numbers={rowIds.map((id) => rows.findIndex((r) => r.id === id) + 1)}
              missingHeight={missingHeight}
              hasSuspicion={suspicion != null}
            />
          )}

          {result && resultMatches ? (
            <CalibrationResults
              result={result}
              shots={shots}
              aerodynamics={sharedConfig.aerodynamics}
              hardware={sharedConfig.hardware}
              onApply={(values) => updateConfig("aerodynamics", values)}
              currentMechanism={mechanism}
              exportMechanism={exportMechanism}
              onUseInExport={onUseInExport}
            >
              <ErrorsCard errors={result.errors} hardware={sharedConfig.hardware} onUse={(values) => updateConfig("hardware", values)} />
            </CalibrationResults>
          ) : (
            !problem && !reply?.error && (
              <div className="empty-state boxed calib-empty">
                <strong>{isCalculating ? "Fitting…" : result ? "Shots changed since the last fit" : "Not calibrated yet"}</strong>
                {!isCalculating && `Press Calibrate to fit ${shots.length === 1 ? "this shot" : `these ${shots.length} shots`}.`}
              </div>
            )
          )}
        </div>
      </div>

      <aside className="tab-sidebar" aria-label="Calibration settings">
        <h2 className="sidebar-title">Calibration settings</h2>

        <div className="tab-config-card">
          <h3>Hood angle to pitch</h3>
          <select
            className="calib-select"
            value={presetOf(mechanism)}
            onChange={(e) => {
              const preset = MECHANISM_PRESETS.find((p) => p.id === e.target.value);
              if (preset?.mechanism) setMechanism(preset.mechanism);
            }}
            aria-label="How the hood angle maps to pitch"
          >
            {MECHANISM_PRESETS.map((p) => (
              <option key={p.id} value={p.id} disabled={p.mechanism == null && presetOf(mechanism) !== "custom"}>
                {p.label}
              </option>
            ))}
          </select>
          <div className="calib-line">
            <span>pitch =</span>
            <input
              className="shot-input"
              inputMode="decimal"
              value={mechanism.pitchAtZero}
              onChange={(e) => setMechanism({ ...mechanism, pitchAtZero: Number(e.target.value) || 0 })}
              aria-label="Pitch at hood zero"
            />
            <span>+</span>
            <input
              className="shot-input"
              inputMode="decimal"
              value={mechanism.pitchPerHoodDegree}
              onChange={(e) => setMechanism({ ...mechanism, pitchPerHoodDegree: Number(e.target.value) || 0 })}
              aria-label="Pitch per hood degree"
            />
            <span>× hood</span>
          </div>
          <p className="hint">Check it once with an angle finder on the ball's exit path.</p>
        </div>

        <div className="tab-config-card">
          <h3>Where you measured the landings</h3>
          <div className="calib-choice" role="radiogroup" aria-label="Where the landing was measured">
            <label>
              <input type="radio" checked={measuredAt === "TARGET"} onChange={() => setMeasuredAt("TARGET")} />
              Target height <span className="hint">{targetHeight} m</span>
            </label>
            <label>
              <input type="radio" checked={measuredAt === "FLOOR"} onChange={() => setMeasuredAt("FLOOR")} />
              Floor <span className="hint">ball centre {floorHeight} m up</span>
            </label>
          </div>
          {measuredAt == null ? <p className="hint warn">Choose one.</p> : <p className="hint">Shots measured elsewhere: switch them in the table.</p>}
        </div>

        <div className="tab-config-card">
          <h3>Also fit</h3>
          <label className="calib-check">
            <input type="checkbox" checked={fitDrag} onChange={(e) => setFitDrag(e.target.checked)} />
            Drag <span className="hint">now {sharedConfig.aerodynamics.dragCoeff}</span>
          </label>
          <label className="calib-check">
            <input type="checkbox" checked={fitLift} onChange={(e) => setFitLift(e.target.checked)} />
            Lift <span className="hint">now {spinLift ? "spin" : "lift coeff."} {liftValueOf(sharedConfig.aerodynamics)}</span>
          </label>
          <label className="calib-check">
            <input type="checkbox" checked={fitHood} onChange={(e) => setFitHood(e.target.checked)} />
            Hood's real angle <span className="hint">{onFloor} floor · {shots.length - onFloor} target</span>
          </label>
          <label className="calib-check">
            <input type="checkbox" checked={fitWheelSpeed} onChange={(e) => setFitWheelSpeed(e.target.checked)} />
            Slow and fast wheel
            {shots.length > 0 && (
              <span className="hint">{Math.min(...shots.map((s) => s.wheelSpeed)).toFixed(1)} to {Math.max(...shots.map((s) => s.wheelSpeed)).toFixed(1)} m/s</span>
            )}
          </label>
          <p className="hint">The wheel efficiency is always fitted. Unticked values stay as they are.</p>
        </div>

        <div className="tab-config-card">
          <h3>Bad shots</h3>
          <label className="calib-check">
            <input type="checkbox" checked={leaveOut} onChange={(e) => setLeaveOut(e.target.checked)} />
            Leave out shots that don't fit
          </label>
          <p className="hint">Such as a ball that jammed, or a typo.</p>
        </div>

        <div className="sweep-info">
          <p>
            <span className="big">{standingCount}</span> standing · <span className="big">{drivingCount}</span> driving
          </p>
          {fitLift && drivingCount < 4 && shots.length > 0 && (
            <p className="hint warn">Lift needs driving shots: add at least 4.</p>
          )}
          {shots.length > 0 && new Set(shots.map((s) => Math.round(s.hood))).size < 3 && (
            <p className="hint warn">Use 3 or more hood angles to see how the efficiency changes.</p>
          )}
          {fitHood && shots.length > 0 && Math.min(onFloor, shots.length - onFloor) < ENOUGH_AT_EACH_HEIGHT && (
            <p className="hint warn">
              The hood's real angle isn't checked: measure about 6 shots {missingHeight} too.
            </p>
          )}
          <p className="hint">Uses the shooter height, projectile and target from Settings.</p>
        </div>
      </aside>
    </div>
  );
}
