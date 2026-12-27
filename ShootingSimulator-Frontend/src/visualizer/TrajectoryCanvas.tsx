import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import { Minus, Plus, Recenter } from "../components/Icons";
import { useMediaQuery } from "../hooks/useMediaQuery";
import type { SharedConfig, Trajectory, Translation2d } from "../types";

interface TrajectoryGroup {
  trajectories: Trajectory[];
  color: string;
  lineWidth?: number;
}

interface CanvasProps {
  initialX: number;
  setInitialX: (x: number) => void;
  sharedConfig: SharedConfig;
  updateConfig: <K extends keyof SharedConfig>(
    section: K,
    updates: Partial<SharedConfig[K]>,
  ) => void;
  trajectoryGroups: TrajectoryGroup[];
  /** The path the view is framed around. */
  bestTrajectory: Trajectory | null;
  isLockedY: boolean;
  isLockedOriginX: boolean;
  isLockedOriginY: boolean;
}

interface View {
  /** Pixels per metre. */
  zoom: number;
  /** Where the world's origin is, in pixels from the bottom left. */
  pan: Translation2d;
}

/** Room around the shot, in pixels: the labels are to the right of the points, the distances under the floor. */
const PADDING = { left: 48, right: 130, top: 36, bottom: 40 };
const MAX_FIT_ZOOM = 220;
const MAX_DISTANCE = 20;
const MIN_ZOOM = 10;
const MAX_ZOOM = 5000;
/** How far from a marker still grabs it, in pixels: a finger is less exact than a mouse. */
const GRAB_MOUSE = 14;
const GRAB_FINGER = 34;
/** A finger covers about a centimetre, so what it drags moves in steps of 5 cm; a mouse in steps of 1 cm. */
const FINGER_STEPS = 20;
const MOUSE_STEPS = 100;

type Marker = "target" | "shooter";

/** The view after zooming by a factor, with the point of the world under `from` moved to `to` (pixels from the top left). */
function zoomView(view: View, factor: number, from: Translation2d, to: Translation2d, height: number): View {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * factor));
  const scale = zoom / view.zoom;
  return {
    zoom,
    pan: { x: to.x - (from.x - view.pan.x) * scale, y: height - to.y - (height - from.y - view.pan.y) * scale },
  };
}

/** The view that shows the shooter, the target and the best path between them. */
function fitView(size: { width: number; height: number }, initialX: number, config: SharedConfig, best: Trajectory | null): View {
  const { center, radius } = config.target;
  const minX = Math.min(initialX, center.x - radius);
  const maxX = center.x + radius;
  const path = best?.samples.filter((s) => s.position.x <= maxX).map((s) => s.position.y) ?? [];
  const maxY = Math.max(config.origin.initialY, center.y + radius, ...path);

  const width = Math.max(50, size.width - PADDING.left - PADDING.right);
  const height = Math.max(50, size.height - PADDING.top - PADDING.bottom);
  const zoom = Math.min(width / (maxX - minX), height / maxY, MAX_FIT_ZOOM);
  return { zoom, pan: { x: PADDING.left + (width - (maxX - minX) * zoom) / 2 - minX * zoom, y: PADDING.bottom } };
}

/**
 * The side view. With a mouse: the wheel zooms, dragging moves a marker or the view, and a click puts the shooter there.
 * With fingers: two of them zoom and move the view and one drags a marker. One finger anywhere else scrolls the page,
 * or moves the view once it is zoomed in.
 */
