import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import DistanceSlider from "../components/DistanceSlider";
import { Play, Reset } from "../components/Icons";
import { usePersistedState } from "../hooks/usePersistedState";
import { useScrollToResult } from "../hooks/useScrollToResult";
import type { ExportMechanism } from "../surface/mechanismExport";
import type { SharedConfig } from "../types";
import RapidFireCards from "./RapidFireCards";
import { DEFAULT_RAPID_FIRE, averageEfficiency, bestRate, type RapidFire } from "./rapidFire";
import ShotPanel from "./ShotPanel";
import {
  MODE_NAMES,
  animationLength,
  boundsOf,
  landingScaleOf,
  verdictOf,
  type ModeShots,
  type ShotSettings,
  type ShotTestResults,
} from "./shotTest";
import "./ShotTest.css";

// The charts are big, and only rapid fire has one
const RateChart = lazy(() => import("./RateChart"));

interface Props {
  isConnected: boolean;
  isCalculating: boolean;
  results: ShotTestResults | null;
  sendMessage: (payload: unknown, showTime?: boolean) => void;
  sharedConfig: SharedConfig;
  /** The calibration of the robot export, for how much of the wheel's speed a ball gets. */
  mechanism: ExportMechanism | null;
}

const SHOT_COUNTS = [100, 1000, 5000];

