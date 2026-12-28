import { CHART } from "../components/chartTheme";
import Canvas from "../components/Canvas";
import {
  MODE_COLORS,
  MODE_NAMES,
  fireTime,
  landingBin,
  type Bounds,
  type LandingScale,
  type ModeShots,
  type ShotSettings,
} from "./shotTest";
import type { WheelResult } from "../rapidFire";

interface Props {
  mode: ModeShots;
  settings: ShotSettings;
  shotCount: number;
  pathPeriod: number;
  bounds: Bounds;
  landingScale: LandingScale;
  /** Seconds since the first shot was fired. */
  time: number;
}

const TRAIL_POINTS = 6;
/** Scored shots whose path stays, faintly, to show the arc. All of them would be one solid band. */
const KEPT_PATHS = 40;
const MISS_LINE = "rgba(239, 106, 94, 0.5)";

/** Never rounds up to a sure 100%. */
const formatChance = (chance: number) => (chance > 0.9999 ? ">99.99" : (chance * 100).toFixed(2));

export default function ShotPanel({ mode, settings, shotCount, pathPeriod, bounds, landingScale, time }: Props) {
  const { shots, wheel } = mode;
  const color = MODE_COLORS[mode.type];
  const { target } = settings;

  let landed = 0;
  let missed = 0;
  let neverReached = 0;
  const bins = new Map<number, { scored: number; missed: number }>();
  shots.forEach((shot, i) => {
    if (time < fireTime(mode, i, shotCount) + shot.landingTime) return;
    landed++;
    if (!shot.scored) missed++;
    if (shot.landing == null) {
      neverReached++;
      return;
    }
    const bin = landingBin(shot.landing, landingScale);
    const count = bins.get(bin) ?? { scored: 0, missed: 0 };
    count[shot.scored ? "scored" : "missed"]++;
    bins.set(bin, count);
  });

  const drawField = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
    const pad = 16;
    const scale = Math.min((width - 2 * pad) / (bounds.maxX - bounds.minX), (height - 2 * pad) / bounds.maxY);
    const left = (width - scale * (bounds.maxX - bounds.minX)) / 2;
    const x = (m: number) => left + (m - bounds.minX) * scale;
    const y = (m: number) => height - pad - m * scale;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = CHART.axis;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y(0));
    ctx.lineTo(width, y(0));
    ctx.stroke();

    ctx.fillStyle = "rgba(163, 162, 154, 0.35)";
    ctx.strokeStyle = "#a3a29a";
    for (const obstacle of settings.obstacles) {
      ctx.beginPath();
      if (obstacle.type === "CIRCLE") {
        ctx.arc(x(obstacle.center.x), y(obstacle.center.y), obstacle.radius * scale, 0, 2 * Math.PI);
      } else {
        obstacle.vertices.forEach((v) => ctx.lineTo(x(v.x), y(v.y)));
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
    }

    const line = (path: number[], from: number, to: number) => {
      ctx.beginPath();
      for (let i = from; i <= to; i++) ctx.lineTo(x(path[2 * i]), y(path[2 * i + 1]));
    };

    // Misses stay on screen, and a few of the scored shots; the rest only while they fly
    ctx.lineWidth = 1.5;
    const balls: { px: number; py: number; missed: boolean }[] = [];
    shots.forEach((shot, i) => {
      const age = time - fireTime(mode, i, shotCount);
      if (age < 0) return;
      const last = shot.path.length / 2 - 1;
      const flying = age < shot.endTime;
      const knownMiss = !shot.scored && age >= shot.landingTime;
      if (!flying) {
        if (knownMiss || i < KEPT_PATHS) {
          ctx.globalAlpha = knownMiss ? 1 : 0.15;
          ctx.strokeStyle = knownMiss ? MISS_LINE : color;
          line(shot.path, 0, last);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        return;
      }

      const at = Math.min(last - 1, Math.floor(age / pathPeriod));
      const step = at === last - 1 ? shot.endTime - at * pathPeriod : pathPeriod;
      const part = step > 0 ? Math.min(1, (age - at * pathPeriod) / step) : 1;
      const px = x(shot.path[2 * at] + part * (shot.path[2 * at + 2] - shot.path[2 * at]));
      const py = y(shot.path[2 * at + 1] + part * (shot.path[2 * at + 3] - shot.path[2 * at + 1]));

      ctx.globalAlpha = knownMiss ? 1 : 0.35;
      ctx.strokeStyle = knownMiss ? MISS_LINE : color;
      line(shot.path, knownMiss ? 0 : Math.max(0, at - TRAIL_POINTS), at);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.globalAlpha = 1;
      balls.push({ px, py, missed: knownMiss });
    });

    const ballRadius = Math.max(2.5, settings.aerodynamics.radius * scale);
    for (const ball of balls) {
      ctx.fillStyle = ball.missed ? CHART.red : color;
      ctx.beginPath();
      ctx.arc(ball.px, ball.py, ballRadius, 0, 2 * Math.PI);
      ctx.fill();
    }

    const dx = target.axis === "HORIZONTAL" ? target.radius : 0;
    const dy = target.axis === "VERTICAL" ? target.radius : 0;
    ctx.strokeStyle = CHART.green;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x(target.center.x - dx), y(target.center.y - dy));
    ctx.lineTo(x(target.center.x + dx), y(target.center.y + dy));
    ctx.stroke();

    ctx.fillStyle = CHART.neutral;
    ctx.beginPath();
    ctx.arc(x(settings.initialX), y(settings.origin.initialY), 5, 0, 2 * Math.PI);
    ctx.fill();
  };

  const drawLandings = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
    const base = height - 22;
    const barWidth = width / (2 * landingScale.sideBins + 1);
    const x = (bin: number) => width / 2 + (bin - 0.5) * barWidth;
    const edge = (target.radius / landingScale.binWidth) * barWidth;

    ctx.fillStyle = "rgba(95, 207, 138, 0.1)";
    ctx.fillRect(width / 2 - edge, 0, 2 * edge, base);
    for (const [bin, count] of bins) {
      const total = count.scored + count.missed;
      const barHeight = Math.max(2, (total / landingScale.tallest) * (base - 6));
      const missHeight = (count.missed / total) * barHeight;
      ctx.fillStyle = color;
      ctx.fillRect(x(bin) + 0.5, base - barHeight, barWidth - 1, barHeight - missHeight);
      ctx.fillStyle = CHART.red;
      ctx.fillRect(x(bin) + 0.5, base - missHeight, barWidth - 1, missHeight);
    }
    ctx.fillStyle = CHART.axis;
    ctx.fillRect(0, base, width, 1);
    ctx.fillStyle = CHART.green;
    ctx.fillRect(width / 2 - edge, base, 2 * edge, 3);

    ctx.font = "11px system-ui, sans-serif";
    ctx.fillStyle = CHART.tick.fill;
    ctx.textAlign = "center";
    ctx.fillText(`target, ${+(target.radius * 200).toFixed(1)} cm`, width / 2, height - 5);
    const [near, far] = target.axis === "VERTICAL" ? ["low", "high"] : ["short", "long"];
    ctx.textAlign = "left";
    ctx.fillText(near, 0, height - 5);
    ctx.textAlign = "right";
    ctx.fillText(far, width, height - 5);
  };

  return (
    <section className="view-panel shot-panel">
      <header className="panel-header">
        <h3 className="panel-title" style={{ color }}>{MODE_NAMES[mode.type]}</h3>
        {mode.pitch != null && mode.speed != null && (
          <span className="panel-sub mono">{mode.pitch.toFixed(1)}° at {mode.speed.toFixed(2)} m/s</span>
        )}
      </header>

      {mode.hitChance == null ? (
        <div className="empty-state">
          <strong>No shot from here</strong>
          Nothing reaches the target inside the shooter limits.
        </div>
      ) : (
        <>
          <div className="shot-stats">
            <div className="stat">
              <span className="stat-label">Shots</span>
              <span className="stat-value">{landed.toLocaleString("en-US")}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Missed</span>
              <span className="stat-value shot-missed">{missed.toLocaleString("en-US")}</span>
            </div>
            {wheel ? (
              <div className="stat" title="The share of balls that score, over many bursts like this one">
                <span className="stat-label">Scores on average</span>
                <span className="stat-value">{formatChance(wheel.hitChance)}<small>%</small></span>
              </div>
            ) : (
              <div className="stat" title="What the solver calculates for this shot. Fire enough shots and the share that scores comes close to it.">
                <span className="stat-label">Calculated chance</span>
                <span className="stat-value">{formatChance(mode.hitChance)}<small>%</small></span>
              </div>
            )}
          </div>

          <Canvas
            className="shot-field"
            aspectRatio={(bounds.maxX - bounds.minX) / bounds.maxY}
            draw={drawField}
            label={`${MODE_NAMES[mode.type]}: ${landed} shots fired, ${missed} missed`}
          />

          <div className="shot-landings-head">
            <span>{wheel ? "Exit speed the wheel has" : "Where they land"}</span>
            {wheel && <span>90% back after {Math.round(wheel.recoveryTime * 1000)} ms</span>}
            {!wheel && neverReached > 0 && <span className="shot-missed">{neverReached.toLocaleString("en-US")} never reached the target</span>}
          </div>
          {wheel ? (
            <Canvas className="shot-landings" draw={drawWheel(mode, wheel, time)} label="The speed of the wheel through the burst, and the speeds that score" />
          ) : (
            <Canvas className="shot-landings" draw={drawLandings} label="How many shots landed at each distance from the target centre" />
          )}
        </>
      )}
    </section>
  );
}

