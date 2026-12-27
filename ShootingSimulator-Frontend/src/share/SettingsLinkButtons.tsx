import { useState } from "react";
import { Link } from "../components/Icons";
import { SOLVES_HERE } from "../solver/solver";
import { applySettings, makeSettingsLink, readSettingsLink } from "./settingsLink";

/** Moves the settings to another device: each one saves its own. */
export default function SettingsLinkButtons() {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const link = await makeSettingsLink();
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      prompt("Copy this link:", link);
    }
  };

  // Needed on an iPhone: the app on the home screen does not share what Safari saved when the link was opened there
  const paste = async () => {
    const link = await navigator.clipboard.readText().catch(() => prompt("Paste the settings link here:"));
    if (!link) return;
    const settings = await readSettingsLink(link);
    if (!settings) alert("What you copied is not a settings link.");
    else if (applySettings(settings)) location.reload();
  };

  return (
    <div className="settings-link">
      <button className="btn-secondary" onClick={copy}>
        <Link size={14} /> {copied ? "Link copied" : SOLVES_HERE ? "Copy settings link" : "Copy link for phone"}
      </button>
      <button className="btn-secondary" onClick={paste}>Paste a link</button>
      <p className="field-note">
        {SOLVES_HERE
          ? "The link opens the app with this shooter, target and calibration."
          : "Send it to your phone: it opens the app there with this shooter, target and calibration."}
      </p>
    </div>
  );
}
