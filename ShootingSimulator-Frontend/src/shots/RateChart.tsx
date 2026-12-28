import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "../components/ChartParts";
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import type { ModeShots } from "./shotTest";
import { MODE_COLORS, MODE_NAMES } from "./shotTest";

/** Firing faster only helps while the wheel keeps up: how many balls score every second, at every rate of fire. */
export default function RateChart({ modes, ballsPerSecond }: { modes: ModeShots[]; ballsPerSecond: number }) {
  const shown = modes.filter((mode) => mode.wheel);
  const rates = shown[0].wheel!.byRate.length;
  const data = Array.from({ length: rates }, (_, i) => ({
    rate: i + 1,
    fired: i + 1,
    ...Object.fromEntries(shown.map((mode) => [mode.type, +((i + 1) * mode.wheel!.byRate[i]).toFixed(2)])),
  }));

  return (
    <section className="view-panel">
      <header className="panel-header">
        <h3 className="panel-title">Balls scored every second</h3>
        <span className="panel-sub">if these same shots, aimed for {ballsPerSecond} a second, were fired at another rate</span>
      </header>
      <div style={{ width: "100%", height: "100%", minHeight: "260px", flex: 1 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 20, right: 20, left: -16, bottom: 0 }}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis dataKey="rate" {...axisProps} type="number" domain={[1, rates]} ticks={[1, 5, 10, 15, 20, 25, 30]} />
            <YAxis {...axisProps} domain={[0, rates]} ticks={[0, 10, 20, 30]} />
            <Tooltip content={<ChartTooltip title={(label) => `${label} fired per second`} />} cursor={{ stroke: CHART.axis }} />
            <Legend wrapperStyle={legendStyle} iconType="plainline" />
            <ReferenceLine x={ballsPerSecond} stroke={CHART.neutral} strokeDasharray="4 4" label={{ position: "top", value: "This burst", fill: CHART.neutral, fontSize: 12 }} />
            <Line dataKey="fired" name="If all scored" stroke={CHART.neutral} strokeWidth={1.5} strokeDasharray="2 5" dot={false} isAnimationActive={false} />
            {shown.map((mode) => (
              <Line key={mode.type} dataKey={mode.type} name={MODE_NAMES[mode.type]} stroke={MODE_COLORS[mode.type]} strokeWidth={2.5} dot={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
