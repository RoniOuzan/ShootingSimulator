import { useLayoutEffect, useMemo, useRef, useState } from "react";
import ControlSlider from "../components/ControlSlider";
import { Play } from "../components/Icons";
import ProgressOverlay from "../components/ProgressOverlay";
import { RateSlider } from "../components/RateOfFire";
import StaleNote from "../components/StaleNote";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToProgress } from "../hooks/useScrollToResult";
import type { ExportMechanism } from "../surface/mechanismExport";
import { physicalValuesOf, type SharedConfig } from "../types";
import AdvicePanels, { AdviceHeadline } from "./AdvicePanels";
import { adviceOf, distancesFor, trialsOf, type AdviceSettings, type Trial } from "./advice";
import CompareResultsPanel, { type ComparedShooter } from "./CompareResultsPanel";
import ShooterList, { LineSwatch } from "./ShooterList";
import { IN_SETTINGS, MOST_SHOOTERS, completeShooter, isSameShooter, newShooter, shooterInSettings, type CompareResults, type Shooter, type ShooterParts } from "./shooters";
import "../shots/ShotTest.css";
import "./Compare.css";

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  calcProgress: number;
  eta: number;
  results: CompareResults | null;
  /** The newest advice, also from the solver: every change is one more shooter to compare. */
  adviceResults: CompareResults | null;
  sendMessage: (payload: unknown, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(section: K, updates: Partial<SharedConfig[K]>) => void;
  mechanism: ExportMechanism | null;
  onUseMechanism: (mechanism: ExportMechanism | null) => void;
}

