import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import { ChartTooltip, EmptyChart } from "../components/ChartParts";

interface RobustnessChartProps {
  data: any[];
  bestAngle: number;
  minAngle: number;
  maxAngle: number;
}

// Destructure the new props
export default function RobustnessChart({
  data,
  bestAngle,
  minAngle,
  maxAngle,
}: RobustnessChartProps) {
  if (!data || data.length === 0) {
    return <EmptyChart title="No robustness data yet">Waiting for the first solve.</EmptyChart>;
  }

  const displayData = data.filter(item => item.angleError < 100 && item.velError < 100 && item.rssError < 100 && Math.abs(item.rssDerivative) < 100);

  const tooltip = (
    <ChartTooltip
      title={(label) => `Pitch ${label}°`}
      sub={(p) => `needs ${p[0].payload.vReq} m/s`}
    />
  );

  return (
    <div style={{ width: "100%", height: "100%", minHeight: "300px", flex: 1 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={displayData} margin={{ top: 20, right: 20, left: -10, bottom: 0 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          
          <XAxis 
            dataKey="angle" {...axisProps} type="number" 
            domain={[minAngle, maxAngle]} tickCount={10} 
          />

          <YAxis yAxisId="left" {...axisProps} orientation="left" />
          <YAxis yAxisId="right" {...axisProps} orientation="right" />
          
          <Tooltip content={tooltip} cursor={{ stroke: CHART.axis }} />
          <Legend wrapperStyle={legendStyle} iconType="plainline" />

          <ReferenceLine
            x={bestAngle}
            stroke={CHART.accent}
            strokeDasharray="4 4"
            label={{
              position: "top",
              value: "Best",
              fill: CHART.accent,
              fontSize: 12,
            }}
          />

          <ReferenceLine 
            yAxisId="right" 
            y={0} 
            stroke={CHART.neutral}
            strokeDasharray="3 3"
            strokeOpacity={0.4}
            label={{
              value: "zero slope",
              position: "insideRight",
              fill: CHART.neutral,
              fontSize: 10,
              opacity: 0.5 
            }} 
          />

          <Line yAxisId="left" type="linear" dataKey="velError" name="Velocity sensitivity" stroke={CHART.red} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line yAxisId="left" type="linear" dataKey="angleError" name="Pitch sensitivity" stroke={CHART.blue} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line yAxisId="left" type="linear" dataKey="rssError" name="Combined (RSS)" stroke={CHART.orange} strokeWidth={3} dot={false} isAnimationActive={false} />
          
          <Line yAxisId="right" type="linear" dataKey="rssDerivative" name="RSS slope" stroke={CHART.neutral} strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
