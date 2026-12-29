import { useState } from "react";
import ControlSlider from "../components/ControlSlider";
import { ChevronDown, Plus } from "../components/Icons";
import { FlywheelFields } from "../components/RateOfFire";
import type { HardwareLimits } from "../types";
import { LINES, MOST_SHOOTERS, isSameShooter, lineOf, summaryOf, withRecovery, type Shooter, type ShooterParts } from "./shooters";

const MAX_NAME = 24;

/** The line it has in the chart. */
export function LineSwatch({ line }: { line: number }) {
  const { color, dash } = lineOf(line);
  return (
    <svg className="line-swatch" width={26} height={10} viewBox="0 0 26 10" aria-hidden="true">
      <path d="M1 5h24" stroke={color} strokeWidth={3} strokeDasharray={dash} />
    </svg>
  );
}

interface Props {
  shooters: Shooter[];
  onChange: (shooters: Shooter[]) => void;
  /** The one in the settings. */
  current: ShooterParts;
  onUse: (shooter: Shooter) => void;
  ballMass: number;
}

/** The saved shooters. A tap opens one to change it. */
export default function ShooterList({ shooters, onChange, current, onUse, ballMass }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const same = shooters.find((shooter) => isSameShooter(shooter, current));

  const add = (parts: ShooterParts, name: string) => {
    const line = LINES.findIndex((_, i) => i > 0 && !shooters.some((shooter) => shooter.line === i));
    const id = String(Date.now());
    onChange([...shooters, { ...parts, id, name, line }]);
    setOpenId(id);
  };
  const newName = () => {
    let number = shooters.length + 1;
    while (shooters.some((shooter) => shooter.name === `Shooter ${number}`)) number++;
    return `Shooter ${number}`;
  };
  const isFull = shooters.length >= MOST_SHOOTERS;

  return (
    <div className="tab-config-card">
      <h3>Shooters</h3>
      <div className="shooter-row">
        <LineSwatch line={0} />
        <span className="shooter-text">
          <span className="shooter-name">In Settings now</span>
          <span className="shooter-about">{same ? `the same as ${same.name}` : summaryOf(current)}</span>
        </span>
      </div>

      {shooters.map((shooter) => (
        <div key={shooter.id} className="shooter">
          <button
            className="shooter-row"
            aria-expanded={openId === shooter.id}
            onClick={() => setOpenId(openId === shooter.id ? null : shooter.id)}
          >
            <LineSwatch line={shooter.line} />
            <span className="shooter-text">
              <span className="shooter-name">{shooter.name}</span>
              <span className="shooter-about">{summaryOf(shooter)}</span>
            </span>
            <ChevronDown className="shooter-chevron" />
          </button>
          {openId === shooter.id && (
            <ShooterFields
              shooter={shooter}
              ballMass={ballMass}
              isUsed={shooter === same}
              isFull={isFull}
              onChange={(changes) => onChange(shooters.map((other) => (other === shooter ? { ...shooter, ...changes } : other)))}
              onUse={() => onUse(shooter)}
              onCopy={() => add(shooter, newName())}
              onDelete={() => {
                if (!confirm(`Delete "${shooter.name}"? This can't be undone.`)) return;
                onChange(shooters.filter((other) => other !== shooter));
              }}
            />
          )}
        </div>
      ))}

      <button className="btn-secondary full shooter-add" disabled={isFull} onClick={() => add(current, newName())}>
        <Plus size={14} /> Save a copy of the one in Settings
      </button>
      <p className="hint">
        {isFull ? `No more than ${MOST_SHOOTERS}: more lines can't be told apart.` : "Then change the copy here. Settings stay as they are."}
      </p>
    </div>
  );
}

interface FieldsProps {
  shooter: Shooter;
  ballMass: number;
  isUsed: boolean;
  isFull: boolean;
  onChange: (changes: Partial<Shooter>) => void;
  onUse: () => void;
  onCopy: () => void;
  onDelete: () => void;
}

function ShooterFields({ shooter, ballMass, isUsed, isFull, onChange, onUse, onCopy, onDelete }: FieldsProps) {
  const { hardware, flywheel } = shooter;
  const setHardware = (changes: Partial<HardwareLimits>) => onChange({ hardware: { ...hardware, ...changes } });

  return (
    <div className="shooter-fields">
      <label className="shooter-name-field">
        Name
        <input
          value={shooter.name}
          maxLength={MAX_NAME}
          enterKeyHint="done"
          onChange={(e) => onChange({ name: e.target.value })}
          onBlur={() => shooter.name.trim() || onChange({ name: "Shooter" })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </label>
      <ControlSlider label="Release height" value={shooter.releaseHeight} min={0} max={5} step={0.05} unit="m" onChange={(releaseHeight) => onChange({ releaseHeight })} />
      <div className="control-pair">
        <ControlSlider label="Min pitch" value={hardware.minAngle} min={0} max={hardware.maxAngle} step={1} unit="°" onChange={(minAngle) => setHardware({ minAngle })} />
        <ControlSlider label="Max pitch" value={hardware.maxAngle} min={hardware.minAngle} max={90} step={1} unit="°" onChange={(maxAngle) => setHardware({ maxAngle })} />
      </div>
      <p className="hint shooter-hint">For a fixed hood, make both the same.</p>
      <ControlSlider label="Max exit speed" value={hardware.maxVel} min={hardware.minVel} max={30} step={0.5} unit="m/s" onChange={(maxVel) => setHardware({ maxVel })} />
      <div className="field-group-label">Expected error</div>
      <div className="control-pair">
        <ControlSlider label="Pitch" value={hardware.angleError} min={0.01} max={1.5} step={0.01} unit="°" onChange={(angleError) => setHardware({ angleError })} />
        <ControlSlider label="Speed" value={hardware.velocityError} min={0.01} max={0.5} step={0.01} unit="m/s" onChange={(velocityError) => setHardware({ velocityError })} />
      </div>

      <details className="shooter-wheel">
        <summary>Flywheel</summary>
        <FlywheelFields
          rapidFire={{ ballsPerSecond: 1, flywheel }}
          onChange={(changed) => onChange({ flywheel: withRecovery(flywheel, changed.flywheel) })}
          ballMass={ballMass}
          isCalibrated={shooter.mechanism !== null}
          recoveryHint="An estimate: it changes by itself with the motors, the gears and the weight below."
        />
      </details>

      <div className="shooter-actions">
        <button className="btn-secondary" disabled={isUsed} onClick={onUse}>{isUsed ? "In Settings" : "Use in Settings"}</button>
        <button className="btn-secondary" disabled={isFull} onClick={onCopy}>Copy</button>
        <button className="btn-secondary danger" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}
