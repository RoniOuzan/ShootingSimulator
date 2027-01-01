import { DEFAULT_CONFIG } from "../defaultConfig";
import { MOTORS, completeRapidFire, type RapidFire } from "../rapidFire";
import { SOLVES_HERE } from "../solver/solver";
import type { ExportMechanism } from "../surface/mechanismExport";
import type { ObstacleConfig, SharedConfig, SimulationType } from "../types";

/** Where the phone version is online. The phone's own copy links to wherever it was opened from. */
const PHONE_PAGE = "https://roniouzan.github.io/ShootingSimulator/";
const PREFIX = "#settings=";

/** What a phone needs to give the same shots as the PC. */
interface SentSettings {
  config: SharedConfig;
  mechanism: ExportMechanism | null;
  aim: SimulationType;
}

/** Where each part is saved (usePersistedState). */
const KEYS = { config: "sharedConfig", mechanism: "export_mechanism", aim: "sweep_simulationType" } as const;

// --- Making a link ---

/** The settings are after the #, which a browser never sends to the website. */
export async function makeSettingsLink(): Promise<string> {
  const saved = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");
  const settings: SentSettings = {
    config: saved(KEYS.config) ?? DEFAULT_CONFIG,
    mechanism: saved(KEYS.mechanism),
    aim: saved(KEYS.aim) ?? "CENTER",
  };
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(settings)), new CompressionStream("deflate-raw"));
  const text = btoa(String.fromCharCode(...packed)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return (SOLVES_HERE ? location.origin + location.pathname : PHONE_PAGE) + PREFIX + text;
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());
}

// --- Reading one ---

/** The settings in a link, or null if it has none or they are broken. Anyone can write a link, so nothing in it is trusted. */
export async function readSettingsLink(link: string): Promise<SentSettings | null> {
  const start = link.indexOf(PREFIX);
  if (start < 0) return null;
  try {
    const text = link.slice(start + PREFIX.length).trim().replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    const sent = JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream("deflate-raw"))));
    return { config: checkConfig(sent.config), mechanism: checkMechanism(sent.mechanism), aim: oneOf(sent.aim, ["CENTER", "OPTIMAL"]) };
  } catch (e) {
    console.warn("Could not read the settings link", e);
    return null;
  }
}

/** Something from a link, not checked yet. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Unchecked = any;

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Not a number: ${value}`);
  return value;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length > 100) throw new Error("Not a short text");
  return value;
}

function oneOf<T extends string>(value: unknown, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new Error(`Unknown option: ${value}`);
  return value as T;
}

/** Every number the default has, and only those. */
function numbers<T extends object>(defaults: T, sent: Unchecked): T {
  return Object.fromEntries(
    Object.entries(defaults).filter(([, value]) => typeof value === "number").map(([key]) => [key, number(sent[key])]),
  ) as T;
}

/** Settings that older saved ones don't have. */
function optional<K extends string>(sent: Unchecked, key: K): Partial<Record<K, number>> {
  return sent[key] == null ? {} : { [key]: number(sent[key]) } as Record<K, number>;
}

const point = (sent: Unchecked) => ({ x: number(sent.x), y: number(sent.y) });

function checkConfig(sent: Unchecked): SharedConfig {
  return {
    origin: numbers(DEFAULT_CONFIG.origin, sent.origin),
    target: {
      ...numbers(DEFAULT_CONFIG.target, sent.target),
      center: point(sent.target.center),
      axis: oneOf(sent.target.axis, ["HORIZONTAL", "VERTICAL"]),
    },
    aerodynamics: {
      ...numbers(DEFAULT_CONFIG.aerodynamics, sent.aerodynamics),
      ...optional(sent.aerodynamics, "innerRadius"),
      ...optional(sent.aerodynamics, "liftCoeff"),
      ...(sent.aerodynamics.pieceName != null && { pieceName: text(sent.aerodynamics.pieceName) }),
      shape: oneOf(sent.aerodynamics.shape, ["BALL", "RING", "DISK", "FRISBEE", "FOOTBALL"]),
    },
    hardware: numbers(DEFAULT_CONFIG.hardware, sent.hardware),
    cost: {
      ...numbers(DEFAULT_CONFIG.cost, sent.cost),
      preset: oneOf(sent.cost.preset, ["ROBUST", "SLOW_SHOT", "FAST_ARRIVAL", "SWISH", "BALANCED", "CUSTOM"]),
    },
    obstacles: (sent.obstacles as Unchecked[]).map((obstacle): ObstacleConfig => {
      const named = { id: text(obstacle.id), name: text(obstacle.name) };
      return oneOf(obstacle.type, ["CIRCLE", "POLYGON"]) === "CIRCLE"
        ? { ...named, type: "CIRCLE", center: point(obstacle.center), radius: number(obstacle.radius) }
        : { ...named, type: "POLYGON", vertices: obstacle.vertices.map(point) };
    }),
    resolutionMode: oneOf(sent.resolutionMode, ["FAST", "BALANCED", "ACCURATE", "ORBIT"]),
    rapidFire: checkRapidFire(sent.rapidFire),
  };
}

/** Older links have none, or not all of it. */
function checkRapidFire(sent: Unchecked): RapidFire {
  const known = DEFAULT_CONFIG.rapidFire;
  const { ballsPerSecond, flywheel } = completeRapidFire(sent ?? undefined);
  const motor = oneOf(flywheel.motor, MOTORS.map((m) => m.value));
  return { ballsPerSecond: number(ballsPerSecond), flywheel: { ...numbers(known.flywheel, flywheel), motor } };
}

function checkMechanism(sent: Unchecked): ExportMechanism | null {
  if (sent == null) return null;
  const date = sent.source && text(sent.source.date);
  // It ends up in a comment of the exported robot code
  if (date && !/^[\w ,.:/-]+$/.test(date)) throw new Error("Not a date");
  return {
    pitchAtZero: number(sent.pitchAtZero),
    pitchPerHoodDegree: number(sent.pitchPerHoodDegree),
    hoodRef: number(sent.hoodRef),
    efficiencyAtRef: number(sent.efficiencyAtRef),
    efficiencyPerHoodDegree: number(sent.efficiencyPerHoodDegree),
    extraSpeed: number(sent.extraSpeed ?? 0), // older calibrations don't have it
    minHood: number(sent.minHood),
    maxHood: number(sent.maxHood),
    source: sent.source && { date, shots: number(sent.source.shots), typicalMissCm: number(sent.source.typicalMissCm) },
  };
}

// --- Using it ---

/** Saves them, asking first if this would replace other ones. The page must be loaded (again) after this. */
export function applySettings(settings: SentSettings): boolean {
  const parts = Object.entries(KEYS).map(([part, key]) => [key, JSON.stringify(settings[part as keyof SentSettings])]);
  if (localStorage.getItem(KEYS.config) !== null) {
    const isNew = parts.some(([key, value]) => (localStorage.getItem(key) ?? "null") !== value);
    if (isNew && !confirm("Use the settings from this link? They replace the shooter, target, limits and calibration saved here.")) return false;
  }
  for (const [key, value] of parts) localStorage.setItem(key, value);
  return true;
}

/** Call before the page is drawn: takes the settings from its own address. */
export async function openSettingsFromAddress(): Promise<void> {
  if (!location.hash.startsWith(PREFIX)) return;
  const settings = await readSettingsLink(location.hash);
  // Or a refresh would bring them back over later changes
  history.replaceState(null, "", location.pathname + location.search);
  if (settings) applySettings(settings);
  else alert("The settings in this link are broken. Copy the whole link again.");
}
