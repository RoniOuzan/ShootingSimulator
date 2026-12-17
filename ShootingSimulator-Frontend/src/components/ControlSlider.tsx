import { useState, useEffect, useRef, useId } from 'react';
import './ControlSlider.css';

interface ControlSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (val: number) => void;
  disabled?: boolean;
  precision?: number;
  /** One short line under the slider. */
  hint?: string;
}

const format = (v: number, precision: number) => v.toFixed(precision).replace(/\.?0+$/, '');

export default function ControlSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  disabled = false,
  precision = 2,
  hint,
}: ControlSliderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState(value.toString());
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (!isEditing) {
      setInputValue(format(value, precision));
    }
  }, [value, isEditing, precision]);

  const commit = () => {
    setIsEditing(false);
    const parsed = parseFloat(inputValue);
    if (!isNaN(parsed)) {
      onChange(Math.max(min, Math.min(max, parsed)));
    } else {
      setInputValue(format(value, precision));
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      inputRef.current?.blur();
    } else if (e.key === 'Escape') {
      setInputValue(format(value, precision));
      setIsEditing(false);
    }
  };

  const startEditing = () => {
    if (disabled) return;
    setIsEditing(true);
    setTimeout(() => inputRef.current?.select(), 0);
  };

  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  // Sliders that span zero fill from the centre, so the sign is visible at a glance
  const fromZero = min < 0 && max > 0;
  const zeroPct = fromZero ? ((0 - min) / span) * 100 : 0;
  const fillStart = fromZero ? Math.min(zeroPct, pct) : 0;
  const fillEnd = fromZero ? Math.max(zeroPct, pct) : pct;

  return (
    <div className={`slider-wrapper ${disabled ? 'disabled' : ''}`}>
      <div className="slider-header">
        <label className="slider-label" htmlFor={id}>{label}</label>
        {isEditing ? (
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            className="slider-input"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onBlur={commit}
            onKeyDown={handleInputKeyDown}
            aria-label={`${label} value`}
            autoFocus
          />
        ) : (
          <button
            type="button"
            className="slider-value"
            onClick={startEditing}
            disabled={disabled}
            title="Click to type a value"
          >
            {format(value, precision)}
            <span className="slider-unit">{unit.trim()}</span>
          </button>
        )}
      </div>
      <input
        id={id}
        type="range"
        className="slider-range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        disabled={disabled}
        style={{
          '--fill-start': `${fillStart}%`,
          '--fill-end': `${fillEnd}%`,
        } as React.CSSProperties}
      />
      {hint && <div className="slider-hint">{hint}</div>}
    </div>
  );
}
