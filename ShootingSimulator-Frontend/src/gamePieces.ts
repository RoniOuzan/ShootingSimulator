import { innerRadiusOf, type AerodynamicParams } from "./types";

interface GamePiece {
  year: number;
  name: string;
  /** Sizes and weights are the game manual's, unless noted. Metres and kilograms. */
  params: Pick<AerodynamicParams, "shape" | "mass" | "radius" | "innerRadius" | "dragCoeff">;
}

const INCH = 0.0254;
const OUNCE = 0.02835;

/**
 * The game pieces robots shot, newest first. No manual gives a drag, so those are typical values, all on the area of the
 * full circle: a ball about 0.5; a flat flying disc about 0.1 (wind tunnel tests find 0.09); and a flat flying note
 * about 0.2, an estimate from the 2 in thick edge it shows to the air. Left out because no weight was found for them:
 * 2016's boulder and 2025's algae.
 */
export const GAME_PIECES: GamePiece[] = [
  // The manual allows 0.203 to 0.227 kg
  { year: 2026, name: "Fuel", params: { shape: "BALL", mass: 0.215, radius: 0.075, dragCoeff: 0.5 } },
  { year: 2024, name: "Note", params: { shape: "RING", mass: 8.3 * OUNCE, radius: 7 * INCH, innerRadius: 5 * INCH, dragCoeff: 0.2 } },
  { year: 2022, name: "Cargo", params: { shape: "BALL", mass: 9.5 * OUNCE, radius: 4.75 * INCH, dragCoeff: 0.5 } },
  // The weight is AndyMark's, for its copy of the ball
  { year: 2020, name: "Power Cell", params: { shape: "BALL", mass: 5 * OUNCE, radius: 3.5 * INCH, dragCoeff: 0.5 } },
  // From Wikipedia
  { year: 2017, name: "Fuel", params: { shape: "BALL", mass: 0.074, radius: 2.5 * INCH, dragCoeff: 0.5 } },
  { year: 2013, name: "Frisbee", params: { shape: "FRISBEE", mass: 0.18, radius: 5.5 * INCH, dragCoeff: 0.1 } },
  // The manual gives its circumference
  { year: 2012, name: "Basketball", params: { shape: "BALL", mass: 11.2 * OUNCE, radius: (25 * INCH) / (2 * Math.PI), dragCoeff: 0.5 } },
];

const round = (value: number) => Math.round(value * 1000) / 1000;

/** What choosing the piece sets. Spin is not in it: that is the shooter's. */
export const settingsOf = ({ params }: GamePiece): Partial<AerodynamicParams> => ({
  shape: params.shape,
  mass: round(params.mass),
  radius: round(params.radius),
  innerRadius: params.innerRadius && round(params.innerRadius),
  dragCoeff: params.dragCoeff,
});

/**
 * The piece these settings are, or undefined. By size and weight only, a few percent apart as real ones are, so it
 * stays chosen after a calibration changed its drag and lift.
 */
export const gamePieceOf = (aero: AerodynamicParams): GamePiece | undefined =>
  GAME_PIECES.find(({ params }) =>
    aero.pieceName === undefined &&
    params.shape === aero.shape &&
    Math.abs(aero.mass / params.mass - 1) < 0.06 &&
    Math.abs(aero.radius - params.radius) < 0.002 &&
    (params.innerRadius === undefined || Math.abs(innerRadiusOf(aero) - params.innerRadius) < 0.002),
  );
