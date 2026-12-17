import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART, axisProps, legendStyle } from "../components/chartTheme";
import { ChartTooltip } from "../components/ChartParts";

interface DistanceSweepChartsProps {
  data: any; // Accept 'any' temporarily so we can safely parse the wrapper object
}

const tooltip = <ChartTooltip title={(label) => `${label} m`} />;

export default function DistanceSweepCharts({ data }: DistanceSweepChartsProps) {
  // SAFETY CHECK: Extract the array whether it is double-wrapped or not
  const chartData = Array.isArray(data) ? data : (data?.data || []);

  if (!chartData || chartData.length === 0) {
    return (
      <div className="empty-state boxed">
        <strong>No sweep yet</strong>
        Set the distance range on the right, then press Run sweep.
      </div>
    );
  }

  return (
    <div className="sweep-grid">
      <Chart title="Best pitch" data={chartData} value="optimalAngle" name="Pitch" color={CHART.accent} unit="°" derivative="angleDerivative" derivativeName="Slope (°/m)" />
      <Chart title="Best exit velocity" data={chartData} value="optimalVelocity" name="Velocity" color={CHART.blue} unit="m/s" derivative="velocityDerivative" derivativeName="Slope (m/s per m)" />

      <Chart title="Velocity tolerance, +" data={chartData} value="tolVelPos" name="+ velocity" color={CHART.green} unit="m/s" />
      <Chart title="Velocity tolerance, −" data={chartData} value="tolVelNeg" name="− velocity" color={CHART.red} unit="m/s" />

      <Chart title="Pitch tolerance, +" data={chartData} value="tolAnglePos" name="+ pitch" color={CHART.green} unit="°" />
      <Chart title="Pitch tolerance, −" data={chartData} value="tolAngleNeg" name="− pitch" color={CHART.red} unit="°" />
    </div>
  );
}

const Chart = ({ title, data, value, name, color, unit, derivative, derivativeName }: { title: string; data: any[]; value: string; name: string; color: string; unit: string; derivative?: string; derivativeName?: string }) => {
  return (
    <section className="view-panel sweep-chart">
      <header className="panel-header">
        <h3 className="panel-title">{title}</h3>
        <span className="panel-sub">{unit} vs distance (m)</span>
      </header>
      <div style={{ flexGrow: 1, minHeight: 0 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} syncId="distanceSweep">
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis dataKey="distanceX" {...axisProps} type="number" domain={['dataMin', 'dataMax']} />
            <YAxis yAxisId="left" {...axisProps} domain={['auto', 'auto']} unit={unit} width={56} />
            {derivative && <YAxis yAxisId="right" orientation="right" {...axisProps} domain={['auto', 'auto']} width={48} />}
            <Tooltip content={tooltip} cursor={{ stroke: CHART.axis }} />
            <Legend wrapperStyle={legendStyle} iconType="plainline" />
            <Line type="linear" yAxisId="left" dataKey={value} name={name} stroke={color} strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false} />
            {derivative && <Line
              type="monotone"
              yAxisId="right"
              dataKey={derivative}
              name={derivativeName}
              stroke={CHART.neutral}
              strokeWidth={1.5}
              strokeDasharray="5 5"
              dot={false}
              isAnimationActive={false}
            />}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
