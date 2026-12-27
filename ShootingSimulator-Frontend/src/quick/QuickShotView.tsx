import { useEffect, useMemo, useRef, useState } from "react";
import ControlSlider from "../components/ControlSlider";
import SimulationTypeToggle from "../components/SimulationTypeToggle";
import { usePersistedState } from "../hooks/usePersistedState";
import { toHoodAndWheel, type ExportMechanism } from "../surface/mechanismExport";
import { parseVelocityVector, type SharedConfig, type SimulationType, type Trajectory } from "../types";
import { TouchHint } from "../visualizer/CanvasHints";
import { TrajectoryCanvas } from "../visualizer/TrajectoryCanvas";
import "./QuickShot.css";

export interface QuickShot {
  /** What it was solved for, as it was sent. */
  settings: string;
  best?: Trajectory | null;
}

interface Props {
  isConnected: boolean;
  result: QuickShot | null;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(section: K, updates: Partial<SharedConfig[K]>) => void;
  mechanism: ExportMechanism | null;
}

const MIN_DISTANCE = 0.5;
const MAX_DISTANCE = 15;
const STEP = 0.1;
/** An answer that takes longer than this is not coming. */
const GIVE_UP_MS = 4000;

const clampDistance = (d: number) => Math.round(Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, d)) * 100) / 100;

/** How to shoot from one distance: the numbers to set the shooter to, big enough to read at arm's length. */
export default function QuickShotView({ isConnected, result, sendMessage, sharedConfig, updateConfig, mechanism }: Props) {
  // The same place and aim mode as the other tabs
  const [initialX, setInitialX] = usePersistedState("traj_initialX", -4.0);
  const [simulationType, setSimulationType] = usePersistedState<SimulationType>("sweep_simulationType", "CENTER");
  const distance = clampDistance(Math.abs(initialX));
  const setDistance = (d: number) => setInitialX(-clampDistance(d));

  const settings = useMemo(
    () => JSON.stringify({ ...sharedConfig, simulationType, initialX: -distance }),
    [sharedConfig, simulationType, distance],
  );
  const isCurrent = result?.settings === settings;

  // One question at a time, always about the newest settings: dragging never builds up a queue
  const asked = useRef<{ settings: string; at: number } | null>(null);
  useEffect(() => {
    if (!isConnected) asked.current = null;
    if (!isConnected || isCurrent) return;
    const ask = () => {
      asked.current = { settings, at: performance.now() };
      const request = JSON.parse(settings);
      sendMessage(
        { type: "quickShot", data: { ...request, physicalValues: { ...request.hardware, ...request.aerodynamics }, settings } },
        true,
      );
    };
    const waiting = asked.current !== null && asked.current.settings !== result?.settings;
    if (!waiting) {
      ask();
      return;
    }
    const retry = setTimeout(ask, Math.max(0, asked.current!.at + GIVE_UP_MS - performance.now()));
    return () => clearTimeout(retry);
  }, [isConnected, isCurrent, result, settings, sendMessage]);

  const best = result?.best ?? null;
  const { target, hardware, origin } = sharedConfig;

  return (
    <div className="quick-view">
      <div className="quick-column">
        <section className={`quick-answer ${isCurrent ? "" : "solving"} ${mechanism ? "calibrated" : ""}`} aria-label="Best shot" aria-busy={!isCurrent}>
          {result === null ? (
            <div className="quick-none">{isConnected ? "Solving…" : "Waiting for the solver…"}</div>
          ) : best ? (
            <Answer shot={best} mechanism={mechanism} />
          ) : (
            <div className="quick-none">
              <strong>No shot from here</strong>
              The shooter can't score with a pitch of {hardware.minAngle}–{hardware.maxAngle}° and {hardware.minVel}–{hardware.maxVel} m/s.
            </div>
          )}
        </section>

        <section className="quick-card">
          <div className="quick-stepper">
            <button className="quick-step" onClick={() => setDistance(distance - STEP)} disabled={distance <= MIN_DISTANCE} aria-label="Closer">
              −
            </button>
            <DistanceInput distance={distance} onChange={setDistance} />
            <button className="quick-step" onClick={() => setDistance(distance + STEP)} disabled={distance >= MAX_DISTANCE} aria-label="Farther">
              +
            </button>
          </div>
          <input
            type="range"
            className="slider-range quick-range"
            min={MIN_DISTANCE}
            max={MAX_DISTANCE}
            step={STEP}
            value={distance}
            onChange={(e) => setDistance(Number(e.target.value))}
            aria-label="Distance to the target"
            style={{ "--fill-end": `${((distance - MIN_DISTANCE) / (MAX_DISTANCE - MIN_DISTANCE)) * 100}%` } as React.CSSProperties}
          />
        </section>

        <section className="quick-card quick-options">
          <div>
            <div className="quick-label">Aim for</div>
            <SimulationTypeToggle value={simulationType} onChange={setSimulationType} />
          </div>
          <ControlSlider
            label="Driving toward the target"
            value={origin.radialVelocity}
            min={-5}
            max={5}
            step={0.1}
            unit="m/s"
            hint="Below zero is driving away from it."
            onChange={(radialVelocity) => updateConfig("origin", { radialVelocity })}
          />
        </section>
      </div>

      <div className="quick-column">
        <section className="view-panel flush canvas">
          <div className="canvas-frame quick-canvas">
            <TrajectoryCanvas
              initialX={-distance}
              setInitialX={(x) => setDistance(Math.abs(x))}
              sharedConfig={sharedConfig}
              updateConfig={updateConfig}
              trajectoryGroups={[{ trajectories: best && isCurrent ? [best] : [], color: "#f5d409", lineWidth: 3 }]}
              bestTrajectory={best}
              isLockedY
              isLockedOriginX={false}
              isLockedOriginY
            />
          </div>
        </section>
        <p className="quick-setup">
          <TouchHint canMoveTarget={false} />{" "}
          Target {target.center.y} m high, shooter {origin.initialY} m high, pitch {hardware.minAngle}–{hardware.maxAngle}°,
          exit speed {hardware.minVel}–{hardware.maxVel} m/s. Change these in Settings.
        </p>
      </div>
    </div>
  );
}

