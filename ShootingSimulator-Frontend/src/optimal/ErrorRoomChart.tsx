import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { CHART, axisProps } from "../components/chartTheme";
import { ChartTooltip, EmptyChart } from "../components/ChartParts";
import type { PitchScore } from "../types";

interface Props {
  scores: PitchScore[];
  bestAngle: number | null;
  minAngle: number;
  maxAngle: number;
  pitchPerSpeed: number;
}

/** How far off the best shot at every pitch can be and still score. */
export default function ErrorRoomChart({ scores, bestAngle, minAngle, maxAngle, pitchPerSpeed }: Props) {
  if (scores.length === 0) {
    return <EmptyChart title="No shot to rate yet">Nothing scores from here, or the first solve is still running.</EmptyChart>;
  }

  const tooltip = (
    <ChartTooltip
      title={(label) => `Pitch ${(+label).toFixed(1)}°`}
      sub={(p) => `±${p[0].payload.room.toFixed(2)} m/s or ±${(p[0].payload.room * pitchPerSpeed).toFixed(1)}° at ${p[0].payload.speed.toFixed(2)} m/s`}
    />
  );

  return (
    <div style={{ width: "100%", height: "100%", minHeight: "300px", flex: 1 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={scores} margin={{ top: 20, right: 20, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis dataKey="angle" {...axisProps} type="number" domain={[minAngle, maxAngle]} tickCount={10} />
          <YAxis {...axisProps} domain={[0, "auto"]} tickFormatter={(v) => (+v).toFixed(2)} />
          <Tooltip content={tooltip} cursor={{ stroke: CHART.axis }} />
          {bestAngle != null && (
            <ReferenceLine
              x={bestAngle}
              stroke={CHART.accent}
              strokeDasharray="4 4"
              label={{ position: "top", value: "Best", fill: CHART.accent, fontSize: 12 }}
            />
          )}
          <Line type="linear" dataKey="room" name="Room for error (m/s)" stroke={CHART.green} strokeWidth={3} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
