import ControlSlider from "./ControlSlider";

interface Props {
  /** The shooter's x: the target is at 0 and the shooter in front of it, at a negative x. */
  initialX: number;
  setInitialX: (x: number) => void;
  disabled?: boolean;
  hint?: string;
}

/** The shooter's position, shown as how far it is from the target. */
export default function DistanceSlider({ initialX, setInitialX, disabled, hint }: Props) {
  return (
    <ControlSlider
      label="To the target"
      value={Math.abs(initialX)}
      min={0} max={20} step={0.05}
      unit="m"
      disabled={disabled}
      hint={hint}
      onChange={(distance) => setInitialX(-distance)}
    />
  );
}
