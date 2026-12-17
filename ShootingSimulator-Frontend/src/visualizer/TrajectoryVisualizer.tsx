import { useEffect, useRef, useState } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import { parseVelocityVector, type SharedConfig, type SimulationResults, type Translation2d } from "../types";
import CostChart from "./CostChart";
import RobustnessChart from "./RobustnessChart";
import TrajectorySidebar from "./TrajectorySidebar";
import { TrajectoryCanvas } from "./TrajectoryCanvas";
import ToleranceGraph from "../optimal/ToleranceGraph";
import CanvasControls from "./CanvasControls";

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  results: SimulationResults;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(
    section: K,
    updates: Partial<SharedConfig[K]>,
  ) => void;
}

export default function TrajectoryVisualizer({
  isConnected,
  isCalculating,
  results,
  sendMessage,
  sharedConfig,
  updateConfig,
}: Props) {
  // Persisted States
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

  // Viewport States
  const DEFAULT_ZOOM = 100;
  const DEFAULT_PAN = { x: 680, y: 50 };
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM);
  const [pan, setPan] = useState<Translation2d>(DEFAULT_PAN);

  const lastSendTime = useRef<number>(0);
  const sendTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- Throttled Calculation Sender ---
  useEffect(() => {
    if (!isConnected) return;

    const payload = {
      type: "calculate",
      data: {
        ...sharedConfig,
        initialX: initialX,
        physicalValues: {
          ...sharedConfig.hardware,
          ...sharedConfig.aerodynamics,
        },
      },
    };

    const now = Date.now();
    const COOLDOWN_MS = 100;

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

  return (
    <div className="sweep-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Live simulator</h2>
            <span className="view-meta">
              Aims at the target centre and re-solves on every change.
            </span>
          </div>
          <CanvasControls onReset={resetView} />
        </div>

        <section className="view-panel flush canvas">
          <div className="canvas-frame">
          <TrajectoryCanvas
            initialX={initialX}
            setInitialX={setInitialX}
            sharedConfig={sharedConfig}
            updateConfig={updateConfig}
            trajectoryGroups={[
              {
                trajectories: results.trajectories,
                color: "rgba(238, 237, 232, 0.09)",
                lineWidth: 1.5,
              },
              {
                trajectories: results.bestTrajectory ? [results.bestTrajectory] : [],
                color: "#f5d409",
                lineWidth: 3,
              },
            ]}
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
              <h3 className="panel-title">Robustness by pitch</h3>
              <span className="panel-sub">lower is more forgiving</span>
            </header>
            <RobustnessChart
              data={results.robustnessData}
              bestAngle={results.bestInfo?.angle ?? parseVelocityVector(results.bestTrajectory?.initialShootingVelocity).angle}
              minAngle={sharedConfig.hardware.minAngle}
              maxAngle={sharedConfig.hardware.maxAngle}
            />
          </section>
          <section className="view-panel">
            <header className="panel-header">
              <h3 className="panel-title">Cost by pitch</h3>
              <span className="panel-sub">the solver picks the minimum</span>
            </header>
            <CostChart
              data={results.costData}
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
            closeTrajectories={results.closeTrajectories}
            farTrajectories={results.farTrajectories}
            centerTrajectories={results.trajectories}
            bestTrajectory={results.bestTrajectory}
            hardwareConfig={sharedConfig.hardware}
          />
          </div>
        </section>
      </div>

      <TrajectorySidebar
        status={!isConnected ? "offline" : isCalculating ? "solving" : "ready"}
        bestTrajectory={results.bestTrajectory}
        amountOfTrajectories={results.trajectories.length}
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