const CURVE_POINTS = 10; // from one ball to the next

/** The wheel through the burst: every ball takes some of its speed, and those that come before it is back leave slower. */
const drawWheel = (mode: ModeShots, wheel: WheelResult, time: number) => (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  const color = MODE_COLORS[mode.type];
  const { balls, setpoint, scoring } = wheel;
  const left = 34;
  const base = height - 22;
  const last = balls[balls.length - 1];
  const end = last.time + Math.min(1.5 * last.recovery, 0.4) + 0.05;
  const slowest = Math.min(...balls.map((ball) => ball.after), scoring?.low ?? setpoint);
  const fastest = Math.max(setpoint, scoring?.high ?? setpoint);
  const pad = (fastest - slowest) * 0.08;
  const x = (t: number) => left + (t / end) * (width - left - 6);
  const y = (speed: number) => base - ((speed - slowest + pad) / (fastest - slowest + 2 * pad)) * (base - 4);

  if (scoring) {
    ctx.fillStyle = "rgba(95, 207, 138, 0.13)";
    ctx.fillRect(left, y(scoring.high), width - left, y(scoring.low) - y(scoring.high));
  }

  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.moveTo(x(0), y(setpoint));
  balls.forEach((ball, i) => {
    if (ball.time > time) return;
    ctx.lineTo(x(ball.time), y(ball.before));
    ctx.lineTo(x(ball.time), y(ball.after));
    const next = balls[i + 1];
    const until = Math.min(next?.time ?? end, time);
    // It comes back quickly at first and eases in at the end, to exactly what the next ball finds
    const missing = setpoint - ball.after;
    const found = next ? setpoint - next.before : 0;
    const rate = next && found > 1e-6 ? Math.log(missing / found) / (next.time - ball.time) : Math.LN10 / ball.recovery;
    for (let k = 1; k <= CURVE_POINTS; k++) {
      const since = ((until - ball.time) * k) / CURVE_POINTS;
      ctx.lineTo(x(ball.time + since), y(setpoint - missing * Math.exp(-rate * since)));
    }
  });
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Each ball with the speed it got, red once it is known to miss
  balls.forEach((ball, i) => {
    if (ball.time > time) return;
    const shot = mode.shots[i];
    ctx.fillStyle = !shot.scored && time >= ball.time + shot.landingTime ? CHART.red : color;
    ctx.beginPath();
    ctx.arc(x(ball.time), y(ball.before), 3, 0, 2 * Math.PI);
    ctx.fill();
  });

  ctx.fillStyle = CHART.axis;
  ctx.fillRect(left, base, width - left, 1);
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = CHART.tick.fill;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const speed of scoring ? [scoring.low, setpoint, scoring.high] : [setpoint]) {
    // Not over the middle one
    if (speed !== setpoint && Math.abs(y(speed) - y(setpoint)) < 13) continue;
    ctx.fillText(speed.toFixed(1), left - 6, Math.max(7, Math.min(base - 6, y(speed))));
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText("m/s", 0, height - 5);
  ctx.fillText("green: scores", left, height - 5);
  ctx.textAlign = "right";
  ctx.fillText(`${last.time.toFixed(1)} s`, width, height - 5);
};
