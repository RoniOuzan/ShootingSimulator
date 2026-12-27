import { useState, type ComponentType } from "react";
import { MoreIcon } from "./TabIcons";
import "./PhoneTabs.css";

export interface Tab<Id extends string> {
  id: Id;
  label: string;
  /** Under the icon, where a phone has room for one word. */
  short: string;
  /** One line about it, in the "More" sheet. */
  about: string;
  icon: ComponentType;
}

interface Props<Id extends string> {
  tabs: Tab<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
}

const IN_BAR = 4;

/** The tabs of a phone, at the bottom where a thumb reaches them. What does not fit is in a sheet behind "More". */
export default function PhoneTabs<Id extends string>({ tabs, active, onSelect }: Props<Id>) {
  const [isOpen, setIsOpen] = useState(false);
  const inBar = tabs.slice(0, IN_BAR);
  const inSheet = tabs.slice(IN_BAR);

  const select = (id: Id) => {
    setIsOpen(false);
    onSelect(id);
  };

  return (
    <nav className="phone-tabs" aria-label="Views" onKeyDown={(e) => e.key === "Escape" && setIsOpen(false)}>
      {isOpen && (
        <>
          <div className="phone-sheet-backdrop" onClick={() => setIsOpen(false)} />
          <div className="phone-sheet">
            {inSheet.map(({ id, label, about, icon: Icon }) => (
              <button key={id} className="phone-sheet-row" aria-current={active === id ? "page" : undefined} onClick={() => select(id)}>
                <span className="phone-sheet-icon"><Icon /></span>
                <span>
                  <span className="phone-sheet-label">{label}</span>
                  <span className="phone-sheet-about">{about}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="phone-bar">
        {inBar.map(({ id, label, short, icon: Icon }) => (
          <button key={id} className="phone-tab" aria-current={active === id ? "page" : undefined} aria-label={label} onClick={() => select(id)}>
            <span className="phone-tab-icon"><Icon /></span>
            {short}
          </button>
        ))}
        <button
          className="phone-tab"
          aria-expanded={isOpen}
          aria-current={inSheet.some((tab) => tab.id === active) ? "page" : undefined}
          onClick={() => setIsOpen(!isOpen)}
        >
          <span className="phone-tab-icon"><MoreIcon /></span>
          More
        </button>
      </div>
    </nav>
  );
}
