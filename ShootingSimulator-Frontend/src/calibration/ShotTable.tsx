import { useRef, useState } from "react";
import { Close } from "../components/Icons";
import {
  SHOT_FIELDS,
  emptyRow,
  otherHeight,
  parseCsv,
  toCsv,
  type MeasuredAt,
  type ShotResult,
  type ShotField,
  type ShotRow,
} from "./calibration";

interface Props {
  rows: ShotRow[];
  setRows: (rows: ShotRow[]) => void;
  onLoadExample: () => void;
  /** Where the landings were measured of rows that don't say so themselves. */
  measuredAt: MeasuredAt | null;
  /** The last calibration's result for each row it used, by row id; empty when the shots have changed since. */
  resultOfRow: Map<string, ShotResult>;
}

const COLUMNS: { field: ShotField; label: string; unit: string; hint: string }[] = [
  { field: "distance", label: "Distance", unit: "m", hint: "Shooter to the mark, along the floor" },
  { field: "radialVelocity", label: "Driving", unit: "m/s", hint: "Robot speed toward the mark (+) or away (−); 0 standing" },
  { field: "hood", label: "Hood", unit: "°", hint: "Hood or pivot angle the robot reported" },
  { field: "wheelSpeed", label: "Wheel", unit: "m/s", hint: "Flywheel surface speed the robot reported" },
  { field: "missCm", label: "Landed", unit: "cm", hint: "Past the mark (+) or short of it (−)" },
];

const fmt = (v: number | null | undefined, digits: number) => (v == null ? "—" : v.toFixed(digits));

