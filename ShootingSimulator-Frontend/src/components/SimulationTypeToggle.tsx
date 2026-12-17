import type { SimulationType } from "../types";

const OPTIONS: { value: SimulationType; label: string; title: string }[] = [
  { value: "CENTER", label: "Centre", title: "Aim every shot at the target centre" },
  { value: "OPTIMAL", label: "Optimal", title: "Pick the shot with the widest margin between the near and far edges" },
];

export default function SimulationTypeToggle({
  value,
  onChange,
}: {
  value: SimulationType;
  onChange: (v: SimulationType) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Aim mode">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          className="segment"
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
