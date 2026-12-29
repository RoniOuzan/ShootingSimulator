import { useCallback, useEffect, useRef } from "react";
import { NARROW } from "./useMediaQuery";

/** In one column a result is far below its button: brings it on screen. */
function scrollToInColumn(element: Element | null) {
  if (!window.matchMedia(NARROW).matches) return;
  const isCalm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element?.scrollIntoView({ behavior: isCalm ? "auto" : "smooth", block: "start" });
}

/** For a run that shows its progress where the result will be: `scroll` goes there right away. */
export function useScrollToProgress() {
  const resultRef = useRef<HTMLDivElement>(null);
  // In the next frame the progress is drawn, so there is something to scroll to
  const scroll = useCallback(() => requestAnimationFrame(() => scrollToInColumn(resultRef.current)), []);
  return [resultRef, scroll] as const;
}

/** For a run that is over in a moment: scrolls when the result that was asked for with `expect` arrives. */
export function useScrollToResult(result: unknown) {
  const resultRef = useRef<HTMLDivElement>(null);
  const isExpected = useRef(false);
  const expect = useCallback(() => {
    isExpected.current = true;
  }, []);

  useEffect(() => {
    if (!isExpected.current) return;
    isExpected.current = false;
    scrollToInColumn(resultRef.current);
  }, [result]);
  return [resultRef, expect] as const;
}
