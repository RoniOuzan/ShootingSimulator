import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ReactNode } from "react";
import { ChartTooltip } from "../components/ChartParts";
import { CHART, axisProps } from "../components/chartTheme";
import { LineSwatch } from "./ShooterList";
import { GOOD, IN_SETTINGS, lineOf, scoreOf, type ComparePoint, type Score } from "./shooters";

export interface ComparedShooter {
  id: string;
  name: string;
  line: number;
  points: ComparePoint[];
}

const tooltip = <ChartTooltip title={(label) => `${label} m`} sub={() => "of 100 balls score"} />;
const outOf100 = (chance: number) => Math.round(chance * 100);
const meters = (v: number) => v.toFixed(1);

/** The balls of 100 on the axis: from as far up as the lowest line allows, as most differences are near the top. */
function scoreTicks(lowest: number) {
  const [from, step] = lowest >= 0.8 ? [80, 5] : lowest >= 0.5 ? [50, 10] : [0, 20];
  return Array.from({ length: (100 - from) / step + 1 }, (_, i) => from + i * step);
}

/** Every whole meter, or every second one when there are many. */
function distanceTicks(from: number, to: number) {
  const step = to - from > 10 ? 2 : 1;
  return Array.from({ length: Math.floor(to) - Math.ceil(from) + 1 }, (_, i) => Math.ceil(from) + i).filter((meter) => meter % step === 0);
}

/** Which one scores the most, in words. A difference of less than one ball in 100 is none. */
function Verdict({ first, second }: { first: [ComparedShooter, Score]; second?: [ComparedShooter, Score] }) {
  const [best, { average }] = first;
  const nameOf = ({ id, name }: ComparedShooter, isFirst = false) => (id !== IN_SETTINGS ? name : isFirst ? "The one in Settings" : "the one in Settings");
  if (!second) return <><b>{nameOf(best, true)}</b> scores {outOf100(average)} of 100 balls on average.</>;
  const more = Math.round((average - second[1].average) * 100);
  if (more < 1) return <><b>{nameOf(best, true)}</b> and <b>{nameOf(second[0])}</b> score about the same: {outOf100(average)} of 100 balls on average.</>;
  return <><b>{nameOf(best, true)}</b> scores the most: {outOf100(average)} of 100 balls on average, {more} more than {nameOf(second[0])}.</>;
}

interface Props {
  shooters: ComparedShooter[];
  ballsPerSecond: number;
  /** What to do about it, right under who scores the most. */
  headline: ReactNode;
}

export default function CompareResultsPanel({ shooters, ballsPerSecond, headline }: Props) {
  const ranked = shooters
    .map((shooter): [ComparedShooter, Score] => [shooter, scoreOf(shooter.points)])
    .sort(([, a], [, b]) => b.average - a.average);

  // One row for every distance, with the balls of 100 that score for every shooter
  const rows = shooters[0].points.map(({ distance }, i) => ({
    distance,
    ...Object.fromEntries(shooters.map(({ id, points }) => [id, points[i].hitChance == null ? null : Math.round(points[i].hitChance * 1000) / 10])),
  }));
  const ticks = scoreTicks(Math.min(...shooters.flatMap(({ points }) => points.map((p) => p.hitChance ?? 1))));

  return (
    <>
      <div className="compare-verdict">
        <p className="shot-verdict"><Verdict first={ranked[0]} second={ranked[1]} /></p>
        <p className="shot-verdict">{headline}</p>
      </div>

      <section className="view-panel compare-chart">
        <header className="panel-header">
          <h3 className="panel-title">Balls that score, of 100</h3>
          <span className="panel-sub">by distance (m), at {ballsPerSecond} {ballsPerSecond === 1 ? "ball" : "balls"} a second. A line ends where the shooter can't reach.</span>
        </header>
        <div className="legend compare-legend">
          {shooters.map(({ id, name, line }) => <span key={id} className="legend-item"><LineSwatch line={line} /> {name}</span>)}
        </div>
        <div className="compare-plot">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="distance" {...axisProps} type="number" domain={["dataMin", "dataMax"]} ticks={distanceTicks(rows[0].distance, rows[rows.length - 1].distance)} />
              <YAxis {...axisProps} domain={[ticks[0], 100]} ticks={ticks} interval={0} width={36} />
              <ReferenceLine y={GOOD * 100} stroke={CHART.axis} strokeDasharray="1 5" />
              <Tooltip content={tooltip} cursor={{ stroke: CHART.axis }} />
              {shooters.map(({ id, name, line }) => (
                <Line
                  key={id} dataKey={id} name={name} type="linear" stroke={lineOf(line).color} strokeDasharray={lineOf(line).dash}
                  strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="view-panel compare-table" role="table" aria-label="The shooters compared">
        <div className="compare-row head" role="row">
          {["Shooter", "On average", "9 of 10 from", "Hood uses", "Fastest shot", "Spins up in", "Flies up to"].map((title) => <span key={title} role="columnheader">{title}</span>)}
        </div>
        {ranked.map(([{ id, name, line }, { average, weak, good, pitch, fastest, spinUp, highest }]) => (
          <div key={id} className="compare-row" role="row">
            <span className="compare-name" role="cell"><LineSwatch line={line} /> {name}</span>
            <Cell label="On average" value={outOf100(average)} unit="of 100" note={average - weak >= 0.01 ? `${outOf100(weak)} at 9 V` : undefined} />
            <Cell label="9 of 10 from" value={good && (good.to > good.from ? `${meters(good.from)}–${meters(good.to)}` : meters(good.from))} unit="m" />
            <Cell label="Hood uses" value={pitch && (Math.round(pitch.to) > Math.round(pitch.from) ? `${Math.round(pitch.from)}–${Math.round(pitch.to)}` : Math.round(pitch.from))} unit="°" />
            <Cell label="Fastest shot" value={fastest && meters(fastest)} unit="m/s" />
            <Cell label="Spins up in" value={spinUp && spinUp.toFixed(1)} unit="s" />
            <Cell label="Flies up to" value={highest && meters(highest)} unit="m" />
          </div>
        ))}
      </section>
    </>
  );
}

function Cell({ label, value, unit, note }: { label: string; value: string | number | null; unit: string; note?: string }) {
  return (
    <span className="compare-cell" role="cell">
      <span className="compare-label">{label}</span>
      {value === null ? <span className="compare-none">nowhere</span> : <b>{value}{unit !== "°" && " "}<small>{unit}</small></b>}
      {note && <small className="compare-weak" title="With a weak battery">{note}</small>}
    </span>
  );
}
