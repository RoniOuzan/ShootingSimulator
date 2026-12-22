import { useEffect, useMemo, useRef, useState } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import {
  DEFAULT_PITCH_PER_SPEED,
  parseVelocityVector,
  type OptimalResults,
  type SharedConfig,
  type Trajectory,
  type TrajectoryCouple,
  type Translation2d,
} from "../types";
import { TrajectoryCanvas } from "../visualizer/TrajectoryCanvas";
import CostChart from "../visualizer/CostChart";
import ToleranceGraph from "./ToleranceGraph";
import TrajectorySidebar from "../visualizer/TrajectorySidebar";
import ErrorRoomChart from "./ErrorRoomChart";
import CanvasControls from "../visualizer/CanvasControls";

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  results: OptimalResults;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(
    section: K,
    updates: Partial<SharedConfig[K]>,
  ) => void;
}

// About one path per degree: every solved pitch would fill the whole area
const PATHS_SHOWN = 40;

/** The path up to where it passes the target. */
const untilTarget = (t: Trajectory): Trajectory =>
  t.hitSample ? { ...t, samples: [...t.samples.filter((s) => s.time < t.hitSample!.time), t.hitSample] } : t;

export default function OptimalShotView({
  isConnected,
  isCalculating,
  results,
  sendMessage,
  sharedConfig,
  updateConfig,
}: Props) {
  const [initialX, setInitialX] = usePersistedState("traj_initialX", -4.0);
  const [isLockedOriginX, setIsLockedOriginX] = usePersistedState(
    "traj_lockOriginX",
    false,
  );
  const [isLockedOriginY, setIsLockedOriginY] = usePersistedState(
    "traj_lockOriginY",
    false,
  );
  const [isLockedY, setIsLockedY] = usePersistedState("traj_lockY", false);

  // Viewport States for the Trajectory Canvas
  const DEFAULT_ZOOM = 100;
  const DEFAULT_PAN = { x: 680, y: 50 };
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM);
  const [pan, setPan] = useState<Translation2d>(DEFAULT_PAN);

  const lastSendTime = useRef<number>(0);
  const sendTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Throttle WS requests to avoid unnecessary CPU load
  useEffect(() => {
    if (!isConnected) return;

    const payload = {
      type: "optimal",
      data: {
        initialX: initialX,
        ...sharedConfig,
        physicalValues: {
          ...sharedConfig.hardware,
          ...sharedConfig.aerodynamics,
        },
      },
    };

    const now = Date.now();
    const COOLDOWN_MS = 150;

    if (now - lastSendTime.current > COOLDOWN_MS) {
      sendMessage(payload, true);
      lastSendTime.current = now;
      if (sendTimeout.current) clearTimeout(sendTimeout.current);
    } else {
      if (sendTimeout.current) clearTimeout(sendTimeout.current);
      sendTimeout.current = setTimeout(
        () => {
          sendMessage(payload, true);
          lastSendTime.current = Date.now();
        },
        COOLDOWN_MS - (now - lastSendTime.current),
      );
    }
  }, [isConnected, sharedConfig, sendMessage, initialX]);

  const resetView = () => {
    setZoom(DEFAULT_ZOOM);
    setPan(DEFAULT_PAN);
  };

  const trajectories: TrajectoryCouple[] = results.trajectories;
  const trajectoryGroups = useMemo(() => {
    const step = Math.max(1, Math.round(results.trajectories.length / PATHS_SHOWN));
    const shown = results.trajectories.filter((_, i) => i % step === 0);
    return [
      { trajectories: shown.map((couple) => untilTarget(couple.closeTrajectory)), color: "rgba(239, 106, 94, 0.6)", lineWidth: 1.25 },
      { trajectories: shown.map((couple) => untilTarget(couple.farTrajectory)), color: "rgba(95, 207, 138, 0.6)", lineWidth: 1.25 },
      { trajectories: results.bestTrajectory ? [untilTarget(results.bestTrajectory)] : [], color: "#f5d409", lineWidth: 5 },
    ];
  }, [results.trajectories, results.bestTrajectory]);

  return (
    <div className="sweep-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Optimal shot</h2>
            <span className="view-meta">
              The shot with the most room for error, anywhere in the target.
            </span>
          </div>
          <CanvasControls onReset={resetView} />
        </div>

        <section className="view-panel flush canvas">
          <header className="panel-header">
            <h3 className="panel-title">Trajectory boundaries</h3>
            <div className="legend">
              <span className="legend-item"><i className="legend-swatch" style={{ background: "#ef6a5e" }} />Slowest that scores</span>
              <span className="legend-item"><i className="legend-swatch" style={{ background: "#5fcf8a" }} />Fastest that scores</span>
              <span className="legend-item"><i className="legend-swatch" style={{ background: "#f5d409" }} />Best</span>
            </div>
          </header>
          <div className="canvas-frame">
          <TrajectoryCanvas
            initialX={initialX}
            setInitialX={setInitialX}
            sharedConfig={sharedConfig}
            updateConfig={updateConfig}
            trajectoryGroups={trajectoryGroups}
            zoom={zoom}
            setZoom={setZoom}
            pan={pan}
            setPan={setPan}
            isLockedY={isLockedY}
            isLockedOriginX={isLockedOriginX}
            isLockedOriginY={isLockedOriginY}
          />
          </div>
        </section>

        <div className="panel-row">
          <section className="view-panel">
            <header className="panel-header">
              <h3 className="panel-title">Room for error by pitch</h3>
              <span className="panel-sub">how far off a shot can be and still score</span>
            </header>
            <ErrorRoomChart
              scores={results.pitchScores}
              bestAngle={results.bestTrajectory && parseVelocityVector(results.bestTrajectory.initialShootingVelocity).angle}
              minAngle={sharedConfig.hardware.minAngle}
              maxAngle={sharedConfig.hardware.maxAngle}
              pitchPerSpeed={sharedConfig.hardware.pitchPerSpeed ?? DEFAULT_PITCH_PER_SPEED}
            />
          </section>
          <section className="view-panel">
            <header className="panel-header">
              <h3 className="panel-title">Cost by pitch</h3>
              <span className="panel-sub">the solver picks the minimum</span>
            </header>
            <CostChart
              data={results.pitchScores.map((s) => ({ x: +s.angle.toFixed(2), y: s.cost, vReq: s.speed.toFixed(2) }))}
              minAngle={sharedConfig.hardware.minAngle}
              maxAngle={sharedConfig.hardware.maxAngle}
              maxLimit={10}
            />
          </section>
        </div>

        <section className="view-panel tall">
          <header className="panel-header">
            <h3 className="panel-title">Tolerance basin and ellipse fit</h3>
            <span className="panel-sub">velocity × pitch combinations that still score</span>
          </header>
          <div className="graph-frame">
          <ToleranceGraph
            closeTrajectories={trajectories.map((couple) => couple.closeTrajectory)}
            farTrajectories={trajectories.map((couple) => couple.farTrajectory)}
            centerTrajectories={trajectories.map((couple) => couple.optimalTrajectory)}
            bestTrajectory={results.bestTrajectory}
            errorRoom={results.errorRoom}
            hardwareConfig={sharedConfig.hardware}
          />
          </div>
        </section>
      </div>

      <TrajectorySidebar
        status={!isConnected ? "offline" : isCalculating ? "solving" : "ready"}
        bestTrajectory={results.bestTrajectory}
        amountOfTrajectories={trajectories.length}
        candidateNoun="pitch angles"
        initialX={initialX}
        setInitialX={setInitialX}
        isLockedY={isLockedY}
        setIsLockedY={setIsLockedY}
        isLockedOriginX={isLockedOriginX}
        setIsLockedOriginX={setIsLockedOriginX}
        isLockedOriginY={isLockedOriginY}
        setIsLockedOriginY={setIsLockedOriginY}
      />
    </div>
  );
}
