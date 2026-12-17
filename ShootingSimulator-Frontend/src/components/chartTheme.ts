// Shared look for the Recharts charts. Recharts writes colours as SVG attributes,
// which can't read CSS variables, so the token values are repeated here.
export const CHART = {
  grid: "rgba(255, 252, 235, 0.07)",
  axis: "#6f6e67",
  tick: { fill: "#a3a29a", fontSize: 11 },
  accent: "#f5d409",
  neutral: "#c9c7bd",
  red: "#ef6a5e",
  green: "#5fcf8a",
  blue: "#6ea8fe",
  orange: "#f0a04b",
  cyan: "#5cc8d6",
};

export const axisProps = {
  stroke: CHART.axis,
  tick: CHART.tick,
  tickLine: false,
};

export const legendStyle = { fontSize: "12px", color: "#a3a29a", paddingTop: 6 };