/** Several shooters at the same target, and what would help one of them. For choosing what to build, and for keeping the settings of more than one robot. */
export default function CompareView({
  isConnected, isCalculating, calcProgress, eta, results, adviceResults, sendMessage, sharedConfig, updateConfig, mechanism, onUseMechanism,
}: Props) {
  const [saved, setSaved] = usePersistedState<Shooter[]>("compare_shooters", []);
  const [minDist, setMinDist] = usePersistedState("compare_minDist", 1);
  const [maxDist, setMaxDist] = usePersistedState("compare_maxDist", 8);
  const [adviceFor, setAdviceFor] = usePersistedState("compare_adviceFor", IN_SETTINGS);
  const [isAdvising, setIsAdvising] = useState(false);
  const [resultRef, scrollToProgress] = useScrollToProgress();

  const shooters = useMemo(() => saved.map(completeShooter), [saved]);
  const current = shooterInSettings(sharedConfig, mechanism);
  const isCurrentSaved = shooters.some((shooter) => isSameShooter(shooter, current));

  const { target, cost, obstacles, resolutionMode, aerodynamics, rapidFire } = sharedConfig;
  const { ballsPerSecond } = rapidFire;
  const { radialVelocity } = sharedConfig.origin;
  const sweepBounds = distancesFor(minDist, maxDist);
  const compared = [...(isCurrentSaved ? [] : [{ ...current, id: IN_SETTINGS }]), ...shooters];
  // Without the names: another name does not make a result out of date
  const settings = JSON.stringify({
    target, cost, obstacles, resolutionMode, aerodynamics, ballsPerSecond, radialVelocity, sweepBounds,
    shooters: compared.map(({ id, releaseHeight, hardware, flywheel }) => ({ id, releaseHeight, hardware, flywheel })),
  });
  const isStale = results !== null && results.settings !== settings;

  const solve = (trials: Trial[], settings: string) => sendMessage({
    type: "compare",
    data: {
      target, cost, obstacles, resolutionMode, sweepBounds, settings,
      shooters: trials.map(({ shooter: { releaseHeight, hardware, flywheel }, ballsPerSecond, every }) => ({
        origin: { initialY: releaseHeight, radialVelocity },
        physicalValues: physicalValuesOf({ ...sharedConfig, hardware, rapidFire: { ballsPerSecond, flywheel } }),
        every,
      })),
    },
  }, true);

  /** Needs a comparison that was made with the settings of now. */
  const advise = (id: string, { shooters: lines }: CompareResults) => {
    const index = Math.max(0, compared.findIndex((shooter) => shooter.id === id));
    const { id: adviceFor, releaseHeight, hardware, flywheel, mechanism } = compared[index];
    const shooter: ShooterParts = { releaseHeight, hardware, flywheel, mechanism };
    const asked: AdviceSettings = { adviceFor, shooter, own: lines[index], ballsPerSecond, ballMass: aerodynamics.mass };
    setIsAdvising(true);
    solve(trialsOf(asked), JSON.stringify(asked));
  };

  // The advice starts from the comparison, so it is asked for once that is there. Before it is drawn, or it looks done for a moment
  const next = useRef<((results: CompareResults) => void) | null>(null);
  useLayoutEffect(() => {
    if (!results) return;
    const advise = next.current;
    next.current = null;
    advise?.(results);
  }, [results]);

  const compare = (adviseOn = adviceFor) => {
    if (!isConnected || isCalculating) return;
    setIsAdvising(false);
    next.current = (results) => advise(adviseOn, results);
    solve(compared.map((shooter) => ({ shooter, ballsPerSecond, every: 1 })), settings);
    scrollToProgress();
  };

  const adviseOn = (id: string) => {
    setAdviceFor(id);
    if (!results || isStale) compare(id);
    else advise(id, results);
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

  const advice = useMemo(() => (adviceResults ? adviceOf(adviceResults) : null), [adviceResults]);
  const advised = shown && (shown.shooters.find(({ id }) => id === adviceFor) ?? shown.shooters[0]);
  const isAdviceShown = advice !== null && advised?.id === advice.settings.adviceFor;
  const advisedName = advised?.id === IN_SETTINGS ? "the shooter in Settings" : advised?.name ?? "";
  const isTrying = isCalculating && isAdvising;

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
              How well each one scores on the target in Settings, and what would help it
              {radialVelocity === 0 ? "" : `, driving ${radialVelocity > 0 ? "toward" : "away from"} it at ${Math.abs(radialVelocity)} m/s`}.
            </span>
          </div>
          <button className="calculate-btn" onClick={() => compare()} disabled={!isConnected || isCalculating} title={!isConnected ? "Waiting for the solver" : undefined}>
            <span className="icon"><Play size={14} /></span>
            {isTrying ? "Trying changes…" : isCalculating ? "Comparing…" : "Compare"}
          </button>
        </div>

        <div className="charts-content" ref={resultRef}>
          {isCalculating && !isAdvising && <ProgressOverlay progress={calcProgress} eta={eta} message="Finding the best shots" />}
          {isStale && !isCalculating && <StaleNote>Press Compare again to update this.</StaleNote>}
          {shown && shown.shooters.length > 0 ? (
            <div className="result-block">
              <CompareResultsPanel
                {...shown}
                headline={isTrying ? `Trying out what would help ${shown.shooters.length > 1 ? advisedName : "it"}…` : isAdviceShown && <AdviceHeadline advice={advice} name={shown.shooters.length > 1 ? <b>{advisedName}</b> : "it"} />}
              />
              <div className="advice">
                <div className="advice-head">
                  <h3>What to do about it</h3>
                  {shown.shooters.length > 1 && (
                    <div className="segmented wrap" role="radiogroup" aria-label="Shooter to give advice for">
                      {shown.shooters.map(({ id, name, line }) => (
                        <button
                          key={id} role="radio" aria-checked={id === advised?.id} className="segment" disabled={isCalculating || !isConnected}
                          onClick={() => id !== advised?.id && adviseOn(id)}
                        >
                          <LineSwatch line={line} /> {name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {isTrying && <ProgressOverlay progress={calcProgress} eta={eta} message="Trying one more motor, other gears, a heavier wheel…" />}
                {isAdviceShown ? (
                  <AdvicePanels
                    advice={advice}
                    isAdded={(shooter) => shooters.some((other) => isSameShooter(other, shooter))}
                    onAdd={shooters.length < MOST_SHOOTERS ? (shooter, name) => setSaved([...shooters, newShooter(shooters, shooter, name)]) : undefined}
                  />
                ) : !isCalculating && advised && (
                  <button className="btn-secondary" disabled={!isConnected} onClick={() => adviseOn(advised.id)}>Try what would help {advisedName}</button>
                )}
              </div>
            </div>
          ) : (
            <div className="empty-state boxed">
              <strong>One more motor? A heavier wheel?</strong>
              Press Compare: it tries many changes to the shooter in Settings, and shows which ones help.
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
