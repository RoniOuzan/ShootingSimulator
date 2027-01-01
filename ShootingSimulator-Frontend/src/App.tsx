import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PanelLeft, Trajectory } from "./components/Icons";
import { CalibrationIcon, CompareIcon, LiveIcon, OptimalIcon, QuickIcon, SettingsIcon, SurfaceIcon, SweepIcon, TestIcon } from "./components/TabIcons";
import PhoneTabs, { type Tab } from "./components/PhoneTabs";
import "./App.css";
import QuickShotView from "./quick/QuickShotView";
import SharedConfigSidebar from "./components/SharedConfigSidebar";
import { NARROW, PHONE, useMediaQuery } from "./hooks/useMediaQuery";
import { usePersistedState } from "./hooks/usePersistedState";
import { DEFAULT_RAPID_FIRE, averageEfficiency, completeRapidFire } from "./rapidFire";
import { innerRadiusOf, type OptimalResults, type SharedConfig, type SimulationResults, type SimulationType, type SolvedShot } from "./types";
import type { ShotTestResults } from "./shots/shotTest";
import type { ExportMechanism } from "./surface/mechanismExport";
import type { CalibrationReply } from "./calibration/calibration";
import type { CompareResults } from "./compare/shooters";
import { SOLVES_HERE } from "./solver/solver";
import { WS_URL } from "./solver/socketSolver";
import { DEFAULT_CONFIG } from "./defaultConfig";
import { useSolver } from "./solver/useSolver";
// Last, so it wins over the styles it changes for a phone
import "./phone.css";

// Loaded when first opened: the charts are most of the page's size, and a phone should not wait for them
const TrajectoryVisualizer = lazy(() => import("./visualizer/TrajectoryVisualizer"));
const OptimalShotView = lazy(() => import("./optimal/OptimalShotView"));
const ShotTestView = lazy(() => import("./shots/ShotTestView"));
const DistanceSweepView = lazy(() => import("./sweep/DistanceSweepView"));
const SurfaceSweepView = lazy(() => import("./surface/SurfaceSweepView"));
const CalibrationView = lazy(() => import("./calibration/CalibrationView"));
const CompareView = lazy(() => import("./compare/CompareView"));

type TabId = "quick" | "simulator" | "optimal" | "shots" | "sweep" | "surface" | "calibration" | "compare";

const TABS: Tab<TabId>[] = [
  { id: "quick", label: "Quick shot", short: "Quick", about: "How to shoot from one distance", icon: QuickIcon },
  { id: "simulator", label: "Live simulator", short: "Live", about: "The path, and every shot it chose from", icon: LiveIcon },
  { id: "optimal", label: "Optimal shot", short: "Optimal", about: "The shot with the most room for error", icon: OptimalIcon },
  { id: "shots", label: "Shot test", short: "Test", about: "Fire it again and again, a little off", icon: TestIcon },
  { id: "sweep", label: "Distance sweep", short: "Sweep", about: "The best shot at every distance", icon: SweepIcon },
  { id: "surface", label: "Surface map", short: "Surface", about: "Every distance and speed, as robot code", icon: SurfaceIcon },
  { id: "calibration", label: "Calibration", short: "Calibrate", about: "Match the app to your real shots", icon: CalibrationIcon },
  { id: "compare", label: "Compare", short: "Compare", about: "Which shooter is best, and what would help", icon: CompareIcon },
];

