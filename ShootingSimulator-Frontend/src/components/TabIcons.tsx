import type { ReactNode } from "react";

// One family for the phone's tabs and header: 24 px, the same line weight, and about the same visual size. The closed shapes take
// --icon-fill, which the bar sets on the selected tab.
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const FILL = "var(--icon-fill, none)";

export const QuickIcon = () => (
  <Icon>
    <path d="M13.2 3 5.4 13.4h5.4L9.8 21l8.2-10.8h-5.6z" fill={FILL} />
  </Icon>
);

/** One shot on its way. */
export const LiveIcon = () => (
  <Icon>
    <path d="M3 20C4.4 11 7.6 6.2 12.2 6" />
    <circle cx="18" cy="8.2" r="3" fill={FILL} />
  </Icon>
);

export const OptimalIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" fill={FILL} />
    <circle cx="12" cy="12" r="4.4" />
    <circle cx="12" cy="12" r="0.9" fill="currentColor" />
  </Icon>
);

/** The same shot again and again, never quite the same. */
export const TestIcon = () => (
  <Icon>
    <path d="M3 20C4.4 11 8.6 5.6 14.6 4.6M3 20c2.6-6.4 6.6-9.4 12-9.4M3 20c3.6-3.2 7.2-4.2 11.6-3.4" />
    <circle cx="18.6" cy="4.6" r="1.1" fill="currentColor" />
    <circle cx="19.2" cy="11" r="1.1" fill="currentColor" />
    <circle cx="18.6" cy="17.6" r="1.1" fill="currentColor" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon>
    <circle cx="5.5" cy="12" r="1.4" fill="currentColor" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    <circle cx="18.5" cy="12" r="1.4" fill="currentColor" />
  </Icon>
);

export const SweepIcon = () => (
  <Icon>
    <path d="M4 4v14a2 2 0 002 2h14" />
    <path d="M8 15.2c2.2-5.6 5.6-8.2 11.2-8.7" />
  </Icon>
);

export const SurfaceIcon = () => (
  <Icon>
    <path d="M12 3.8l8.5 4.6-8.5 4.6-8.5-4.6z" fill={FILL} />
    <path d="M3.5 12.4l8.5 4.6 8.5-4.6M3.5 16.4L12 21l8.5-4.6" />
  </Icon>
);

/** A gear. */
export const SettingsIcon = () => (
  <Icon>
    <path d="M10.2 5.3L10.5 3L13.5 3L13.8 5.3L15.5 6L17.3 4.6L19.4 6.7L18 8.6L18.7 10.2L21 10.5L21 13.5L18.7 13.8L18 15.4L19.4 17.3L17.3 19.4L15.5 18L13.8 18.7L13.5 21L10.5 21L10.2 18.7L8.6 18L6.7 19.4L4.6 17.3L6 15.4L5.3 13.8L3 13.5L3 10.5L5.3 10.2L6 8.6L4.6 6.7L6.7 4.6L8.5 6z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

/** Two shooters at the same place: one reaches further. */
export const CompareIcon = () => (
  <Icon>
    <path d="M3 20C3.8 10.6 5.8 7.2 8 7.2s3.6 4.2 4.2 12.8" />
    <path d="M3 20C5 7.4 8.8 3.6 12.8 3.6S20 9 21 20" />
  </Icon>
);

export const CalibrationIcon = () => (
  <Icon>
    <path d="M4 7.5h8M18 7.5h2M4 16.5h2M12 16.5h8" />
    <circle cx="15" cy="7.5" r="2.8" fill={FILL} />
    <circle cx="9" cy="16.5" r="2.8" fill={FILL} />
  </Icon>
);
