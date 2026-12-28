import { useSyncExternalStore } from "react";

/** Below this the panels no longer fit side by side: App.css stacks them, and the settings become a drawer. */
export const NARROW = "(max-width: 1100px)";
/** Below this it looks like a phone app: phone.css, the tabs at the bottom, the settings as a sheet. */
export const PHONE = "(max-width: 700px)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}
