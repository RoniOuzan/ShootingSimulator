import { useMemo } from "react";
import Canvas from "../components/Canvas";
import { EmptyChart } from "../components/ChartParts";
import { CHART } from "../components/chartTheme";
import { parseVelocityVector, type ErrorRoom, type SharedConfig, type Trajectory } from "../types";
import "./ToleranceGraph.css";

interface Props {
  /** The slowest and the fastest shot that score at each pitch, and the shot picked between them. */
  closeTrajectories: Trajectory[];
  farTrajectories: Trajectory[];
  centerTrajectories?: Trajectory[];
  bestTrajectory: Trajectory | null;
  /** The biggest ellipse of errors that all score. Without it only the robot's own window is drawn. */
  errorRoom?: ErrorRoom | null;
  hardwareConfig: SharedConfig["hardware"];
}

interface BasinPoint {
  angle: number;
  slowest: number;
  fastest: number;
  picked?: number;
}

const SPEED_WINDOW = CHART.orange;
const PITCH_WINDOW = "#a974f0";
const MARGIN = { top: 16, right: 20, bottom: 44, left: 56 };

function basinOf(close: Trajectory[], far: Trajectory[], center: Trajectory[]): BasinPoint[] {
  const byPitch = new Map<string, Partial<BasinPoint> & { angle: number }>();
  const add = (trajectories: Trajectory[], key: "slowest" | "fastest" | "picked") => {
    for (const trajectory of trajectories) {
      const { angle, velocity } = parseVelocityVector(trajectory.initialShootingVelocity);
      const id = angle.toFixed(2);
      const point = byPitch.get(id) ?? { angle };
      point[key] = velocity;
      byPitch.set(id, point);
    }
  };
  add(close, "slowest");
  add(far, "fastest");
  add(center, "picked");
  return [...byPitch.values()]
    .filter((p): p is BasinPoint => p.slowest != null && p.fastest != null)
    .sort((a, b) => a.angle - b.angle);
}

/** How far the pitch can move from the best shot, at its speed, before it leaves the basin. */
function pitchWindow(basin: BasinPoint[], angle: number, speed: number) {
  const inside = (p: BasinPoint) => speed >= p.slowest && speed <= p.fastest;
  const nearest = basin.reduce((best, p, i) => (Math.abs(p.angle - angle) < Math.abs(basin[best].angle - angle) ? i : best), 0);

  const edge = (step: 1 | -1) => {
    let i = nearest;
    if (!inside(basin[i])) return angle;
    while (basin[i + step] && inside(basin[i + step])) i += step;
    const last = basin[i];
    const next = basin[i + step];
    if (!next) return last.angle;
    // Where the edge crosses the best speed, between the last pitch that scores and the first that doesn't
    const key = speed < next.slowest ? "slowest" : "fastest";
    const share = next[key] === last[key] ? 0 : (speed - last[key]) / (next[key] - last[key]);
    return last.angle + Math.max(0, Math.min(1, share)) * (next.angle - last.angle);
  };
  return { low: Math.min(angle, edge(-1)), high: Math.max(angle, edge(1)), slowest: basin[nearest].slowest, fastest: basin[nearest].fastest };
}

/** Round grid values that cover a range with about this many lines. */
function ticks(min: number, max: number, count: number): number[] {
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? rough;
  const values: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) values.push(+v.toFixed(6));
  return values;
}

