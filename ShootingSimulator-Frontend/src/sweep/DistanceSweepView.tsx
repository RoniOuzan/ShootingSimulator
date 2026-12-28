import DistanceSweepCharts from "./DistanceSweepCharts";
import ControlSlider from "../components/ControlSlider";
import ProgressOverlay from "../components/ProgressOverlay";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToProgress } from "../hooks/useScrollToResult";
import { physicalValuesOf, settingsFor, type SharedConfig, type SimulationType } from "../types";
import SimulationTypeToggle from "../components/SimulationTypeToggle";
import { Play } from "../components/Icons";
import StaleNote from "../components/StaleNote";

interface Props {
  isConnected: boolean;
  sweepData: any;
  sendMessage: (payload: any, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  isCalculating: boolean;
  calcProgress: number;
  eta: number;
}

export default function DistanceSweepView({
  isConnected,
  sweepData,
  sendMessage,
  sharedConfig,
  isCalculating,
  calcProgress,
  eta,
}: Props) {
  // Tab-specific settings with persistence
  const [simulationType, setSimulationType] = usePersistedState<SimulationType>(
    "sweep_simulationType",
    "CENTER",
  );
  const [minDist, setMinDist] = usePersistedState("sweep_minDist", 1);
  const [maxDist, setMaxDist] = usePersistedState("sweep_maxDist", 6);
  const [distStep, setDistStep] = usePersistedState("sweep_distStep", 0.2);

  const [resultRef, scrollToProgress] = useScrollToProgress();
  const sweepBounds = { minDist, maxDist, distStep };
  const settings = JSON.stringify({ ...settingsFor(simulationType, sharedConfig), simulationType, sweepBounds });
  const isStale = sweepData?.settings != null && sweepData.settings !== settings;

  const handleCalculate = () => {
    if (!isConnected || isCalculating) return;

    const payload = {
      type: "sweep",
      data: {
        simulationType,
        ...sharedConfig,
        sweepBounds,
        settings,
        physicalValues: physicalValuesOf(sharedConfig),
      },
    };

    sendMessage(payload, true);
    scrollToProgress();
  };

  const { radialVelocity } = sharedConfig.origin;
  const pointCount = Math.max(0, Math.floor((maxDist - minDist) / distStep + 1e-9) + 1);

  return (
    <div className="sweep-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Distance sweep</h2>
            <span className="view-meta">
              Best pitch, velocity and error window at each distance from {minDist} to {maxDist} m,{" "}
              {radialVelocity === 0 ? "standing still" : `driving ${radialVelocity > 0 ? "toward" : "away from"} the target at ${Math.abs(radialVelocity)} m/s`}.
            </span>
          </div>

          <button
            className="calculate-btn"
            onClick={handleCalculate}
            disabled={!isConnected || isCalculating}
            title={!isConnected ? "Waiting for the solver" : undefined}
          >
            <span className="icon"><Play size={14} /></span>
            {isCalculating ? "Running…" : "Run sweep"}
          </button>
        </div>

        <div className="charts-content" ref={resultRef}>
          {isCalculating && (
            <ProgressOverlay
              progress={calcProgress}
              eta={eta}
              message="Sweeping distances"
            />
          )}
          {isStale && !isCalculating && <StaleNote>Run the sweep again to update these charts.</StaleNote>}
          <DistanceSweepCharts data={sweepData} />
        </div>
      </div>

      <aside className="tab-sidebar" aria-label="Sweep settings">
        <h2 className="sidebar-title">Sweep settings</h2>

        <div className="tab-config-card">
          <h3>Aim mode</h3>
          <SimulationTypeToggle value={simulationType} onChange={setSimulationType} />
        </div>

        <div className="tab-config-card">
          <h3>Distance range</h3>
          <div className="control-pair">
            <ControlSlider
              label="From"
              value={minDist}
              min={0.5}
              max={maxDist - 0.5}
              step={0.5}
              unit="m"
              onChange={setMinDist}
            />
            <ControlSlider
              label="To"
              value={maxDist}
              min={minDist + 0.5}
              max={20}
              step={0.5}
              unit="m"
              onChange={setMaxDist}
            />
          </div>
          <ControlSlider
            label="Step"
            value={distStep}
            min={0.02}
            max={0.5}
            step={0.02}
            unit="m"
            onChange={setDistStep}
          />
        </div>

        <div className="sweep-info">
          <p><span className="big">{pointCount.toLocaleString()}</span> distances</p>
          <p className="hint">A larger step runs faster; a smaller one shows more detail.</p>
        </div>
      </aside>
    </div>
  );
}
