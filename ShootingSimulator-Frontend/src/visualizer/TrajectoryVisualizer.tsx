import { usePersistedState } from "../hooks/usePersistedState";
import { parseVelocityVector, type SharedConfig, type SimulationResults, type SolvedShot } from "../types";
import { useBestShot, useCharts } from "../solver/useNewestAnswer";
import CostChart from "./CostChart";
import RobustnessChart from "./RobustnessChart";
import TrajectorySidebar from "./TrajectorySidebar";
import { TrajectoryCanvas } from "./TrajectoryCanvas";
import ToleranceGraph from "../optimal/ToleranceGraph";
import CanvasHints from "./CanvasHints";

interface Props {
  isConnected: boolean;
  results: SimulationResults;
  shot: SolvedShot | undefined;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(
    section: K,
    updates: Partial<SharedConfig[K]>,
  ) => void;
}

export default function TrajectoryVisualizer({
  isConnected,
  results,
  shot,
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

  const { settings, best } = useBestShot({ sharedConfig, simulationType: "CENTER", initialX, shot, isConnected, sendMessage });
  const isChartCurrent = useCharts({ type: "calculate", settings, answered: results.settings, isConnected, sendMessage });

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
          <CanvasHints />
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
                // Without the charts these are still another place's
                trajectories: isChartCurrent ? results.trajectories : [],
                color: "rgba(238, 237, 232, 0.09)",
                lineWidth: 1.5,
              },
              {
                trajectories: best ? [best] : [],
                color: "#f5d409",
                lineWidth: 3,
              },
            ]}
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

        <section className={`view-panel tall ${isChartCurrent ? "" : "outdated"}`}>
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
        status={!isConnected ? "offline" : shot ? "ready" : "solving"}
        bestTrajectory={best}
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