import type { ReactNode } from "react";

interface TooltipProps {
  active?: boolean;
  payload?: any[];
  label?: any;
  title: (label: any, payload: any[]) => ReactNode;
  sub?: (payload: any[]) => ReactNode;
}

export function ChartTooltip({ active, payload, label, title, sub }: TooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-title">
        {title(label, payload)}
        {sub && <span>{sub(payload)}</span>}
      </p>
      {payload.map((entry: any, i: number) => (
        <div className="chart-tooltip-row" key={i}>
          <span style={{ color: entry.color }}>{entry.name}</span>
          <b>
            {entry.value != null
              ? typeof entry.value === "number"
                ? +entry.value.toFixed(4)
                : entry.value
              : "—"}
          </b>
        </div>
      ))}
    </div>
  );
}

export function EmptyChart({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children}
    </div>
  );
}