export default function App() {
  const [activeTab, setActiveTab] = usePersistedState<TabId>(
    "activeTab",
    SOLVES_HERE ? "quick" : "simulator",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState(
    "sidebarCollapsed",
    false,
  );
  const isNarrow = useMediaQuery(NARROW);
  const isPhone = useMediaQuery(PHONE);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Shared configuration with persistence
  const [savedConfig, setSharedConfig] = usePersistedState<SharedConfig>(
    "sharedConfig",
    DEFAULT_CONFIG,
  );
  // The calibration the robot export converts hood angle and wheel speed with (null: not calibrated).
  const [exportMechanism, setExportMechanism] = usePersistedState<ExportMechanism | null>("export_mechanism", null);
  // Where the Shot test kept it before Optimal used it too. A config saved back then has none.
  const [oldRapidFire] = usePersistedState("shots_rapidFire", DEFAULT_RAPID_FIRE);
  // Every tab sends what the sidebar shows, also when it was never set.
  const sharedConfig = useMemo<SharedConfig>(() => {
    const rapidFire = completeRapidFire(savedConfig.rapidFire ?? oldRapidFire);
    return {
      ...savedConfig,
      aerodynamics: { ...savedConfig.aerodynamics, innerRadius: innerRadiusOf(savedConfig.aerodynamics) },
      rapidFire: exportMechanism ? { ...rapidFire, flywheel: { ...rapidFire.flywheel, efficiency: averageEfficiency(exportMechanism) } } : rapidFire,
    };
  }, [savedConfig, oldRapidFire, exportMechanism]);

  // Data stores
  const [simulatorResults, setSimulatorResults] = useState<SimulationResults>({
    trajectories: [],
    closeTrajectories: [],
    farTrajectories: [],
    bestTrajectory: null,
    bestInfo: null,
    robustnessData: [],
    costData: [],
  });
  // The newest best shot of each aim mode, for every tab that follows the sliders
  const [shots, setShots] = useState<Partial<Record<SimulationType, SolvedShot>>>({});
  const [sweepResults, setSweepResults] = useState<any[]>([]);
  const [surfaceResults, setSurfaceResults] = useState<any>({});
  const [calibrationReply, setCalibrationReply] = useState<CalibrationReply | null>(null);
  const [shotTestResults, setShotTestResults] = useState<ShotTestResults | null>(null);
  const [compareResults, setCompareResults] = useState<CompareResults | null>(null);
  const [adviceResults, setAdviceResults] = useState<CompareResults | null>(null);
  const [optimalResults, setOptimalResults] = useState<OptimalResults>({
    trajectories: [],
    bestTrajectory: null,
    errorRoom: null,
    pitchScores: [],
  });

  // Calculation state
  const [isCalculating, setIsCalculating] = useState(false);
  const [calcProgress, setCalcProgress] = useState(0);
  const [eta, setEta] = useState(0);
  const [calcTime, setCalcTime] = useState<number | null>(null);
  const startTimeRef = useRef<number>(0);

  const handleMessage = useCallback((message: any) => {
    if (message.type === "progress") {
      setCalcProgress(message.data.progress || 0);
      setEta(message.data.eta);
      // Another tab's reply may have cleared this while the sweep still runs
      setIsCalculating(true);
      return;
    }

    // Many a second while a slider moves: the solve time in the header would only flicker
    if (message.type === "quickShotResults") {
      const { simulationType } = JSON.parse(message.data.settings);
      setShots((shots) => ({ ...shots, [simulationType]: message.data }));
      return;
    }

    const duration = Math.round(performance.now() - startTimeRef.current);
    setIsCalculating(false);
    setCalcProgress(0);
    setCalcTime(duration);

    if (message.type === "results") {
      setSimulatorResults({
        settings: message.data.settings,
        trajectories: message.data.trajectories || [],
        closeTrajectories: message.data.closeTrajectories || [],
        farTrajectories: message.data.farTrajectories || [],
        bestTrajectory: message.data.bestTrajectory || null,
        bestInfo: message.data.bestInfo || null,
        robustnessData: message.data.robustnessData || [],
        costData: message.data.costData || [],
      });
    } else if (message.type === "sweepResults") {
      setSweepResults(message.data || []);
    } else if (message.type === "surfaceResults") {
      setSurfaceResults(message.data || {});
    } else if (message.type === "optimalResults") {
      setOptimalResults({
        settings: message.data.settings,
        trajectories: message.data.trajectories || [],
        bestTrajectory: message.data.bestTrajectory || null,
        errorRoom: message.data.errorRoom || null,
        pitchScores: message.data.pitchScores || [],
      });
    } else if (message.type === "shotTestResults") {
      setShotTestResults({ ...message.data, receivedAt: performance.now() });
    } else if (message.type === "calibrationResults") {
      setCalibrationReply(message.data || null);
    } else if (message.type === "compareResults") {
      const isAdvice = "adviceFor" in JSON.parse(message.data.settings);
      (isAdvice ? setAdviceResults : setCompareResults)(message.data);
    }
  }, []);

  const handleLost = useCallback(() => setIsCalculating(false), []);
  const { isConnected, isLost, send } = useSolver(handleMessage, handleLost);

  const sendMessage = useCallback((payload: any, showTime = false) => {
    if (send(payload) && showTime) {
      setIsCalculating(true);
      setCalcProgress(0);
      startTimeRef.current = performance.now();
    }
  }, [send]);

  // Update shared config helper
  const updateConfig = useCallback(
    <K extends keyof SharedConfig>(
      section: K,
      updates: Partial<SharedConfig[K]> | SharedConfig[K],
    ) => {
      setSharedConfig((prev) => {
        const prevValue = prev[section];

        // Check if the value is an array (obstacles) or a primitive (resolutionMode string)
        if (
          typeof prevValue !== "object" ||
          prevValue === null ||
          Array.isArray(prevValue)
        ) {
          return {
            ...prev,
            [section]: updates,
          };
        }

        // Otherwise, it's a nested config object (origin, target, etc.), so merge it
        return {
          ...prev,
          [section]: { ...prevValue, ...(updates as any) },
        };
      });
    },
    [setSharedConfig],
  );

  // Another efficiency changes what a ball's momentum alone would take from the wheel, but not what the robot measured
  const applyCalibration = useCallback((mechanism: ExportMechanism) => {
    const { flywheel } = sharedConfig.rapidFire;
    if (flywheel.loss !== 1) {
      updateConfig("rapidFire", { flywheel: { ...flywheel, loss: (flywheel.loss * flywheel.efficiency) / averageEfficiency(mechanism) } });
    }
    setExportMechanism(mechanism);
  }, [sharedConfig, updateConfig, setExportMechanism]);

  // Sliding underline under the active tab
  const navRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ x: 0, width: 0 });
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const el = nav.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!el) return;
      setIndicator({ x: el.offsetLeft + 8, width: el.offsetWidth - 16 });
      // Also when the solve time beside it appears and leaves less room
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [activeTab, isPhone]);

  // Number keys switch tabs when focus is not in a text field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") setDrawerOpen(false);
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const tab = TABS[Number(e.key) - 1];
      if (tab) setActiveTab(tab.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setActiveTab]);

  return (
    <div className="app-container">
      <div className="header-wrap">
        {isPhone && (
          <header className="app-header phone-header">
            <h1 className="phone-title">{TABS.find((tab) => tab.id === activeTab)?.label}</h1>
            <span className="connection" role="status">
              {!isConnected && !isLost && (
                <>
                  <span className="status-dot disconnected" />
                  {SOLVES_HERE ? "Loading…" : "Connecting…"}
                </>
              )}
            </span>
            <button className="phone-settings" onClick={() => setDrawerOpen(true)} aria-label="Settings" aria-expanded={drawerOpen}>
              <SettingsIcon />
            </button>
          </header>
        )}
        {!isPhone && <header className="app-header">
          <button className="btn-secondary drawer-btn" onClick={() => setDrawerOpen(!drawerOpen)} aria-expanded={drawerOpen}>
            <PanelLeft size={14} /> Settings
          </button>
          <div className="brand">
            <span className="brand-mark">
              <Trajectory />
            </span>
            <h1 className="app-title">Shooting Simulator</h1>
          </div>

          <nav className="nav" role="tablist" aria-label="Views" ref={navRef}>
            {TABS.map((tab, i) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                className="nav-tab"
                onClick={() => setActiveTab(tab.id)}
                title={`${tab.label} (${i + 1})`}
              >
                {tab.label}
                <span className="kbd">{i + 1}</span>
              </button>
            ))}
            <span
              className="nav-indicator"
              style={{
                width: indicator.width,
                transform: `translateX(${indicator.x}px)`,
              }}
            />
          </nav>

          <div className="header-status">
            {calcTime !== null && isConnected && (
              <span
                className={`solve-time ${isCalculating ? "busy" : ""}`}
                title="Time for the last solver round trip"
              >
                {isCalculating ? "solving…" : calcTime < 1000 ? `${calcTime} ms` : `${(calcTime / 1000).toFixed(1)} s`}
              </span>
            )}
            <span className="connection" role="status">
              <span
                className={`status-dot ${isConnected ? "connected" : "disconnected"}`}
              />
              <span className="connection-text">{SOLVES_HERE ? (isConnected ? "Solver ready" : "Loading…") : isConnected ? "Solver connected" : "Connecting…"}</span>
            </span>
          </div>
        </header>}
        <div className={`activity-bar ${isCalculating ? "on" : ""}`} />
      </div>

      {!isConnected && !SOLVES_HERE && (
        <div className="offline-banner" role="alert">
          <strong>No solver at {WS_URL.replace("ws://", "")}.</strong>
          Start it with <code>{import.meta.env.DEV ? "npm run dev" : "Start-App.bat"}</code>; this
          page reconnects on its own every 3 s.
        </div>
      )}

      {isLost && SOLVES_HERE && (
        <div className="offline-banner" role="alert">
          <strong>The solver did not load.</strong> Check the internet connection and open the page again.
        </div>
      )}

      <div className="app-body">
        {/* Shared Configuration Sidebar */}
        <SharedConfigSidebar
          config={sharedConfig}
          updateConfig={updateConfig}
          isCollapsed={isNarrow ? !drawerOpen : sidebarCollapsed}
          onToggleCollapse={() => (isNarrow ? setDrawerOpen(!drawerOpen) : setSidebarCollapsed(!sidebarCollapsed))}
          isCalibrated={exportMechanism !== null}
        />
        {isNarrow && drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}

        {/* Main Content */}
        <main className="main-content">
          <div className="content-wrapper">
            <Suspense fallback={<div className="empty-state view-loading">Loading…</div>}>
            <div className="view-enter" key={activeTab}>

            {activeTab === "quick" && (
              <QuickShotView
                isConnected={isConnected}
                shots={shots}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
                mechanism={exportMechanism}
                onOpenSettings={isNarrow ? () => setDrawerOpen(true) : undefined}
              />
            )}
            {activeTab === "simulator" && (
              <TrajectoryVisualizer
                isConnected={isConnected}
                results={simulatorResults}
                shot={shots.CENTER}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
              />
            )}
            {activeTab === "sweep" && (
              <DistanceSweepView
                isConnected={isConnected}
                sweepData={sweepResults}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                isCalculating={isCalculating}
                calcProgress={calcProgress}
                eta={eta}
              />
            )}
            {activeTab === "surface" && (
              <SurfaceSweepView
                isConnected={isConnected}
                surfaceData={surfaceResults}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                isCalculating={isCalculating}
                calcProgress={calcProgress}
                eta={eta}
                exportMechanism={exportMechanism}
              />
            )}
            {activeTab === "optimal" && (
              <OptimalShotView
                isConnected={isConnected}
                results={optimalResults}
                shot={shots.OPTIMAL}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
              />
            )}
            {activeTab === "shots" && (
              <ShotTestView
                isConnected={isConnected}
                isCalculating={isCalculating}
                results={shotTestResults}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
              />
            )}
            {activeTab === "calibration" && (
              <CalibrationView
                isConnected={isConnected}
                isCalculating={isCalculating}
                reply={calibrationReply}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
                exportMechanism={exportMechanism}
                onUseInExport={applyCalibration}
                onOpenTab={setActiveTab}
                onOpenSettings={isNarrow ? () => setDrawerOpen(true) : undefined}
              />
            )}
            {activeTab === "compare" && (
              <CompareView
                isConnected={isConnected}
                isCalculating={isCalculating}
                calcProgress={calcProgress}
                eta={eta}
                results={compareResults}
                adviceResults={adviceResults}
                sendMessage={sendMessage}
                sharedConfig={sharedConfig}
                updateConfig={updateConfig}
                mechanism={exportMechanism}
                onUseMechanism={setExportMechanism}
              />
            )}
            </div>
            </Suspense>
          </div>
        </main>
      </div>
      {isPhone && (
        <PhoneTabs
          tabs={TABS}
          active={activeTab}
          onSelect={(id) => {
            setDrawerOpen(false);
            setActiveTab(id);
          }}
        />
      )}
    </div>
  );
}