export function TrajectoryCanvas({
  initialX,
  setInitialX,
  sharedConfig,
  updateConfig,
  trajectoryGroups,
  bestTrajectory,
  isLockedY,
  isLockedOriginX,
  isLockedOriginY,
}: CanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hasFingers = useMediaQuery("(pointer: coarse)");
  const [size, setSize] = useState({ width: 1200, height: 600 });

  // Null: framed around the shot. Zooming or panning takes over from there.
  const [ownView, setOwnView] = useState<View | null>(null);
  const view = ownView ?? fitView(size, initialX, sharedConfig, bestTrajectory);
  const { zoom, pan } = view;
  // The view must hold still while a marker is dragged; afterwards it goes back to following the shot.
  const followsAfterDrag = useRef(false);

  const moveShooter = (x: number) => setInitialX(Math.max(-MAX_DISTANCE, Math.min(0, Number(x.toFixed(2)))));

  // Interaction State
  const [isDraggingTarget, setIsDraggingTarget] = useState(false);
  const [isDraggingOrigin, setIsDraggingOrigin] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isHoveringTarget, setIsHoveringTarget] = useState(false);
  const [isHoveringOrigin, setIsHoveringOrigin] = useState(false);

  // Every finger (or the mouse) that is down, and where it was last
  const pointers = useRef(new Map<number, Translation2d>());
  const dragOffset = useRef<Translation2d>({ x: 0, y: 0 });
  const clickStartPos = useRef<Translation2d>({ x: 0, y: 0 });
  // A finger moves the shooter along one line, so sliding it closer does not also change its height
  const fingerAxis = useRef<"x" | "y" | null>(null);

  // --- Coordinate Conversions ---
  const toScreen = (mX: number, mY: number, canvasHeight: number) => ({
    x: mX * zoom + pan.x,
    y: canvasHeight - (mY * zoom + pan.y),
  });

  const toWorld = (pX: number, pY: number, canvasHeight: number) => ({
    x: (pX - pan.x) / zoom,
    y: (canvasHeight - pY - pan.y) / zoom,
  });

  const getMouseCoords = (
    e: React.MouseEvent | React.WheelEvent,
    canvas: HTMLCanvasElement,
  ) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  /** The marker at this point of the canvas, if it may be moved: the nearest one within reach. */
  const markerAt = (point: Translation2d, reach: number): Marker | null => {
    const distanceTo = (x: number, y: number) => {
      const dot = toScreen(x, y, size.height);
      return Math.hypot(point.x - dot.x, point.y - dot.y);
    };
    const target = isLockedY ? Infinity : distanceTo(sharedConfig.target.center.x, sharedConfig.target.center.y);
    const shooter = isLockedOriginX && isLockedOriginY ? Infinity : distanceTo(initialX, sharedConfig.origin.initialY);
    if (Math.min(target, shooter) > reach) return null;
    return shooter <= target ? "shooter" : "target";
  };

  // Decided when a finger lands: later the browser is already scrolling the page
  const onTouchStart = useEffectEvent((e: TouchEvent) => {
    const { left, top } = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const [touch] = e.touches;
    if (e.touches.length > 1 || markerAt({ x: touch.clientX - left, y: touch.clientY - top }, GRAB_FINGER)) e.preventDefault();
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const preventScroll = (e: WheelEvent) => e.preventDefault();
    const touchStart = (e: TouchEvent) => onTouchStart(e);
    canvas.addEventListener("wheel", preventScroll, { passive: false });
    canvas.addEventListener("touchstart", touchStart, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", preventScroll);
      canvas.removeEventListener("touchstart", touchStart);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const mouse = getMouseCoords(e, e.currentTarget);
    setOwnView(zoomView(view, Math.exp(-e.deltaY * 0.002), mouse, mouse, size.height));
  };

  const zoomBy = (factor: number) => {
    const middle = { x: size.width / 2, y: size.height / 2 };
    setOwnView(zoomView(view, factor, middle, middle, size.height));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const isFinger = e.pointerType === "touch";
    const point = getMouseCoords(e, e.currentTarget);
    pointers.current.set(e.pointerId, point);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (pointers.current.size > 1) {
      // A second finger: from now on they zoom, also when the first one had a marker
      setIsDraggingTarget(false);
      setIsDraggingOrigin(false);
      setIsPanning(true);
      setOwnView(view);
      return;
    }

    clickStartPos.current = point;
    followsAfterDrag.current = ownView === null;
    fingerAxis.current = null;

    const marker = markerAt(point, isFinger ? GRAB_FINGER : GRAB_MOUSE);
    if (marker) {
      const dot = marker === "target" ? sharedConfig.target.center : { x: initialX, y: sharedConfig.origin.initialY };
      const world = toWorld(point.x, point.y, size.height);
      dragOffset.current = { x: dot.x - world.x, y: dot.y - world.y };
      (marker === "target" ? setIsDraggingTarget : setIsDraggingOrigin)(true);
      setOwnView(view);
    } else if (!isFinger || ownView) {
      setIsPanning(true);
      setOwnView(view);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const isFinger = e.pointerType === "touch";
    const point = getMouseCoords(e, e.currentTarget);

    if (!isFinger) {
      const hovered = markerAt(point, GRAB_MOUSE);
      setIsHoveringTarget(hovered === "target");
      setIsHoveringOrigin(hovered === "shooter");
    }

    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    pointers.current.set(e.pointerId, point);

    if (isPanning) {
      const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
      // From the newest view, not the drawn one: two fingers can both move before it is drawn again
      if (!other) {
        setOwnView((v) => v && zoomView(v, 1, last, point, size.height));
      } else {
        const middle = (p: Translation2d) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
        const apart = (p: Translation2d) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
        setOwnView((v) => v && zoomView(v, apart(point) / apart(last), middle(last), middle(point), size.height));
      }
      return;
    }

    if (!isDraggingTarget && !isDraggingOrigin) return;
    const world = toWorld(point.x, point.y, size.height);
    const steps = isFinger ? FINGER_STEPS : MOUSE_STEPS;
    const round = (value: number) => Math.round(value * steps) / steps;
    const x = round(world.x + dragOffset.current.x);
    const y = Math.max(0, round(world.y + dragOffset.current.y));

    if (isDraggingTarget) {
      if (y !== sharedConfig.target.center.y) updateConfig("target", { center: { ...sharedConfig.target.center, y } });
      return;
    }

    if (isFinger && fingerAxis.current === null) {
      const moved = { x: Math.abs(point.x - clickStartPos.current.x), y: Math.abs(point.y - clickStartPos.current.y) };
      if (Math.max(moved.x, moved.y) < 8) return;
      fingerAxis.current = moved.x >= moved.y ? "x" : "y";
    }
    if (!isLockedOriginX && fingerAxis.current !== "y") moveShooter(x);
    if (!isLockedOriginY && fingerAxis.current !== "x" && y !== sharedConfig.origin.initialY) updateConfig("origin", { initialY: y });
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>, wasMoved: boolean) => {
    pointers.current.delete(e.pointerId);
    // One finger is left of two: it goes on moving the view
    if (pointers.current.size > 0) {
      followsAfterDrag.current = false;
      return;
    }
    // A marker was dragged, or nothing happened: go back to following the shot
    if (followsAfterDrag.current && !(isPanning && wasMoved)) setOwnView(null);
    setIsDraggingTarget(false);
    setIsDraggingOrigin(false);
    setIsPanning(false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const point = getMouseCoords(e, e.currentTarget);
    const wasMoved = Math.hypot(point.x - clickStartPos.current.x, point.y - clickStartPos.current.y) >= 5;
    // A click puts the shooter there. Not a tap: that happens by accident while scrolling the page.
    if (!wasMoved && e.pointerType !== "touch" && !isDraggingTarget && !isDraggingOrigin) {
      const world = toWorld(point.x, point.y, size.height);
      if (!isLockedOriginY) updateConfig("origin", { initialY: Math.max(0, Number(world.y.toFixed(2))) });
      if (!isLockedOriginX) moveShooter(world.x);
    }
    endPointer(e, wasMoved);
  };

  // --- Canvas Rendering ---
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = size;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#121211";
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = "rgba(255, 252, 235, 0.07)";
    ctx.lineWidth = 1;

    // Draw Grid
    const startX = Math.floor((0 - pan.x) / zoom);
    const endX = Math.ceil((width - pan.x) / zoom);
    for (let i = startX; i <= endX; i++) {
      const px = i * zoom + pan.x;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }

    const startY = Math.floor(-pan.y / zoom);
    const endY = Math.ceil((height - pan.y) / zoom);
    for (let i = startY; i <= endY; i++) {
      const py = height - (i * zoom + pan.y);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
      if (i === 0) {
        ctx.save();
        ctx.strokeStyle = "#555";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(width, py);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Distance from the target under the floor, height up the left side
    ctx.fillStyle = "#8b8a82";
    ctx.font = "11px system-ui, sans-serif";
    const labelStep = [1, 2, 5, 10].find((step) => step * zoom >= 44) ?? 20;
    const floorY = height - pan.y;
    ctx.textAlign = "center";
    for (let i = Math.ceil(startX / labelStep) * labelStep; i <= endX; i += labelStep) {
      const distance = sharedConfig.target.center.x - i;
      if (distance >= 0) ctx.fillText(`${distance} m`, toScreen(i, 0, height).x, floorY + 17);
    }
    ctx.textAlign = "left";
    for (let i = labelStep; i <= endY; i += labelStep) {
      const y = toScreen(0, i, height).y;
      if (y > 14) ctx.fillText(`${i} m`, 8, y - 4);
    }

    // --- Draw Obstacles ---
    if (sharedConfig.obstacles) {
      sharedConfig.obstacles.forEach((obs) => {
        if (obs.type === "CIRCLE") {
          const centerScreen = toScreen(
            obs.center.x,
            obs.center.y,
            height,
          );
          const screenRadius = obs.radius * zoom;

          ctx.beginPath();
          ctx.arc(centerScreen.x, centerScreen.y, screenRadius, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(68, 239, 68, 0.4)";
          ctx.fill();
          ctx.strokeStyle = "#44ef44";
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (obs.type === "POLYGON" && obs.vertices.length > 0) {
          ctx.beginPath();
          obs.vertices.forEach((v, i) => {
            const screenV = toScreen(v.x, v.y, height);
            if (i === 0) {
              ctx.moveTo(screenV.x, screenV.y);
            } else {
              ctx.lineTo(screenV.x, screenV.y);
            }
          });
          ctx.closePath();
          ctx.fillStyle = "rgba(239, 68, 68, 0.4)";
          ctx.fill();
          ctx.strokeStyle = "#ef4444";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });
    }

    const dotRadius = hasFingers ? 9 : 6;

    // Draw Origin
    const originScreen = toScreen(
      initialX,
      sharedConfig.origin.initialY,
      height,
    );
    if (isHoveringOrigin || isDraggingOrigin) {
      ctx.shadowColor = "rgba(68, 136, 255, 0.6)";
      ctx.shadowBlur = 15;
    }
    ctx.fillStyle = "#4488ff";
    ctx.beginPath();
    ctx.arc(originScreen.x, originScreen.y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Draw Target Dot
    const targetScreen = toScreen(sharedConfig.target.center.x, sharedConfig.target.center.y, height);

    if (isHoveringTarget || isDraggingTarget) {
      ctx.shadowColor = isLockedY
        ? "rgba(255, 153, 0, 0.8)"
        : "rgba(255, 68, 68, 0.8)";
      ctx.shadowBlur = 15;
    }

    ctx.fillStyle = isLockedY ? "#ff9900" : "#ff4444";
    ctx.beginPath();
    ctx.arc(targetScreen.x, targetScreen.y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = "rgba(255, 68, 68, 0.8)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    const targetReach = sharedConfig.target.radius * zoom;
    const targetDx = sharedConfig.target.axis === "HORIZONTAL" ? targetReach : 0;
    const targetDy = sharedConfig.target.axis === "VERTICAL" ? targetReach : 0;
    ctx.moveTo(targetScreen.x - targetDx, targetScreen.y - targetDy);
    ctx.lineTo(targetScreen.x + targetDx, targetScreen.y + targetDy);
    ctx.stroke();

    // --- Draw Trajectories by Group ---
    trajectoryGroups.forEach((group) => {
      // Use the specified line width, or fallback to 1.5
      ctx.lineWidth = group.lineWidth || 1.5;
      ctx.strokeStyle = group.color;

      group.trajectories.forEach((path) => {
        ctx.beginPath();
        path.samples.forEach((p, index) => {
          const px = toScreen(p.position.x, p.position.y, height);
          if (index === 0) ctx.moveTo(px.x, px.y);
          else ctx.lineTo(px.x, px.y);
        });
        ctx.stroke();
      });
    });

    // Labels last, outlined in the background colour, so the paths behind don't hide them
    ctx.font = "13px system-ui, sans-serif";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#121211";
    ctx.fillStyle = "#dcdad2";
    const drawLabel = (text: string, x: number, y: number) => {
      const inside = Math.max(16, y);
      ctx.strokeText(text, x, inside);
      ctx.fillText(text, x, inside);
    };
    const up = (y: number) => `${+y.toFixed(2)} m up`;
    // Under a finger: the label goes above it, and the other one makes room
    const lift = (isDragged: boolean) => (hasFingers && isDragged ? -48 : 0);
    const away = isDraggingOrigin ? ` ${+(sharedConfig.target.center.x - initialX).toFixed(2)} m away,` : "";
    if (!(hasFingers && isDraggingTarget)) {
      drawLabel(`Shooter,${away} ${up(sharedConfig.origin.initialY)}`, originScreen.x + dotRadius + 6, originScreen.y + 4 + lift(isDraggingOrigin));
    }
    if (!(hasFingers && isDraggingOrigin)) {
      drawLabel(`Target, ${up(sharedConfig.target.center.y)}`, targetScreen.x + dotRadius + 6, targetScreen.y + 22 + lift(isDraggingTarget));
    }
  }, [
    initialX,
    sharedConfig.origin.initialY,
    sharedConfig.target.center,
    sharedConfig.target.radius,
    sharedConfig.target.axis,
    sharedConfig.obstacles,
    trajectoryGroups,
    zoom,
    pan.x,
    pan.y,
    size,
    isHoveringTarget,
    isDraggingTarget,
    isLockedY,
    isHoveringOrigin,
    isDraggingOrigin,
    hasFingers,
  ]);

  const isDragging = isDraggingTarget || isDraggingOrigin;
  let cursorStyle = "default";
  if (isDragging) cursorStyle = "grabbing";
  else if (isHoveringTarget || isHoveringOrigin) cursorStyle = "grab";
  else if (isPanning) cursorStyle = "move";

  return (
    <>
      <canvas
        ref={canvasRef}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          cursor: cursorStyle,
          // Swiping up and down scrolls the page, until the view is zoomed in: then a finger moves the view
          touchAction: ownView && !isDragging ? "none" : "pan-y",
        }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={(e) => endPointer(e, false)}
      />
      <div className="canvas-tools">
        {ownView && !isDragging && (
          <button className="btn-secondary" onClick={() => setOwnView(null)}>
            <Recenter size={14} /> Reset view
          </button>
        )}
        {hasFingers && (
          <>
            <button className="btn-secondary" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out"><Minus /></button>
            <button className="btn-secondary" onClick={() => zoomBy(1.5)} aria-label="Zoom in"><Plus /></button>
          </>
        )}
      </div>
    </>
  );
}