export default function ShotTestView({ isConnected, isCalculating, results, sendMessage, sharedConfig, mechanism }: Props) {
  const [initialX, setInitialX] = usePersistedState("traj_initialX", -4.0);
  const [shotCount, setShotCount] = usePersistedState("shots_count", 1000);
  const [isRapid, setIsRapid] = usePersistedState("shots_isRapid", false);
  const [savedRapidFire, setRapidFire] = usePersistedState<RapidFire>("shots_rapidFire", DEFAULT_RAPID_FIRE);
  const rapidFire = useMemo(
    () => (mechanism ? { ...savedRapidFire, flywheel: { ...savedRapidFire.flywheel, efficiency: averageEfficiency(mechanism) } } : savedRapidFire),
    [savedRapidFire, mechanism],
  );

  // Coming back to the tab shows the result right away; only shots fired while you watch are animated
  const [openedAt] = useState(() => performance.now());

  const settings = JSON.stringify({ ...sharedConfig, initialX, ...(isRapid && { rapidFire }) } satisfies ShotSettings);
  const isStale = results != null && results.settings !== settings;

  const [resultRef, expectResult] = useScrollToResult(results);
  const fire = () => {
    if (!isConnected || isCalculating) return;
    expectResult();
    sendMessage(
      {
        type: "shotTest",
        data: {
          ...sharedConfig,
          initialX,
          physicalValues: { ...sharedConfig.hardware, ...sharedConfig.aerodynamics },
          shotCount,
          ...(isRapid && { rapidFire }),
          seed: Math.floor(Math.random() * 1e9),
          settings,
        },
      },
      true,
    );
  };

  const { angleError, velocityError } = sharedConfig.hardware;

  return (
    <div className="sweep-view">
      <div className="charts-area">
        <div className="charts-header">
          <div className="view-heading">
            <h2 className="view-title">Shot test</h2>
            <span className="view-meta">
              {isRapid
                ? "Fires each mode's best shot as a fast burst. Every ball slows the flywheel, and the next one may come too soon."
                : "Fires each mode's best shot again and again, every time a little off, like a real shooter."}
            </span>
          </div>
          <button className="calculate-btn" onClick={fire} disabled={!isConnected || isCalculating} title={isConnected ? undefined : "Waiting for the solver"}>
            <span className="icon"><Play size={14} /></span>
            {isCalculating ? "Firing…" : isRapid ? `Fire ${rapidFire.balls} balls` : `Fire ${shotCount.toLocaleString("en-US")} shots`}
          </button>
        </div>

        <div className="result-block" ref={resultRef}>
          {results ? (
            <Playback results={results} isStale={isStale} autoplay={results.receivedAt > openedAt} />
          ) : (
            <div className="empty-state boxed">
              <strong>No shots fired yet</strong>
              Press Fire to see how often Centre and Optimal miss from {+Math.abs(initialX - sharedConfig.target.center.x).toFixed(2)} m.
            </div>
          )}
        </div>
      </div>

      <aside className="tab-sidebar" aria-label="Shot test settings">
        <h2 className="sidebar-title">Shot test settings</h2>

        <div className="tab-config-card shot-kind">
          <div className="segmented" role="radiogroup" aria-label="How to fire">
            <button role="radio" aria-checked={!isRapid} className="segment" onClick={() => setIsRapid(false)}>One by one</button>
            <button role="radio" aria-checked={isRapid} className="segment" onClick={() => setIsRapid(true)}>Rapid fire</button>
          </div>
        </div>

        {!isRapid && <div className="tab-config-card">
          <h3>Shots for each mode</h3>
          <div className="segmented" role="radiogroup" aria-label="Shots for each mode">
            {SHOT_COUNTS.map((count) => (
              <button key={count} role="radio" aria-checked={shotCount === count} className="segment" onClick={() => setShotCount(count)}>
                {count.toLocaleString("en-US")}
              </button>
            ))}
          </div>
        </div>}

        <div className="tab-config-card distance-card">
          <h3>Shooter distance</h3>
          <DistanceSlider initialX={initialX} setInitialX={setInitialX} />
        </div>

        {isRapid && <RapidFireCards rapidFire={rapidFire} onChange={setRapidFire} ballMass={sharedConfig.aerodynamics.mass} mechanism={mechanism} />}

        <div className="sweep-info">
          <p>
            Typical error <span className="big">{angleError}°</span> and <span className="big">{velocityError} m/s</span>
          </p>
          <p className="hint">
            Both modes get the same random errors. Change their size under "Expected mechanism error" in Settings.
            {isRapid && " The balls also come a little unevenly, and the battery is taken as a steady 12 V."}
          </p>
          {isRapid === sharedConfig.hardware.singleShots && (
            <p className="hint">
              {isRapid ? "This is rapid fire, but Optimal plans for single shots." : "This fires one by one, but Optimal plans for rapid fire."}
              {" "}Change that under "Optimal plans for" in Settings.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}

function Playback({ results, isStale, autoplay }: { results: ShotTestResults; isStale: boolean; autoplay: boolean }) {
  const settings = useMemo(() => JSON.parse(results.settings) as ShotSettings, [results]);
  const length = useMemo(() => animationLength(results), [results]);
  const bounds = useMemo(() => boundsOf(results, settings), [results, settings]);
  const landingScale = useMemo(() => landingScaleOf(results, settings.target.radius), [results, settings]);

  const [now, setNow] = useState(() => performance.now());
  const [replayedAt, setReplayedAt] = useState(0);
  // The start time of the run that was skipped
  const [skipped, setSkipped] = useState<number | null>(null);
  const [reducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const startedAt = Math.max(results.receivedAt, replayedAt);
  const isSkipped = skipped === startedAt || ((reducedMotion || !autoplay) && replayedAt < results.receivedAt);
  const time = isSkipped ? length : Math.max(0, Math.min(length, (now - startedAt) / 1000));
  const isPlaying = time < length;

  useEffect(() => {
    if (isSkipped) return;
    let frame = 0;
    const tick = () => {
      const current = performance.now();
      setNow(current);
      if (current - startedAt < length * 1000) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [startedAt, length, isSkipped]);

  const center = results.modes.find((mode) => mode.type === "CENTER");
  const optimal = results.modes.find((mode) => mode.type === "OPTIMAL");
  const verdict = center?.shots.length && optimal?.shots.length ? verdictOf(center, optimal) : null;
  const distance = +Math.abs(settings.initialX - settings.target.center.x).toFixed(2);
  const { rapidFire } = settings;

  return (
    <>
      <div className="shot-bar">
        <p className="shot-verdict" role="status">
          {isPlaying ? (
            `Firing ${results.shotCount.toLocaleString("en-US")} ${rapidFire ? `balls at ${rapidFire.ballsPerSecond} a second` : "shots"} from ${distance} m…`
          ) : rapidFire && (center?.wheel || optimal?.wheel) ? (
            <WheelVerdict modes={results.modes} rapidFire={rapidFire} />
          ) : !verdict ? (
            `Not both modes have a shot from ${distance} m.`
          ) : verdict.better ? (
            <>
              From {distance} m, <b>{verdict.better === "OPTIMAL" ? "Optimal" : "Centre"} missed {verdict.fewerMisses.toLocaleString("en-US")} fewer</b> of{" "}
              {results.shotCount.toLocaleString("en-US")} shots.
            </>
          ) : (
            <>
              From {distance} m, <b>too close to call</b>:{" "}
              {verdict.fewerMisses === 0 ? "both missed the same number." : `a gap of ${verdict.fewerMisses} could be luck.`}
            </>
          )}
        </p>
        {isStale && <span className="shot-stale">Settings changed since. Fire again to update.</span>}
        {isPlaying ? (
          <button className="btn-secondary" onClick={() => setSkipped(startedAt)}>Skip to the result</button>
        ) : (
          <button className="btn-secondary" onClick={() => setReplayedAt(performance.now())}>
            <Reset size={14} />
            Replay
          </button>
        )}
      </div>

      <div className="shot-panels">
        {results.modes.map((mode) => (
          <ShotPanel
            key={mode.type}
            mode={mode}
            settings={settings}
            shotCount={results.shotCount}
            pathPeriod={results.pathPeriod}
            bounds={bounds}
            landingScale={landingScale}
            time={time}
          />
        ))}
      </div>

      {rapidFire && results.modes.some((mode) => mode.wheel) && (
        <Suspense fallback={null}>
          <RateChart modes={results.modes} ballsPerSecond={rapidFire.ballsPerSecond} />
        </Suspense>
      )}
    </>
  );
}

/** Whether the wheel keeps up, and what that costs. */
function WheelVerdict({ modes, rapidFire }: { modes: ModeShots[]; rapidFire: RapidFire }) {
  const { ballsPerSecond, flywheel } = rapidFire;
  const [best, other] = modes.filter((mode) => mode.wheel).sort((a, b) => b.wheel!.hitChance - a.wheel!.hitChance);
  const wheel = best.wheel!;
  const gap = other ? wheel.hitChance - other.wheel!.hitChance : 1;
  const who = gap < 0.01 ? "Both modes score" : `${MODE_NAMES[best.type]} scores`;
  const score = <b>{who} {(ballsPerSecond * wheel.hitChance).toFixed(1)} balls a second</b>;

  if (wheel.setpoint < best.speed! - 0.001) {
    return (
      <>
        <b>The motors can't spin this wheel fast enough.</b> The shot needs {(best.speed! / flywheel.efficiency).toFixed(1)} m/s at its edge and
        they get to {(wheel.setpoint / flywheel.efficiency).toFixed(1)} m/s. Try fewer motor turns per wheel turn, or a bigger wheel.
      </>
    );
  }
  const milliseconds = (seconds: number) => `${Math.round(seconds * 1000)} ms`;
  const lost = best.hitChance! - wheel.hitChance;
  const most = bestRate(wheel);
  const limit = `The most this wheel can score is ${most.scored.toFixed(1)}, at ${most.rate} balls a second.`;
  return lost < 0.01 ? (
    <>The wheel keeps up with {ballsPerSecond} balls a second: it is back at speed {milliseconds(wheel.recoveryTime)} after each. {score}. {limit}</>
  ) : (
    <>
      <b>The wheel falls behind at {ballsPerSecond} balls a second.</b> It needs {milliseconds(wheel.recoveryTime)} after each, and the next comes
      after {milliseconds(1 / ballsPerSecond)}. {score}. {limit}
    </>
  );
}
