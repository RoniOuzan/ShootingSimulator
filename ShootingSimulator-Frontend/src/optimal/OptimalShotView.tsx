import { useMemo } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import { useBestShot, useCharts } from "../solver/useNewestAnswer";
import {
  DEFAULT_PITCH_PER_SPEED,
  parseVelocityVector,
  type OptimalResults,
  type SharedConfig,
  type SolvedShot,
  type Trajectory,
  type TrajectoryCouple,
} from "../types";
import { TrajectoryCanvas } from "../visualizer/TrajectoryCanvas";
import CostChart from "../visualizer/CostChart";
import ToleranceGraph from "./ToleranceGraph";
import TrajectorySidebar from "../visualizer/TrajectorySidebar";
import ErrorRoomChart from "./ErrorRoomChart";
import CanvasHints from "../visualizer/CanvasHints";

interface Props {
  isConnected: boolean;
  results: OptimalResults;
  shot: SolvedShot | undefined;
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
  results,
  shot,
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

  const { settings, best } = useBestShot({ sharedConfig, simulationType: "OPTIMAL", initialX, shot, isConnected, sendMessage });
  const isChartCurrent = useCharts({ type: "optimal", settings, answered: results.settings, isConnected, sendMessage });

  const trajectories: TrajectoryCouple[] = results.trajectories;
  const trajectoryGroups = useMemo(() => {
    const step = Math.max(1, Math.round(results.trajectories.length / PATHS_SHOWN));
    // Without the charts these are still another place's
    const shown = isChartCurrent ? results.trajectories.filter((_, i) => i % step === 0) : [];
    return [
      { trajectories: shown.map((couple) => untilTarget(couple.closeTrajectory)), color: "rgba(239, 106, 94, 0.6)", lineWidth: 1.25 },
      { trajectories: shown.map((couple) => untilTarget(couple.farTrajectory)), color: "rgba(95, 207, 138, 0.6)", lineWidth: 1.25 },
      { trajectories: best ? [untilTarget(best)] : [], color: "#f5d409", lineWidth: 5 },
    ];
  }, [results.trajectories, isChartCurrent, best]);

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
          <CanvasHints />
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
            bestTrajectory={best}
            isLockedY={isLockedY}
            isLockedOriginX={isLockedOriginX}
            isLockedOriginY={isLockedOriginY}
          />
          </div>
        </section>

        <div className={`panel-row ${isChartCurrent ? "" : "outdated"}`}>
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

        <section className={`view-panel tall ${isChartCurrent ? "" : "outdated"}`}>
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
        status={!isConnected ? "offline" : shot ? "ready" : "solving"}
        bestTrajectory={best}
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
