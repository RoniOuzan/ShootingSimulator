import { useEffect, useState } from "react";
import type {
  CostPreset,
  SharedConfig,
  ObstacleConfig,
  ResolutionMode,
  ProjectileShape,
} from "../types";
import { innerRadiusOf, liftCoeffOf, liftFromSpin } from "../types";
import ControlSlider from "./ControlSlider";
import "./SharedConfigSidebar.css";
import ObstacleManagingModel from "./ObstacleManagingModel";
import Section from "./Section";
import { gamePieceOf } from "../gamePieces";
import GamePieces from "./GamePieces";
import SettingsLinkButtons from "../share/SettingsLinkButtons";
import { Close, Edit, PanelLeft, Reset } from "./Icons";
import { PHONE, useMediaQuery } from "../hooks/useMediaQuery";

interface Props {
  config: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(
    section: K,
    updates: Partial<SharedConfig[K]> | any, // Expanded slightly to easily accept full arrays for obstacles
  ) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

const PRESETS: Record<
  Exclude<CostPreset, "CUSTOM">,
  Omit<SharedConfig["cost"], "preset">
> = {
  ROBUST: {
    robustnessWeight: 1.0,
    initialVelocityWeight: 0.0,
    impactVelocityWeight: 0.0,
    timeOfFlightWeight: 0.0,
    entryAngleWeight: 0.0,
    targetImpactAngle: 0,
  },
  SLOW_SHOT: {
    robustnessWeight: 0.5,
    initialVelocityWeight: 1.0,
    impactVelocityWeight: 0.3,
    timeOfFlightWeight: 0.0,
    entryAngleWeight: 0.0,
    targetImpactAngle: 0,
  },
  FAST_ARRIVAL: {
    robustnessWeight: 0.5,
    initialVelocityWeight: 0.0,
    impactVelocityWeight: 0.0,
    timeOfFlightWeight: 1.0,
    entryAngleWeight: 0.0,
    targetImpactAngle: 0,
  },
  SWISH: {
    robustnessWeight: 0.5,
    initialVelocityWeight: 0.0,
    impactVelocityWeight: 0.0,
    timeOfFlightWeight: 0.0,
    entryAngleWeight: 1.5,
    targetImpactAngle: -90,
  },
  BALANCED: {
    robustnessWeight: 1.0,
    initialVelocityWeight: 0.7,
    impactVelocityWeight: 0.1,
    timeOfFlightWeight: 0.1,
    entryAngleWeight: 0.2,
    targetImpactAngle: -45,
  },
};

const SHAPE_OPTIONS: { value: ProjectileShape; label: string }[] = [
  { value: "BALL", label: "Ball" },
  { value: "RING", label: "Ring" },
  { value: "DISK", label: "Flat disk" },
  { value: "FRISBEE", label: "Frisbee" },
  { value: "FOOTBALL", label: "Football" },
];

const RESOLUTIONS: { value: ResolutionMode; label: string; description: string }[] = [
  { value: "FAST", label: "Fast", description: "Loose search tolerances. Good for dragging things around." },
  { value: "BALANCED", label: "Balanced", description: "Recommended. Accurate enough for tuning at interactive speed." },
  { value: "ACCURATE", label: "Accurate", description: "Tight search tolerances for final numbers. Noticeably slower on sweeps." },
  { value: "ORBIT", label: "Orbit", description: "Extreme precision. Very slow; avoid for surface maps." },
];

const COST_PRESETS: { value: CostPreset; label: string }[] = [
  { value: "BALANCED", label: "Balanced" },
  { value: "ROBUST", label: "Robust" },
  { value: "SWISH", label: "Swish" },
  { value: "FAST_ARRIVAL", label: "Fast arrival" },
  { value: "SLOW_SHOT", label: "Slow shot" },
  { value: "CUSTOM", label: "Custom" },
];

const fmt = (v: number, digits = 2) => v.toFixed(digits).replace(/\.?0+$/, "");

export default function SharedConfigSidebar({
  config,
  updateConfig,
  isCollapsed,
  onToggleCollapse,
}: Props) {
  const {
    origin,
    target,
    aerodynamics,
    hardware,
    cost,
    obstacles = [],
    resolutionMode = "BALANCED",
  } = config;

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const isPhone = useMediaQuery(PHONE);

  const handlePresetChange = (preset: CostPreset) => {
    if (preset === "CUSTOM") {
      updateConfig("cost", { preset: "CUSTOM" });
    } else {
      updateConfig("cost", { preset, ...PRESETS[preset] });
    }
  };

  // --- Obstacle Management ---
  const handleUpdateObstacle = (
    index: number,
    updates: Partial<ObstacleConfig>,
  ) => {
    const newObstacles = [...obstacles];
    newObstacles[index] = {
      ...newObstacles[index],
      ...updates,
    } as ObstacleConfig;
    updateConfig("obstacles", newObstacles);
  };

  const handleRemoveObstacle = (index: number) => {
    const newObstacles = obstacles.filter((_, i) => i !== index);
    updateConfig("obstacles", newObstacles);
  };

  const isCustom = cost.preset === "CUSTOM";
  const resolution = RESOLUTIONS.find((r) => r.value === resolutionMode) ?? RESOLUTIONS[1];
  const shapeLabel = SHAPE_OPTIONS.find((s) => s.value === aerodynamics.shape)?.label ?? aerodynamics.shape;
  const gamePiece = gamePieceOf(aerodynamics);
  const presetLabel = COST_PRESETS.find((p) => p.value === cost.preset)?.label ?? cost.preset;

  return (
    <>
      {isEditorOpen && (
        <ObstacleManagingModel
          config={config}
          updateConfig={updateConfig}
          onClose={() => setIsEditorOpen(false)}
        />
      )}
      <aside
        className={`shared-sidebar ${isCollapsed ? "collapsed" : ""}`}
        aria-label="Settings"
      >
        <div className="sidebar-header">
          <h2 className="sidebar-title">Settings</h2>
          {isPhone ? (
            <button className="settings-done" onClick={onToggleCollapse}>Done</button>
          ) : (
            <button
              className="icon-btn collapse-toggle"
              onClick={onToggleCollapse}
              title={isCollapsed ? "Show settings" : "Hide settings"}
              aria-label={isCollapsed ? "Show settings" : "Hide settings"}
              aria-expanded={!isCollapsed}
            >
              <PanelLeft />
            </button>
          )}
        </div>

        <div className="sidebar-content" inert={isCollapsed}>
          <Section id="resolution" title="Solver resolution" summary={resolution.label}>
            <div className="segmented" role="radiogroup" aria-label="Solver resolution">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.value}
                  role="radio"
                  aria-checked={resolutionMode === r.value}
                  className="segment"
                  onClick={() => updateConfig("resolutionMode", r.value)}
                  title={r.description}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <p className="field-note" key={resolution.value}>
              {resolution.description}
            </p>
          </Section>

          <Section
            id="origin"
            title="Shooter"
            summary={`${fmt(origin.initialY)} m · ${fmt(origin.radialVelocity, 1)} m/s`}
          >
            <ControlSlider
              label="Release height"
              value={origin.initialY}
              min={0}
              max={5}
              step={0.1}
              unit="m"
              onChange={(v) => updateConfig("origin", { initialY: v })}
            />
            <ControlSlider
              label="Radial velocity"
              value={origin.radialVelocity}
              min={-4}
              max={4}
              step={0.1}
              unit="m/s"
              hint="Positive = driving toward the target"
              onChange={(v) => updateConfig("origin", { radialVelocity: v })}
            />
          </Section>

          <Section
            id="target"
            title="Target"
            summary={`${fmt(target.center.y, 3)} m · r ${fmt(target.radius, 3)}`}
          >
            <ControlSlider
              label="Height"
              value={target.center.y}
              min={0}
              max={5}
              step={0.001}
              precision={3}
              unit="m"
              onChange={(v) => updateConfig("target", { center: { ...target.center, y: v } })}
            />
            <ControlSlider
              label="Radius"
              value={target.radius}
              min={0.005}
              max={5}
              step={0.005}
              precision={3}
              unit="m"
              onChange={(v) => updateConfig("target", { radius: v })}
            />
            <div className="card-row long-names">
              <ControlSlider
                label="Min entry angle"
                value={target.minHitAngle}
                min={-90}
                max={target.maxHitAngle}
                step={1}
                unit="°"
                onChange={(v) => updateConfig("target", { minHitAngle: v })}
              />
              <ControlSlider
                label="Max entry angle"
                value={target.maxHitAngle}
                min={target.minHitAngle}
                max={90}
                step={1}
                unit="°"
                onChange={(v) => updateConfig("target", { maxHitAngle: v })}
              />
            </div>
            <div className="field-inline">
              <span className="field-label">Target axis</span>
              <div className="segmented compact" role="radiogroup" aria-label="Target axis">
                {(["HORIZONTAL", "VERTICAL"] as const).map((axis) => (
                  <button
                    key={axis}
                    role="radio"
                    aria-checked={target.axis === axis}
                    className="segment"
                    onClick={() => updateConfig("target", { axis })}
                  >
                    {axis === "HORIZONTAL" ? "Horizontal" : "Vertical"}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          <Section
            id="aero"
            title="Projectile"
            summary={`${aerodynamics.pieceName ?? (gamePiece ? `${gamePiece.year} ${gamePiece.name}` : shapeLabel)} · ${fmt(aerodynamics.mass, 3)} kg`}
          >
            <GamePieces aerodynamics={aerodynamics} onChange={(updates) => updateConfig("aerodynamics", updates)} />

            <div className="field-group-label">Shape</div>
            <div className="segmented wrap" role="radiogroup" aria-label="Projectile shape">
              {SHAPE_OPTIONS.map((s) => (
                <button
                  key={s.value}
                  role="radio"
                  aria-checked={aerodynamics.shape === s.value}
                  className="segment"
                  // Each shape has its own default lift coefficient, so a value set for one does not carry over.
                  onClick={() => updateConfig("aerodynamics", { shape: s.value, liftCoeff: undefined })}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {aerodynamics.shape === "RING" && (
              <ControlSlider
                label="Inner radius"
                value={innerRadiusOf(aerodynamics)}
                min={0.001}
                max={aerodynamics.radius - 0.001}
                step={0.001}
                precision={3}
                unit="m"
                onChange={(v) => updateConfig("aerodynamics", { innerRadius: v })}
              />
            )}

            <div className="card-row">
              <ControlSlider
                label="Mass"
                value={aerodynamics.mass}
                min={0.001}
                max={2}
                step={0.001}
                precision={3}
                unit="kg"
                onChange={(v) => updateConfig("aerodynamics", { mass: v })}
              />
              <ControlSlider
                label="Radius"
                value={aerodynamics.radius}
                min={0.001}
                max={0.3}
                step={0.001}
                precision={3}
                unit="m"
                onChange={(v) => updateConfig("aerodynamics", { radius: v })}
              />
            </div>
            <div className="card-row">
              <ControlSlider
                label="Drag coeff."
                value={aerodynamics.dragCoeff}
                min={0.1}
                max={1.5}
                step={0.01}
                unit=" Cd"
                onChange={(v) => updateConfig("aerodynamics", { dragCoeff: v })}
              />
              {liftFromSpin(aerodynamics.shape) ? (
                <ControlSlider
                  label="Spin"
                  value={aerodynamics.spinRPSPerMS}
                  min={-10}
                  max={10}
                  step={0.1}
                  unit=" rps/ms"
                  onChange={(v) => updateConfig("aerodynamics", { spinRPSPerMS: v })}
                />
              ) : (
                <ControlSlider
                  label="Lift coeff."
                  value={liftCoeffOf(aerodynamics)}
                  min={0}
                  max={0.6}
                  step={0.01}
                  precision={3}
                  unit=" Cl"
                  onChange={(v) => updateConfig("aerodynamics", { liftCoeff: v })}
                />
              )}
            </div>
          </Section>

          <Section
            id="hardware"
            title="Shooter limits"
            summary={`${fmt(hardware.minAngle)}–${fmt(hardware.maxAngle)}° · ${fmt(hardware.minVel)}–${fmt(hardware.maxVel)} m/s`}
          >
            <div className="card-row">
              <ControlSlider
                label="Min pitch"
                value={hardware.minAngle}
                min={0}
                max={hardware.maxAngle}
                step={1}
                unit="°"
                onChange={(v) => updateConfig("hardware", { minAngle: v })}
              />
              <ControlSlider
                label="Max pitch"
                value={hardware.maxAngle}
                min={hardware.minAngle}
                max={90}
                step={1}
                unit="°"
                onChange={(v) => updateConfig("hardware", { maxAngle: v })}
              />
            </div>
            <div className="card-row">
              <ControlSlider
                label="Min velocity"
                value={hardware.minVel}
                min={0}
                max={hardware.maxVel}
                step={0.5}
                unit="m/s"
                onChange={(v) => updateConfig("hardware", { minVel: v })}
              />
              <ControlSlider
                label="Max velocity"
                value={hardware.maxVel}
                min={hardware.minVel}
                max={30}
                step={0.5}
                unit="m/s"
                onChange={(v) => updateConfig("hardware", { maxVel: v })}
              />
            </div>
            <div className="field-group-label">Expected mechanism error</div>
            <div className="card-row">
              <ControlSlider
                label="Pitch"
                value={hardware.angleError}
                min={0.01}
                max={0.5}
                step={0.01}
                unit="°"
                onChange={(v) => updateConfig("hardware", { angleError: v })}
              />
              <ControlSlider
                label="Velocity"
                value={hardware.velocityError}
                min={0.01}
                max={0.5}
                step={0.01}
                unit="m/s"
                onChange={(v) => updateConfig("hardware", { velocityError: v })}
              />
            </div>
            <div className="field-group-label">Optimal plans for</div>
            <div className="segmented" role="radiogroup" aria-label="Optimal plans for">
              {[false, true].map((singleShots) => (
                <button
                  key={String(singleShots)}
                  role="radio"
                  aria-checked={hardware.singleShots === singleShots}
                  className="segment"
                  onClick={() => updateConfig("hardware", { singleShots })}
                >
                  {singleShots ? "Single shots" : "Rapid fire"}
                </button>
              ))}
            </div>
            <p className="slider-hint">
              {hardware.singleShots
                ? "The best chance to score with the error above, when the wheel is back at speed before every ball. Usually a higher arc."
                : "A flatter and slower shot, so the wheel is back at speed sooner."}
            </p>
            <div className="field-group-label">Centre's robustness probe step</div>
            <div className="card-row">
              <ControlSlider
                label="Pitch"
                value={hardware.angleRobustness}
                min={0.01}
                max={0.5}
                step={0.01}
                unit="°"
                onChange={(v) => updateConfig("hardware", { angleRobustness: v })}
              />
              <ControlSlider
                label="Velocity"
                value={hardware.velocityRobustness}
                min={0.001}
                max={0.5}
                step={0.001}
                unit="m/s"
                precision={3}
                onChange={(v) => updateConfig("hardware", { velocityRobustness: v })}
              />
            </div>
          </Section>

          <Section id="cost" title="Shot scoring" summary={presetLabel}>
            <div className="segmented grid-3" role="radiogroup" aria-label="Scoring preset">
              {COST_PRESETS.map((p) => (
                <button
                  key={p.value}
                  role="radio"
                  aria-checked={cost.preset === p.value}
                  className="segment"
                  onClick={() => handlePresetChange(p.value)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <p className="field-note">
              {isCustom
                ? "Weights are yours to edit. Higher means that term matters more."
                : "Preset weights. Choose Custom to edit them."}
            </p>

            <div className={`weights-container ${!isCustom ? "locked" : ""}`}>
              <WeightControl
                label="Robustness"
                value={cost.robustnessWeight}
                step={0.1}
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { robustnessWeight: v })}
              />
              <WeightControl
                label="Launch velocity"
                value={cost.initialVelocityWeight}
                step={0.05}
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { initialVelocityWeight: v })}
              />
              <WeightControl
                label="Impact velocity"
                value={cost.impactVelocityWeight}
                step={0.05}
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { impactVelocityWeight: v })}
              />
              <WeightControl
                label="Flight time"
                value={cost.timeOfFlightWeight}
                step={0.1}
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { timeOfFlightWeight: v })}
              />
              <WeightControl
                label="Entry angle"
                value={cost.entryAngleWeight}
                step={0.1}
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { entryAngleWeight: v })}
              />
              <ControlSlider
                label="Preferred entry angle"
                value={cost.targetImpactAngle}
                min={target.minHitAngle}
                max={target.maxHitAngle}
                step={1}
                unit="°"
                disabled={!isCustom}
                onChange={(v) => updateConfig("cost", { targetImpactAngle: v })}
              />
            </div>
          </Section>

          <Section
            id="obstacles"
            title="Obstacles"
            summary={obstacles.length === 0 ? "None" : `${obstacles.length}`}
          >
            <button className="btn-secondary full" onClick={() => setIsEditorOpen(true)}>
              <Edit /> Open field editor
            </button>

            {obstacles.length === 0 ? (
              <p className="field-note">
                Nothing in the way. Draw circles or polygons in the field editor.
              </p>
            ) : (
              <ul className="obstacles-list">
                {obstacles.map((obs, index) => (
                  <li key={obs.id} className="obstacle-item">
                    <div className="obstacle-header">
                      <span className={`obstacle-type ${obs.type === "CIRCLE" ? "circle" : "poly"}`} title={obs.type === "CIRCLE" ? "Circle" : "Polygon"} />
                      <input
                        type="text"
                        value={obs.name}
                        onChange={(e) => handleUpdateObstacle(index, { name: e.target.value })}
                        className="obstacle-name-input"
                        placeholder="Unnamed"
                        aria-label="Obstacle name"
                      />
                      {obs.type === "POLYGON" && (
                        <span className="obstacle-info-text">{obs.vertices.length} pts</span>
                      )}
                      <button
                        className="icon-btn danger"
                        onClick={() => handleRemoveObstacle(index)}
                        title="Remove obstacle"
                        aria-label={`Remove ${obs.name || "obstacle"}`}
                      >
                        <Close size={14} />
                      </button>
                    </div>

                    {obs.type === "CIRCLE" && (
                      <ControlSlider
                        label="Radius"
                        value={obs.radius}
                        min={0.1}
                        max={3}
                        step={0.05}
                        unit="m"
                        onChange={(v) => handleUpdateObstacle(index, { radius: v })}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <SettingsLinkButtons />

          <button
            className="reset-config-btn"
            onClick={() => {
              if (confirm("Reset every setting to its default? This can't be undone.")) {
                localStorage.removeItem("sharedConfig");
                window.location.reload();
              }
            }}
          >
            <Reset size={14} /> Reset to defaults
          </button>
        </div>
      </aside>
    </>
  );
}

function WeightControl({
  label,
  value,
  step,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  disabled?: boolean;
  onChange: (val: number) => void;
}) {
  const [localVal, setLocalVal] = useState(value.toFixed(2));

  // Sync local input state if external value changes (like when clicking a preset)
  useEffect(() => {
    if (parseFloat(localVal) !== value) {
      setLocalVal(value.toFixed(2));
    }
  }, [value]);

  const handleDecrement = () => onChange(Math.max(0, +(value - step).toFixed(4)));
  const handleIncrement = () => onChange(+(value + step).toFixed(4));

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLocalVal(e.target.value);
    const parsed = parseFloat(e.target.value);
    if (!isNaN(parsed) && parsed >= 0) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = parseFloat(localVal);
    if (isNaN(parsed) || parsed < 0) {
      setLocalVal(value.toFixed(2));
    } else {
      setLocalVal(parsed.toFixed(2));
      onChange(parsed);
    }
  };

  return (
    <div className="weight-control">
      <span className="weight-label">{label}</span>
      <div className="weight-stepper">
        <button type="button" onClick={handleDecrement} disabled={disabled} aria-label={`Decrease ${label}`}>
          −
        </button>
        <input
          type="number"
          step={step}
          value={localVal}
          onChange={handleChange}
          onBlur={handleBlur}
          className="weight-input"
          disabled={disabled}
          aria-label={`${label} weight`}
        />
        <button type="button" onClick={handleIncrement} disabled={disabled} aria-label={`Increase ${label}`}>
          +
        </button>
      </div>
    </div>
  );
}
