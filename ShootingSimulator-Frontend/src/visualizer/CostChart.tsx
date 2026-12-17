import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import { ChartTooltip, EmptyChart } from "../components/ChartParts";

// Add minAngle, maxAngle, and maxLimit to the interface
interface CostChartProps {
  data: any[];
  minAngle: number;
  maxAngle: number;
  maxLimit?: number;
}

// Destructure the new props
export default function CostChart({
  data,
  minAngle,
  maxAngle,
  maxLimit,
}: CostChartProps) {
  if (!data || data.length === 0) {
    return <EmptyChart title="No cost data yet">Waiting for the first solve.</EmptyChart>;
  }

  // Filter out any data points where 'y' is greater than the given maxLimit
  const displayData = maxLimit !== undefined 
    ? data.filter(item => item.y <= maxLimit && item.y < 100) 
    : data.filter(item => item.y < 100);

  const tooltip = (
    <ChartTooltip
      title={(label) => `Pitch ${label}°`}
      sub={(p) => `needs ${p[0].payload.vReq} m/s`}
    />
  );

  return (
    <div style={{ width: "100%", height: "100%", minHeight: "300px", flex: 1 }}>
      <ResponsiveContainer width="100%" height="100%">
        {/* Pass displayData instead of the raw data */}
        <LineChart data={displayData} margin={{ top: 20, right: 20, left: -10, bottom: 0 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          
          <XAxis 
            dataKey="x" {...axisProps} type="number" 
            domain={[minAngle, maxAngle]} tickCount={10} 
          />

          <YAxis yAxisId="left" {...axisProps} orientation="left" allowDataOverflow={false} />
          
          <Tooltip content={tooltip} cursor={{ stroke: CHART.axis }} />
          <Legend wrapperStyle={legendStyle} iconType="plainline" />

          <Line yAxisId="left" type="linear" dataKey="y" name="Cost" stroke={CHART.blue} strokeWidth={2} dot={{ r: 2, strokeWidth: 0, fill: CHART.blue }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}