export default function ShotTable({ rows, setRows, onLoadExample, measuredAt, resultOfRow }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteNote, setPasteNote] = useState<string | null>(null);

  const update = (id: string, field: ShotField, value: string) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, [field]: value } : r)));

  const switchHeight = (row: ShotRow, at: MeasuredAt) => {
    const landedAt = otherHeight(at);
    setRows(rows.map((r) => (r.id === row.id ? { ...r, landedAt: landedAt === measuredAt ? undefined : landedAt } : r)));
  };

  /** Adds the shots in this text, and returns whether there were any. */
  const importText = (text: string, nothingRead: string) => {
    const { rows: parsed, skipped } = parseCsv(text);
    if (parsed.length === 0) {
      setPasteNote(nothingRead);
      return false;
    }
    const known = new Set(rows.map((r) => r.id));
    const added = parsed.filter((r) => !known.has(r.id) && known.add(r.id));
    const already = parsed.length - added.length;
    setRows([...rows.filter((r) => SHOT_FIELDS.some((f) => f !== "radialVelocity" && r[f] !== "")), ...added]);
    setPasteNote([
      `Added ${added.length} shot${added.length === 1 ? "" : "s"}`,
      already ? `${already} already here` : "",
      skipped ? `skipped ${skipped} line${skipped === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(", ") + ".");
    return true;
  };

  const importPaste = () => {
    if (importText(pasteText, "No rows read. Each line needs five numbers: distance, driving, hood, wheel, landed.")) {
      setPasteText("");
      setPasteOpen(false);
    }
  };

  const importFiles = async (input: HTMLInputElement) => {
    const texts = await Promise.all([...(input.files ?? [])].map((file) => file.text()));
    input.value = ""; // so the same file can be chosen again
    if (texts.length > 0) importText(texts.join("\n"), "No shots found. Choose the shots-….csv file the robot's ShotLogger wrote.");
  };

  const clearAll = () => {
    if (rows.length === 0 || window.confirm(`Delete all ${rows.length} shots? Copy them first if you want to keep them.`)) {
      setRows([]);
      setPasteNote(null);
    }
  };

  const copyCsv = () => {
    void navigator.clipboard?.writeText(toCsv(rows));
    setPasteNote("Copied as CSV.");
  };

  return (
    <section className="view-panel calib-panel calib-shots">
      <header className="panel-header">
        <h3 className="panel-title">Shots</h3>
        <span className="panel-sub">{rows.length} logged</span>
      </header>

      <div className="calib-toolbar">
        <button className="btn-secondary" onClick={() => setRows([...rows, emptyRow()])}>Add shot</button>
        <button className="btn-secondary" onClick={() => fileInput.current?.click()}>Load robot file</button>
        <input
          ref={fileInput} type="file" accept=".csv,text/csv" multiple hidden
          onChange={(e) => void importFiles(e.target)} aria-label="Robot shot files"
        />
        <button className="btn-secondary" onClick={() => setPasteOpen(!pasteOpen)} aria-expanded={pasteOpen}>Paste rows</button>
        <button className="btn-secondary" onClick={copyCsv} disabled={rows.length === 0}>Copy as CSV</button>
        <span className="calib-toolbar-gap" />
        <button className="btn-secondary" onClick={onLoadExample}>Load example</button>
        <button className="btn-secondary danger" onClick={clearAll} disabled={rows.length === 0}>Clear</button>
      </div>

      {pasteOpen && (
        <div className="calib-paste">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            placeholder={"distance, driving, hood, wheel, landed\n3.5, 0, 26, 12.5, -10\n3.5, 1.5, 25, 11.2, 18"}
            aria-label="Rows to paste"
          />
          <button className="btn-secondary" onClick={importPaste} disabled={pasteText.trim() === ""}>Add these rows</button>
        </div>
      )}
      {pasteNote && <p className="hint calib-note">{pasteNote}</p>}

      {rows.length === 0 ? (
        <div className="empty-state calib-empty">
          <strong>No shots yet</strong>
          Load the file the robot logged, add shots one at a time, or load the example to see how it works.
        </div>
      ) : (
        <div className="accuracy-scroll">
          <table className="accuracy-table shot-table">
            <thead>
              <tr>
                <th>#</th>
                {COLUMNS.map((c) => (
                  <th key={c.field} title={c.hint}>
                    {c.label}
                    <span className="th-sub">{c.unit}</span>
                  </th>
                ))}
                <th title="Where this landing was measured. Tap to switch.">At</th>
                <th title="Launch pitch from the hood angle">Pitch<span className="th-sub">°</span></th>
                <th title="Exit speed that lands the shot where it did">Exit<span className="th-sub">m/s</span></th>
                <th title="Exit speed ÷ wheel speed">Efficiency</th>
                <th title="How far from where it really landed the fitted model puts it">Model off<span className="th-sub">cm</span></th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const s = resultOfRow.get(r.id);
                const at = r.landedAt ?? measuredAt;
                const off = s?.residual == null ? null : s.residual * 100;
                const tone = off == null ? "var(--status-bad)" : Math.abs(off) <= 10 ? "var(--status-good)" : Math.abs(off) <= 25 ? "var(--status-warn)" : "var(--status-bad)";
                return (
                  <tr key={r.id} className={s?.leftOut ? "left-out" : undefined}>
                    <td className="na">
                      {i + 1}
                      {r.robotShot && (
                        <span className="th-sub" title={`Shot ${r.robotShot.number} in the robot's log, ${r.robotShot.time}`}>
                          robot {r.robotShot.number}
                        </span>
                      )}
                    </td>
                    {COLUMNS.map((c) => (
                      <td key={c.field}>
                        <input
                          className={`shot-input ${r[c.field] !== "" && !Number.isFinite(Number(r[c.field])) ? "invalid" : ""}`}
                          inputMode="decimal"
                          value={r[c.field]}
                          onChange={(e) => update(r.id, c.field, e.target.value)}
                          aria-label={`Shot ${i + 1} ${c.label} (${c.unit})`}
                        />
                      </td>
                    ))}
                    <td>
                      {at && (
                        <button
                          className={`shot-at ${r.landedAt && r.landedAt !== measuredAt ? "differs" : ""}`}
                          onClick={() => switchHeight(r, at)}
                          aria-label={`Shot ${i + 1} landing measured ${at === "FLOOR" ? "on the floor" : "at the target's height"}, switch`}
                        >
                          {at === "FLOOR" ? "floor" : "target"}
                        </button>
                      )}
                    </td>
                    <td className="num">{fmt(s?.pitch, 1)}</td>
                    <td className="num">{fmt(s?.exitSpeed, 2)}</td>
                    <td className="num">{fmt(s?.eta, 3)}</td>
                    <td className="num">
                      {s ? (
                        <span className="off" style={{ color: tone }} title={off == null ? "The model cannot land this shot there" : undefined}>
                          {off == null ? "can't fit" : `${off > 0 ? "+" : ""}${off.toFixed(0)}`}
                          {s.leftOut && <span className="th-sub">left out</span>}
                        </span>
                      ) : (
                        <span className="na">—</span>
                      )}
                    </td>
                    <td>
                      <button className="icon-btn" onClick={() => setRows(rows.filter((x) => x.id !== r.id))} aria-label={`Remove shot ${i + 1}`} title="Remove">
                        <Close size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
