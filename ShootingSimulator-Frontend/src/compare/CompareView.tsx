import { useMemo } from "react";
import ControlSlider from "../components/ControlSlider";
import { Play } from "../components/Icons";
import ProgressOverlay from "../components/ProgressOverlay";
import { RateSlider } from "../components/RateOfFire";
import StaleNote from "../components/StaleNote";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToProgress } from "../hooks/useScrollToResult";
import type { ExportMechanism } from "../surface/mechanismExport";
import { physicalValuesOf, type SharedConfig } from "../types";
import CompareResultsPanel, { type ComparedShooter } from "./CompareResultsPanel";
import ShooterList from "./ShooterList";
import { IN_SETTINGS, completeShooter, isSameShooter, shooterInSettings, type CompareResults, type Shooter } from "./shooters";
import "../shots/ShotTest.css";
import "./Compare.css";

/** Enough distances for a smooth line, and no more: a phone needs a while for each. */
const FINE_STEP = 0.25, COARSE_STEP = 0.5, FINE_UP_TO = 8;

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  calcProgress: number;
  eta: number;
  results: CompareResults | null;
  sendMessage: (payload: unknown, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(section: K, updates: Partial<SharedConfig[K]>) => void;
  mechanism: ExportMechanism | null;
  onUseMechanism: (mechanism: ExportMechanism | null) => void;
}

/** Several shooters at the same target. For choosing what to build, and for keeping the settings of more than one robot. */
export default function CompareView({
  isConnected, isCalculating, calcProgress, eta, results, sendMessage, sharedConfig, updateConfig, mechanism, onUseMechanism,
}: Props) {
  const [saved, setSaved] = usePersistedState<Shooter[]>("compare_shooters", []);
  const [minDist, setMinDist] = usePersistedState("compare_minDist", 1);
  const [maxDist, setMaxDist] = usePersistedState("compare_maxDist", 8);
  const [resultRef, scrollToProgress] = useScrollToProgress();

  const shooters = useMemo(() => saved.map(completeShooter), [saved]);
  const current = shooterInSettings(sharedConfig, mechanism);
  const isCurrentSaved = shooters.some((shooter) => isSameShooter(shooter, current));

  const { target, cost, obstacles, resolutionMode, aerodynamics, rapidFire } = sharedConfig;
  const { ballsPerSecond } = rapidFire;
  const { radialVelocity } = sharedConfig.origin;
  const sweepBounds = { minDist, maxDist, distStep: maxDist - minDist > FINE_UP_TO ? COARSE_STEP : FINE_STEP };
  const compared = [...(isCurrentSaved ? [] : [{ ...current, id: IN_SETTINGS }]), ...shooters];
  // Without the names: another name does not make a result out of date
  const settings = JSON.stringify({
    target, cost, obstacles, resolutionMode, aerodynamics, ballsPerSecond, radialVelocity, sweepBounds,
    shooters: compared.map(({ id, releaseHeight, hardware, flywheel }) => ({ id, releaseHeight, hardware, flywheel })),
  });
  const isStale = results !== null && results.settings !== settings;

  const compare = () => {
    if (!isConnected || isCalculating) return;
    sendMessage({
      type: "compare",
      data: {
        target, cost, obstacles, resolutionMode, sweepBounds, settings,
        shooters: compared.map(({ releaseHeight, hardware, flywheel }) => ({
          origin: { initialY: releaseHeight, radialVelocity },
          physicalValues: physicalValuesOf({ ...sharedConfig, hardware, rapidFire: { ballsPerSecond, flywheel } }),
        })),
      },
    }, true);
    scrollToProgress();
  };

  // What came back, with the names of now. One that was deleted since is left out.
  const shown = useMemo<{ shooters: ComparedShooter[]; ballsPerSecond: number } | null>(() => {
    if (!results) return null;
    const asked = JSON.parse(results.settings) as { ballsPerSecond: number; shooters: { id: string }[] };
    return {
      ballsPerSecond: asked.ballsPerSecond,
      shooters: asked.shooters.flatMap(({ id }, i): ComparedShooter[] => {
        const points = results.shooters[i];
        if (id === IN_SETTINGS) return [{ id, name: "In Settings", line: 0, points }];
        const shooter = shooters.find((other) => other.id === id);
        return shooter ? [{ id, name: shooter.name, line: shooter.line, points }] : [];
      }),
    };
  }, [results, shooters]);

  const use = (shooter: Shooter) => {
    const isKept = shooters.some((other) => isSameShooter(other, current) && JSON.stringify(other.mechanism) === JSON.stringify(mechanism));
    if (!isKept && !confirm(`The shooter in Settings is not saved here. Replace it, and its calibration, with "${shooter.name}"?`)) return;
    updateConfig("origin", { initialY: shooter.releaseHeight });
    updateConfig("hardware", shooter.hardware);
    updateConfig("rapidFire", { flywheel: shooter.flywheel });
    onUseMechanism(shooter.mechanism);
  };

  return (
    <div className="sweep-view compare-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Compare shooters</h2>
            <span className="view-meta">
              How well each one scores on the target in Settings, with its own best shot at every distance
              {radialVelocity === 0 ? "" : `, driving ${radialVelocity > 0 ? "toward" : "away from"} it at ${Math.abs(radialVelocity)} m/s`}.
            </span>
          </div>
          <button className="calculate-btn" onClick={compare} disabled={!isConnected || isCalculating} title={!isConnected ? "Waiting for the solver" : undefined}>
            <span className="icon"><Play size={14} /></span>
            {isCalculating ? "Comparing…" : "Compare"}
          </button>
        </div>

        <div className="charts-content" ref={resultRef}>
          {isCalculating && <ProgressOverlay progress={calcProgress} eta={eta} message="Finding the best shots" />}
          {isStale && !isCalculating && <StaleNote>Press Compare again to update this.</StaleNote>}
          {shown && shown.shooters.length > 0 ? (
            <CompareResultsPanel {...shown} />
          ) : (
            <div className="empty-state boxed">
              <strong>What if it had one more motor?</strong>
              Save a copy of the shooter in Settings, change the copy, then press Compare.
            </div>
          )}
        </div>
      </div>

      <aside className="tab-sidebar" aria-label="Shooters to compare">
        <h2 className="sidebar-title">What to compare</h2>
        <ShooterList shooters={shooters} onChange={setSaved} current={current} onUse={use} ballMass={aerodynamics.mass} />

        <div className="tab-config-card">
          <h3>For all of them</h3>
          <RateSlider rapidFire={rapidFire} onChange={(changed) => updateConfig("rapidFire", changed)} hint="How fast they all shoot. The same as in Settings." />
          <div className="control-pair">
            <ControlSlider label="From" value={minDist} min={0.5} max={maxDist - 1} step={0.5} unit="m" onChange={setMinDist} />
            <ControlSlider label="To" value={maxDist} min={minDist + 1} max={20} step={0.5} unit="m" onChange={setMaxDist} />
          </div>
        </div>
      </aside>
    </div>
  );
}
