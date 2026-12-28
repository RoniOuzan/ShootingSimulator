import { useEffect, useMemo, useRef } from "react";
import { physicalValuesOf, type SharedConfig, type SimulationType, type SolvedShot } from "../types";

type SendMessage = (payload: unknown, showTime?: boolean) => void;

/** The charts wait until the sliders have been still for this long. */
const SETTLED_MS = 150;

interface Question {
  /** The type of the request. */
  type: string;
  /** Everything the answer depends on. The solver sends it back with the answer. */
  settings: string;
  /** The settings of the last answer. */
  answered: string | undefined;
  isConnected: boolean;
  sendMessage: SendMessage;
  /** Ask only once the settings have not changed for this long. */
  settleMs?: number;
  /** An answer that takes longer than this is not coming. */
  giveUpMs: number;
  showTime?: boolean;
}

/** Asks one question at a time, always about the newest settings: a moving slider never builds up a queue of old ones. */
function useNewestAnswer({ type, settings, answered, isConnected, sendMessage, settleMs = 0, giveUpMs, showTime = false }: Question) {
  const asked = useRef<{ settings: string; at: number } | null>(null);
  useEffect(() => {
    if (!isConnected) asked.current = null;
    if (!isConnected || answered === settings) return;
    const ask = () => {
      asked.current = { settings, at: performance.now() };
      const request = JSON.parse(settings);
      sendMessage(
        { type, data: { ...request, physicalValues: physicalValuesOf(request), settings } },
        showTime,
      );
    };
    const waiting = asked.current !== null && asked.current.settings !== answered;
    const wait = waiting ? asked.current!.at + giveUpMs - performance.now() : settleMs;
    if (wait <= 0) {
      ask();
      return;
    }
    const timer = setTimeout(ask, wait);
    return () => clearTimeout(timer);
  }, [type, settings, answered, isConnected, sendMessage, settleMs, giveUpMs, showTime]);
}

interface ShotQuestion {
  sharedConfig: SharedConfig;
  simulationType: SimulationType;
  initialX: number;
  /** The last best shot that came back for this aim mode. */
  shot: SolvedShot | undefined;
  isConnected: boolean;
  sendMessage: SendMessage;
}

/** Keeps the best shot up to date while the sliders move. The last one stays until the next one is ready. */
export function useBestShot({ sharedConfig, simulationType, initialX, shot, isConnected, sendMessage }: ShotQuestion) {
  const settings = useMemo(
    () => JSON.stringify({ ...sharedConfig, simulationType, initialX }),
    [sharedConfig, simulationType, initialX],
  );
  useNewestAnswer({ type: "quickShot", settings, answered: shot?.settings, isConnected, sendMessage, giveUpMs: 4000 });
  return { settings, best: shot?.best ?? null, isCurrent: shot?.settings === settings };
}

/** Asks for everything the charts of a tab show, once the sliders are still. False while they are for other settings. */
export function useCharts(question: Pick<Question, "type" | "settings" | "answered" | "isConnected" | "sendMessage">) {
  useNewestAnswer({ ...question, settleMs: SETTLED_MS, giveUpMs: 20000, showTime: true });
  return question.answered === question.settings;
}
