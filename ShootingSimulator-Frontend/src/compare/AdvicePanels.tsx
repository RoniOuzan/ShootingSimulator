import type { ReactNode } from "react";
import { Plus } from "../components/Icons";
import { DEFAULT_CONFIG } from "../defaultConfig";
import { NO_DIFFERENCE, bestRateOf, sortedHelps, type Advice, type TriedChange } from "./advice";
import type { ShooterParts } from "./shooters";

const balls = (v: number) => (Math.abs(v) < 0.05 ? "0" : v.toFixed(1));
const signed = (v: number) => (Math.abs(v) < 0.05 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}`);
const seconds = (v: number) => v.toFixed(1);

/** The advice in two or three short sentences. */
export function AdviceHeadline({ advice, name }: { advice: Advice; name: ReactNode }) {
  const { helps, score, rates, settings: { ballsPerSecond } } = advice;
  const [best] = sortedHelps(advice).good;
  const motor = helps.find((change) => change.name === "One more motor");
  const rate = bestRateOf(advice);
  const now = rates.find((r) => r.rate === ballsPerSecond)!;
  return (
    <>
      {!best || best.gain < 1
        ? <>No single change gives {name} even one more ball of 100: it already scores {Math.round(score.average * 100)}.</>
        : <>What helps {name} the most: <b>{best.name.toLowerCase()}</b>, {balls(best.gain)} more balls of 100.</>}
      {motor && best && motor !== best && best.gain >= 1 && (motor.gain < NO_DIFFERENCE ? " One more motor makes no difference." : ` One more motor adds ${balls(motor.gain)}.`)}
      {rate.rate > ballsPerSecond && rate.scored > 1.1 * now.scored && (
        <> Feeding <b>{rate.rate} balls a second</b> scores {balls(rate.scored)} of them, not {balls(now.scored)}.</>
      )}
    </>
  );
}

interface Props {
  advice: Advice;
  isAdded: (shooter: ShooterParts) => boolean;
  /** Not there when no more shooters can be saved. */
  onAdd?: (shooter: ShooterParts, name: string) => void;
}

export default function AdvicePanels({ advice, isAdded, onAdd }: Props) {
  const { simpler, score, useless, settings: { shooter: { hardware, flywheel } } } = advice;
  const { good, risky, same: noDifference, bad } = sortedHelps(advice);
  const same = [...noDifference.map(({ name }) => name.toLowerCase()), ...useless];
  const doesScore = score.average > 0;
  const guesses = [
    ...(hardware.angleError === DEFAULT_CONFIG.hardware.angleError && hardware.velocityError === DEFAULT_CONFIG.hardware.velocityError ? ["the pitch and speed error"] : []),
    ...(flywheel.loss === 1 ? ["how much speed a ball takes from the wheel"] : []),
  ];
  const row = (change: TriedChange) => (
    <ChangeRow key={change.name} change={change} advice={advice} isAdded={isAdded(change.shooter)} onAdd={onAdd && (() => onAdd(change.shooter, change.saveAs))} />
  );

  return (
    <>
      <div className="panel-row advice-row">
        <Causes advice={advice} />
        {doesScore && <Rates advice={advice} />}
      </div>

      <section className="view-panel">
        <header className="panel-header">
          <h3 className="panel-title">What would help</h3>
          <span className="panel-sub">how many more balls of 100 score with only that changed</span>
        </header>
        {good.length > 0 ? good.map(row) : <p className="hint">Nothing here makes a real difference.</p>}
        {risky.length > 0 && (
          <p className="hint advice-rest">
            <b>Only with a full battery:</b> {risky.map(({ name, gain, weakGain }) => `${name.toLowerCase()} (${signed(gain)}, but ${signed(weakGain)} when it is weak)`).join(", ")}.
          </p>
        )}
        {same.length > 0 && <p className="hint advice-rest"><b>No real difference:</b> {same.join(", ")}.</p>}
        {bad.length > 0 && <p className="hint advice-rest"><b>Worse:</b> {bad.map(({ name, gain }) => `${name.toLowerCase()} (${signed(gain)})`).join(", ")}.</p>}
        {guesses.length > 0 && (
          <p className="hint advice-rest">
            <b>Still a guess:</b> {guesses.join(", and ")}. The order depends on it, and the faster you feed the more. The Calibration tab measures yours.
          </p>
        )}
      </section>

      {doesScore && <section className="view-panel">
        <header className="panel-header">
          <h3 className="panel-title">What you could leave out</h3>
          <span className="panel-sub">how many balls of 100 a simpler shooter costs</span>
        </header>
        {simpler.map(row)}
        {score.pitch && hardware.minAngle < hardware.maxAngle && (
          <p className="hint advice-rest">
            <b>The hood</b> moves from {hardware.minAngle} to {hardware.maxAngle}°, but the best shots only use {Math.floor(score.pitch.from)} to {Math.ceil(score.pitch.to)}°.
          </p>
        )}
      </section>}
    </>
  );
}

function ChangeRow({ change, advice, isAdded, onAdd }: { change: TriedChange; advice: Advice; isAdded: boolean; onAdd?: () => void }) {
  const { name, about, note, gain, weakGain, far, spinUp } = change;
  const before = advice.score.spinUp ?? 0;
  return (
    <div className="change">
      <div className="change-text">
        <span className="change-name">{name}</span>
        <span className="change-about">
          {about}
          {Math.abs(spinUp) >= 0.1 && ` It spins up in ${seconds(before + spinUp)} s, not ${seconds(before)}.`}
          {Math.abs(far.after - far.before) >= 1.5 && ` From ${advice.furthest} m, ${Math.round(far.after)} of 100 score, not ${Math.round(far.before)}.`}
          {Math.abs(weakGain - gain) >= 1 && ` With a weak battery: ${signed(weakGain)}.`}
        </span>
        {note && <span className="change-note">{note}</span>}
      </div>
      <b className={`change-gain ${gain >= NO_DIFFERENCE ? "good" : gain <= -NO_DIFFERENCE ? "bad" : ""}`}>{signed(gain)}</b>
      <button className="btn-secondary" disabled={isAdded || !onAdd} onClick={onAdd} aria-label={`Add "${name}" to your shooters`} title="Save it as a shooter, to compare or change">
        {isAdded ? "Added" : <><Plus size={12} /> Add</>}
      </button>
    </div>
  );
}

function Causes({ advice: { causes, score } }: { advice: Advice }) {
  const missed = (1 - score.average) * 100, missedWeak = (1 - score.weak) * 100;
  const most = Math.max(...causes.map(({ lost }) => lost));
  return (
    <section className="view-panel">
      <header className="panel-header">
        <h3 className="panel-title">Why balls miss</h3>
        <span className="panel-sub">{balls(missed)} of 100 miss</span>
      </header>
      {causes.length === 0 ? <p className="hint">Hardly any do.</p> : (
        <>
          {causes.map(({ name, lost }) => (
            <div key={name} className="advice-bar">
              <span>{name}</span>
              <b>{balls(lost)}</b>
              <span className="advice-track"><span style={{ width: `${(lost / most) * 100}%` }} /></span>
            </div>
          ))}
          <p className="hint">How many of them would score without it. Many balls miss for two reasons, so these don't add up.</p>
        </>
      )}
      {missedWeak - missed >= NO_DIFFERENCE && <p className="hint advice-rest"><b>With a weak battery</b> (9 V), {balls(missedWeak)} of 100 miss.</p>}
    </section>
  );
}

function Rates({ advice }: { advice: Advice }) {
  const { rates, settings: { ballsPerSecond } } = advice;
  const best = bestRateOf(advice);
  const most = Math.max(...rates.map(({ scored }) => scored));
  return (
    <section className="view-panel">
      <header className="panel-header">
        <h3 className="panel-title">How fast to feed it</h3>
        <span className="panel-sub">balls that score every second</span>
      </header>
      {rates.map(({ rate, chance, scored }) => (
        <div key={rate} className={`advice-bar rate ${rate === best.rate ? "best" : ""}`}>
          <span>{rate} a second{rate === ballsPerSecond && <em> now</em>}</span>
          <span className="advice-track"><span style={{ width: `${(scored / most) * 100}%` }} /></span>
          <b>{balls(scored)}</b>
          <small>{Math.round(chance * 100)} of 100</small>
        </div>
      ))}
      <p className="hint">
        {best.rate === rates[rates.length - 1].rate ? "The faster the better, as far as this wheel goes." : `Faster than about ${best.rate} hardly adds any: the wheel isn't back in time.`}
      </p>
    </section>
  );
}
