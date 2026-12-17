import { useId, type ReactNode } from "react";
import { usePersistedState } from "../hooks/usePersistedState";
import { ChevronDown } from "./Icons";

interface SectionProps {
  /** Used to remember whether the section is open between sessions. */
  id: string;
  title: string;
  /** Short summary shown next to the title, visible even when collapsed. */
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

export default function Section({
  id,
  title,
  summary,
  defaultOpen = true,
  children,
}: SectionProps) {
  const [open, setOpen] = usePersistedState(`section_${id}`, defaultOpen);
  const bodyId = useId();

  return (
    <section className={`config-section ${open ? "open" : ""}`}>
      <button
        type="button"
        className="section-header"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        <span className="section-title">{title}</span>
        {summary != null && <span className="section-summary">{summary}</span>}
        <ChevronDown className="section-chevron" />
      </button>
      <div className="section-body" id={bodyId} inert={!open}>
        <div className="section-inner">{children}</div>
      </div>
    </section>
  );
}