/** Every pitch and speed that scores, with the best shot in it and how far off it can be. */
export default function ToleranceGraph({ closeTrajectories, farTrajectories, centerTrajectories, bestTrajectory, errorRoom, hardwareConfig }: Props) {
  const basin = useMemo(
    () => basinOf(closeTrajectories ?? [], farTrajectories ?? [], centerTrajectories ?? []),
    [closeTrajectories, farTrajectories, centerTrajectories],
  );

  if (basin.length === 0) {
    return <EmptyChart title="Nothing scores from here">No pitch and speed inside the shooter limits reaches the target.</EmptyChart>;
  }

  const best = bestTrajectory && parseVelocityVector(bestTrajectory.initialShootingVelocity);
  const window = best && pitchWindow(basin, best.angle, best.velocity);
  const tolerance = bestTrajectory?.tolerance;

  const draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
    const slowest = Math.min(...basin.map((p) => p.slowest));
    const fastest = Math.max(...basin.map((p) => p.fastest));
    const speedPad = Math.max(0.1, (fastest - slowest) * 0.06);
    const speeds = [slowest - speedPad, fastest + speedPad];
    const pitchPad = Math.max(1, (basin[basin.length - 1].angle - basin[0].angle) * 0.06);
    const pitches = [basin[0].angle - pitchPad, basin[basin.length - 1].angle + pitchPad];

    const plotWidth = width - MARGIN.left - MARGIN.right;
    const plotHeight = height - MARGIN.top - MARGIN.bottom;
    const bottom = MARGIN.top + plotHeight;
    const x = (angle: number) => MARGIN.left + ((angle - pitches[0]) / (pitches[1] - pitches[0])) * plotWidth;
    const y = (speed: number) => bottom - ((speed - speeds[0]) / (speeds[1] - speeds[0])) * plotHeight;

    const line = (points: [number, number][]) => {
      ctx.beginPath();
      points.forEach(([px, py]) => ctx.lineTo(px, py));
    };

    // Grid and axes
    ctx.lineWidth = 1;
    ctx.strokeStyle = CHART.grid;
    ctx.fillStyle = CHART.tick.fill;
    ctx.font = "11px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    for (const angle of ticks(pitches[0], pitches[1], 6)) {
      line([[x(angle), MARGIN.top], [x(angle), bottom]]);
      ctx.stroke();
      ctx.fillText(`${angle}°`, x(angle), bottom + 14);
    }
    ctx.textAlign = "right";
    for (const speed of ticks(speeds[0], speeds[1], 6)) {
      line([[MARGIN.left, y(speed)], [width - MARGIN.right, y(speed)]]);
      ctx.stroke();
      ctx.fillText(`${speed}`, MARGIN.left - 8, y(speed));
    }
    ctx.textAlign = "center";
    ctx.fillText("Pitch", MARGIN.left + plotWidth / 2, height - 10);
    ctx.save();
    ctx.translate(14, MARGIN.top + plotHeight / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Exit velocity (m/s)", 0, 0);
    ctx.restore();

    // The basin, between the slowest and the fastest shot that score
    const top = basin.map((p): [number, number] => [x(p.angle), y(p.fastest)]);
    const low = basin.map((p): [number, number] => [x(p.angle), y(p.slowest)]);
    line([...top, ...[...low].reverse()]);
    ctx.closePath();
    ctx.fillStyle = "rgba(95, 207, 138, 0.16)";
    ctx.fill();
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = CHART.green;
    line(top);
    ctx.stroke();
    ctx.strokeStyle = CHART.red;
    line(low);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = CHART.axis;
    line(basin.filter((p) => p.picked != null).map((p) => [x(p.angle), y(p.picked!)]));
    ctx.stroke();

    if (!best || !window) return;
    const bx = x(best.angle);
    const by = y(best.velocity);

    // How far the speed and the pitch can be off, each on its own
    const cap = 7;
    ctx.lineWidth = 3;
    ctx.strokeStyle = SPEED_WINDOW;
    line([[bx, y(window.slowest)], [bx, y(window.fastest)]]);
    ctx.stroke();
    for (const end of [y(window.slowest), y(window.fastest)]) {
      line([[bx - cap, end], [bx + cap, end]]);
      ctx.stroke();
    }
    ctx.strokeStyle = PITCH_WINDOW;
    line([[x(window.low), by], [x(window.high), by]]);
    ctx.stroke();
    for (const end of [x(window.low), x(window.high)]) {
      line([[end, by - cap], [end, by + cap]]);
      ctx.stroke();
    }

    // The biggest ellipse of errors that all score
    if (errorRoom) {
      ctx.beginPath();
      ctx.ellipse(bx, by, x(best.angle + errorRoom.pitch) - bx, by - y(best.velocity + errorRoom.speed), 0, 0, 2 * Math.PI);
      ctx.strokeStyle = CHART.accent;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // When the robot shoots. Its axes are (velocity, pitch), turned by the ellipse's angle, exactly as the robot reads it
    if (tolerance) {
      const tilt = (tolerance.ellipseAngle * Math.PI) / 180;
      const points: [number, number][] = [];
      for (let i = 0; i < 72; i++) {
        const t = (i / 72) * 2 * Math.PI;
        const u = (Math.cos(t) >= 0 ? tolerance.velocityPositive : tolerance.velocityNegative) * Math.cos(t);
        const v = (Math.sin(t) >= 0 ? tolerance.anglePositive : tolerance.angleNegative) * Math.sin(t);
        points.push([
          x(best.angle - u * Math.sin(tilt) + v * Math.cos(tilt)),
          y(best.velocity + u * Math.cos(tilt) + v * Math.sin(tilt)),
        ]);
      }
      line(points);
      ctx.closePath();
      ctx.fillStyle = "rgba(238, 237, 232, 0.12)";
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = CHART.neutral;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    drawStar(ctx, bx, by);
  };

  const signed = (low: number, high: number, digits: number) => `−${low.toFixed(digits)} / +${high.toFixed(digits)}`;

  return (
    <div className="tolerance-graph">
      <Canvas className="tolerance-canvas" draw={draw} label="Pitch and exit velocity combinations that score, with the best shot" />
      {best && window && (
        <dl className="tolerance-readout">
          <div>
            <dt>Best shot</dt>
            <dd>{best.angle.toFixed(1)}° at {best.velocity.toFixed(2)} m/s</dd>
          </div>
          <div style={{ color: SPEED_WINDOW }}>
            <dt>Speed alone can be off</dt>
            <dd>{signed(best.velocity - window.slowest, window.fastest - best.velocity, 2)} m/s</dd>
          </div>
          <div style={{ color: PITCH_WINDOW }}>
            <dt>Pitch alone can be off</dt>
            <dd>{signed(best.angle - window.low, window.high - best.angle, 1)}°</dd>
          </div>
          {errorRoom && (
            <div style={{ color: CHART.accent }}>
              <dt>Both at once</dt>
              <dd>±{errorRoom.speed.toFixed(2)} m/s and ±{errorRoom.pitch.toFixed(1)}°</dd>
            </div>
          )}
          <div style={{ color: CHART.neutral }}>
            <dt>Dashed area</dt>
            <dd className="plain">
              Where the robot is allowed to shoot, with {hardwareConfig.velocityError} m/s and {hardwareConfig.angleError}° kept back for mechanism error
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? 11 : 5;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  }
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#121211";
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
}