function Answer({ shot, mechanism }: { shot: Trajectory; mechanism: ExportMechanism | null }) {
  const { angle: pitch, velocity: speed } = parseVelocityVector(shot.initialShootingVelocity);
  const entry = parseVelocityVector(shot.hitSample?.velocity).angle;
  const machine = mechanism && toHoodAndWheel(mechanism, pitch, speed);
  const physical = (
    <>
      <Stat label="Pitch" value={pitch.toFixed(1)} unit="°" />
      <Stat label="Exit speed" value={speed.toFixed(2)} unit="m/s" />
    </>
  );

  return (
    <>
      <div className="quick-main">
        {machine ? (
          <>
            <Stat label="Hood" value={machine.hood.toFixed(1)} unit="°" />
            <Stat label="Wheel surface" value={machine.wheel.toFixed(2)} unit="m/s" />
          </>
        ) : (
          physical
        )}
      </div>
      <div className="quick-more">
        {machine && physical}
        <Stat label="In the air" value={(shot.hitSample?.time ?? 0).toFixed(2)} unit="s" />
        <Stat label="Comes in at" value={entry.toFixed(0)} unit="°" />
        {shot.hitChance != null && <Stat label="Chance to score" value={formatChance(shot.hitChance)} unit="%" />}
      </div>
      {machine && !machine.isCalibratedThere && (
        <p className="quick-warning">The calibration had no shots at this hood angle, so the wheel speed is less certain.</p>
      )}
    </>
  );
}

/** Never rounds up to 100: that would promise every ball. */
const formatChance = (chance: number) => (chance > 0.999 ? ">99.9" : (Math.floor(chance * 1000) / 10).toFixed(1));

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {value}
        <small>{unit}</small>
      </span>
    </div>
  );
}

function DistanceInput({ distance, onChange }: { distance: number; onChange: (d: number) => void }) {
  // What is being typed, until it is done
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    const typed = parseFloat((draft ?? "").replace(",", "."));
    if (Number.isFinite(typed)) onChange(typed);
    setDraft(null);
  };

  return (
    <label className="quick-distance">
      <input
        type="text"
        inputMode="decimal"
        value={draft ?? distance.toFixed(2).replace(/0$/, "")}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        aria-label="Distance to the target in meters"
      />
      <span>m from the target</span>
    </label>
  );
}
