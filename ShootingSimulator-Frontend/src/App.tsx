import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PanelLeft, Trajectory } from "./components/Icons";
import "./App.css";
import DistanceSweepView from "./sweep/DistanceSweepView";
import TrajectoryVisualizer from "./visualizer/TrajectoryVisualizer";
import SurfaceSweepView from "./surface/SurfaceSweepView";
import SharedConfigSidebar from "./components/SharedConfigSidebar";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { usePersistedState } from "./hooks/usePersistedState";
import { DEFAULT_PITCH_PER_SPEED, innerRadiusOf, type OptimalResults, type SharedConfig, type SimulationResults } from "./types";
import OptimalShotView from "./optimal/OptimalShotView";
import ShotTestView from "./shots/ShotTestView";
import type { ShotTestResults } from "./shots/shotTest";
import CalibrationView from "./calibration/CalibrationView";
import type { ExportMechanism } from "./surface/mechanismExport";
import type { CalibrationReply } from "./calibration/calibration";

const DEFAULT_CONFIG: SharedConfig = {
  origin: {
    initialY: 0.5,
    radialVelocity: 0,
  },
  target: {
    center: { x: 0, y: 2.0 },
    minHitAngle: -90,
    maxHitAngle: -10,
    axis: "HORIZONTAL",
    radius: 0.3,
  },
  aerodynamics: {
    mass: 0.22,
    radius: 0.075,
    dragCoeff: 0.5,
    spinRPSPerMS: 1,
    shape: "BALL",
  },
  hardware: {
    minAngle: 50,
    maxAngle: 90,
    minVel: 6,
    maxVel: 12,
    angleRobustness: 0.01,
    velocityRobustness: 0.002,
    angleError: 0.35,
    velocityError: 0.1,
    pitchPerSpeed: DEFAULT_PITCH_PER_SPEED,
  },
  cost: {
    preset: "BALANCED",
    robustnessWeight: 1.0,
    initialVelocityWeight: 0.05,
    impactVelocityWeight: 0.1,
    timeOfFlightWeight: 0.5,
    entryAngleWeight: 0.2,
    targetImpactAngle: -50,
  },
  obstacles: [],
  resolutionMode: "BALANCED",
};

/** Below this the panels no longer fit side by side: App.css stacks them, and the configuration becomes a drawer. */
const NARROW = "(max-width: 1100px)";

const WS_URL = "ws://localhost:8080";

type TabId = "simulator" | "optimal" | "shots" | "sweep" | "surface" | "calibration";

const TABS: { id: TabId; label: string }[] = [
  { id: "simulator", label: "Live simulator" },
  { id: "optimal", label: "Optimal shot" },
  { id: "shots", label: "Shot test" },
  { id: "sweep", label: "Distance sweep" },
  { id: "surface", label: "Surface map" },
  { id: "calibration", label: "Calibration" },
];

