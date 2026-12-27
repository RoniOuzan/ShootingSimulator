import { useEffect, useState } from "react";
import { GAME_PIECES, gamePieceOf, settingsOf } from "../gamePieces";
import type { AerodynamicParams } from "../types";
import { Plus } from "./Icons";
import "./GamePieces.css";

const SAVED_AS = "ownGamePieces";
const MAX_NAME = 24;

type OwnPieces = Record<string, AerodynamicParams>;

function loadOwnPieces(): OwnPieces {
  try {
    return JSON.parse(localStorage.getItem(SAVED_AS) ?? "{}");
  } catch {
    return {};
  }
}

interface Props {
  aerodynamics: AerodynamicParams;
  onChange: (updates: Partial<AerodynamicParams>) => void;
}

/**
 * The projectile: one of FRC's game pieces, or your own. The chosen own piece is the one being edited: its name is part
 * of the settings, and whatever changes them (the sliders, a calibration, a settings link) is kept under that name.
 */
export default function GamePieces({ aerodynamics, onChange }: Props) {
  const { pieceName } = aerodynamics;
  const [saved, setSaved] = useState(loadOwnPieces);
  const [newName, setNewName] = useState<string | null>(null);
  const own = pieceName === undefined ? saved : { ...saved, [pieceName]: aerodynamics };
  const ownText = JSON.stringify(own);
  const chosen = gamePieceOf(aerodynamics);

  useEffect(() => localStorage.setItem(SAVED_AS, ownText), [ownText]);

  // Every setting, also the ones this piece doesn't have, or the last piece's would stay
  const choose = (piece: Partial<AerodynamicParams>) => {
    setSaved(own);
    onChange({ innerRadius: undefined, liftCoeff: undefined, pieceName: undefined, ...piece });
  };

  const create = () => {
    const name = newName?.trim();
    setNewName(null);
    // A copy of the piece that is chosen now, to change from there
    if (name) choose(own[name] ?? { ...aerodynamics, pieceName: name });
  };

  const remove = () => {
    if (pieceName === undefined || !confirm(`Delete "${pieceName}"? This can't be undone.`)) return;
    const rest = { ...saved };
    delete rest[pieceName];
    setSaved(rest);
    // Its numbers stay, without the name
    onChange({ pieceName: undefined });
  };

  return (
    <>
      <div className="game-pieces" role="radiogroup" aria-label="Game piece">
        {GAME_PIECES.map((piece) => (
          <button
            key={piece.year}
            role="radio"
            aria-checked={piece === chosen}
            className="game-piece"
            // Again on the chosen one would undo a calibration's drag and lift
            onClick={() => piece !== chosen && choose(settingsOf(piece))}
          >
            <span className="game-piece-year">{piece.year}</span> {piece.name}
          </button>
        ))}
        {Object.entries(own).map(([name, piece]) => (
          <button
            key={name}
            role="radio"
            aria-checked={name === pieceName}
            className="game-piece"
            title={name}
            onClick={() => name !== pieceName && choose(piece)}
          >
            <span className="game-piece-name">{name}</span>
          </button>
        ))}
        {newName === null ? (
          <button className="game-piece new" onClick={() => setNewName("")}>
            <Plus size={12} /> Your own
          </button>
        ) : (
          <input
            className="game-piece new"
            value={newName}
            maxLength={MAX_NAME}
            placeholder="Its name"
            aria-label="Name of your projectile"
            enterKeyHint="done"
            autoFocus
            onChange={(e) => setNewName(e.target.value)}
            onBlur={create}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key !== "Escape") return;
              e.stopPropagation(); // It also closes the settings drawer
              setNewName(null);
            }}
          />
        )}
      </div>
      <p className="field-note">
        {pieceName === undefined ? (
          "Sets the size and weight, and a typical drag. For your real drag, use the Calibration tab."
        ) : (
          <>
            Set its shape, size and weight below. Everything you change is kept in "{pieceName}".{" "}
            <button className="text-btn" onClick={remove}>Delete it</button>
          </>
        )}
      </p>
    </>
  );
}