export default function App() {
  const [activeTab, setActiveTab] = usePersistedState<TabId>(
    "activeTab",
    "simulator",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState(
    "sidebarCollapsed",
    false,
  );
  const isNarrow = useMediaQuery(NARROW);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Shared configuration with persistence
  const [savedConfig, setSharedConfig] = usePersistedState<SharedConfig>(
    "sharedConfig",
    DEFAULT_CONFIG,
  );
  // Every tab sends the inner radius the sidebar shows, also when it was never set.
  const sharedConfig = useMemo<SharedConfig>(() => ({
    ...savedConfig,
    aerodynamics: { ...savedConfig.aerodynamics, innerRadius: innerRadiusOf(savedConfig.aerodynamics) },
  }), [savedConfig]);

  // Connection state
  const [isConnected, setIsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  const [sweepResults, setSweepResults] = useState<any[]>([]);
  const [surfaceResults, setSurfaceResults] = useState<any>({});
  const [calibrationReply, setCalibrationReply] = useState<CalibrationReply | null>(null);
  const [shotTestResults, setShotTestResults] = useState<ShotTestResults | null>(null);
  // The calibration the robot export converts hood angle and wheel speed with (null: not calibrated).
  const [exportMechanism, setExportMechanism] = usePersistedState<ExportMechanism | null>("export_mechanism", null);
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

  // WebSocket management
  useEffect(() => {
    let isMounted = true; // Prevents state updates if component unmounts

    const connect = () => {
      // Don't open a new connection if one is already open
      if (wsRef.current?.readyState === WebSocket.OPEN) return;

      console.log("Attempting to connect to WebSocket...");
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        if (isMounted && wsRef.current?.readyState === WebSocket.OPEN) {
          console.log("WebSocket Connected!");
          setIsConnected(true);
          // Clear any pending reconnects just in case
          if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
        }
      };

      ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);

          // Handle progress updates
          if (message.type === "progress") {
            setCalcProgress(message.data.progress || 0);
            setEta(message.data.eta);
            // Another tab's reply may have cleared this while the sweep still runs
            setIsCalculating(true);
            return;
          }

          const duration = Math.round(performance.now() - startTimeRef.current);
          setIsCalculating(false);
          setCalcProgress(0);
          setCalcTime(duration);

          if (message.type === "results") {
            setSimulatorResults({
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
              trajectories: message.data.trajectories || [],
              bestTrajectory: message.data.bestTrajectory || null,
              errorRoom: message.data.errorRoom || null,
              pitchScores: message.data.pitchScores || [],
            });
          } else if (message.type === "shotTestResults") {
            setShotTestResults({ ...message.data, receivedAt: performance.now() });
          } else if (message.type === "calibrationResults") {
            setCalibrationReply(message.data || null);
          }
        } catch (e) {
          console.error("Failed to parse backend response", e);
          setIsCalculating(false);
        }
      };

      ws.onclose = () => {
        if (isMounted) {
          setIsConnected(false);
          setIsCalculating(false); // Stop any loading spinners if backend dies
          console.log("WebSocket Disconnected. Reconnecting in 3 seconds...");
          
          // Try to reconnect after 3 seconds
          reconnectTimeoutRef.current = setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        if (isMounted) setIsCalculating(false);
        // We don't reconnect here because 'onclose' will immediately fire after 'onerror'
      };
    };

    // Kick off the initial connection
    connect();

    // Cleanup function when the component unmounts
    return () => {
      isMounted = false;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  const sendMessage = useCallback((payload: any, showTime = false) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));

      if (showTime) {
        setIsCalculating(true);
        setCalcProgress(0);
        startTimeRef.current = performance.now();
      }
    }
  }, []);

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

  // Sliding underline under the active tab
  const navRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ x: 0, width: 0 });
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const el = nav.querySelector<HTMLElement>('[aria-selected="true"]');
      if (el) setIndicator({ x: el.offsetLeft + 8, width: el.offsetWidth - 16 });
    };
    measure();
    nav.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [activeTab]);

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
        <header className="app-header">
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
              <span className="connection-text">{isConnected ? "Solver connected" : "Connecting…"}</span>
            </span>
          </div>
        </header>
        <div className={`activity-bar ${isCalculating ? "on" : ""}`} />
      </div>

      {!isConnected && (
        <div className="offline-banner" role="alert">
          <strong>No solver at {WS_URL.replace("ws://", "")}.</strong>
          Start it with <code>{import.meta.env.DEV ? "npm run dev" : "Start-App.bat"}</code>; this
          page reconnects on its own every 3 s.
        </div>
      )}

      <div className="app-body">
        {/* Shared Configuration Sidebar */}
        <SharedConfigSidebar
          config={sharedConfig}
          updateConfig={updateConfig}
          isCollapsed={isNarrow ? !drawerOpen : sidebarCollapsed}
          onToggleCollapse={() => (isNarrow ? setDrawerOpen(!drawerOpen) : setSidebarCollapsed(!sidebarCollapsed))}
        />
        {isNarrow && drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}

        {/* Main Content */}
        <main className="main-content">
          <div className="content-wrapper">
            <div className="view-enter" key={activeTab}>

            {activeTab === "simulator" && (
              <TrajectoryVisualizer
                isConnected={isConnected}
                results={simulatorResults}
                isCalculating={isCalculating}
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
                isCalculating={isCalculating}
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
                onUseInExport={setExportMechanism}
              />
            )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
