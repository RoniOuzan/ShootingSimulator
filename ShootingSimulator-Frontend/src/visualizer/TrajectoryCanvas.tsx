import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import { Minus, Plus, Recenter } from "../components/Icons";
import { PHONE, useMediaQuery } from "../hooks/useMediaQuery";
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
/** On a phone the labels take two short lines, and the zoom buttons are under the floor. */
const PHONE_PADDING = { left: 44, right: 98, top: 30, bottom: 48 };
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
function fitView(
  size: { width: number; height: number },
  padding: typeof PADDING,
  initialX: number,
  config: SharedConfig,
  best: Trajectory | null,
): View {
  const { center, radius } = config.target;
  const minX = Math.min(initialX, center.x - radius);
  const maxX = center.x + radius;
  const path = best?.samples.filter((s) => s.position.x <= maxX).map((s) => s.position.y) ?? [];
  const maxY = Math.max(config.origin.initialY, center.y + radius, ...path);

  const width = Math.max(50, size.width - padding.left - padding.right);
  const height = Math.max(50, size.height - padding.top - padding.bottom);
  const zoom = Math.min(width / (maxX - minX), height / maxY, MAX_FIT_ZOOM);
  return { zoom, pan: { x: padding.left + (width - (maxX - minX) * zoom) / 2 - minX * zoom, y: padding.bottom } };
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
  const isPhone = useMediaQuery(PHONE);
  const [size, setSize] = useState({ width: 1200, height: 600 });

  // Null: framed around the shot. Zooming or panning takes over from there.
  const [ownView, setOwnView] = useState<View | null>(null);
  const view = ownView ?? fitView(size, isPhone ? PHONE_PADDING : PADDING, initialX, sharedConfig, bestTrajectory);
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
    // A phone's picture has no frame: it lies on the page
    const background = isPhone ? "#0b0b0a" : "#121211";
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = isPhone ? "rgba(255, 252, 235, 0.05)" : "rgba(255, 252, 235, 0.07)";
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
    if (isPhone) {
      // Solid ground instead of a grid that goes on under the floor
      const floor = height - pan.y;
      ctx.fillRect(0, floor, width, height);
      const ground = ctx.createLinearGradient(0, floor, 0, floor + 48);
      ground.addColorStop(0, "rgba(255, 252, 235, 0.09)");
      ground.addColorStop(1, "rgba(255, 252, 235, 0)");
      ctx.fillStyle = ground;
      ctx.fillRect(0, floor, width, 48);
    }
    for (let i = isPhone ? 0 : startY; i <= endY; i++) {
      const py = height - (i * zoom + pan.y);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
      if (i === 0) {
        ctx.save();
        ctx.strokeStyle = "#555";
        ctx.lineWidth = isPhone ? 1.5 : 3;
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
      const { x } = toScreen(i, 0, height);
      if (distance >= 0 && (!isPhone || x > 16)) ctx.fillText(`${distance} m`, x, floorY + 17);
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
    const originScreen = toScreen(
      initialX,
      sharedConfig.origin.initialY,
      height,
    );
    const targetScreen = toScreen(sharedConfig.target.center.x, sharedConfig.target.center.y, height);
    const targetReach = sharedConfig.target.radius * zoom;
    const targetDx = sharedConfig.target.axis === "HORIZONTAL" ? targetReach : 0;
    const targetDy = sharedConfig.target.axis === "VERTICAL" ? targetReach : 0;

    const drawMarkers = () => {
      // Draw Origin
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
      ctx.moveTo(targetScreen.x - targetDx, targetScreen.y - targetDy);
      ctx.lineTo(targetScreen.x + targetDx, targetScreen.y + targetDy);
      ctx.stroke();
    };

    /** On a phone: the opening itself, with a dot on it only when it can be dragged, and the shooter over its path. */
    const drawPhoneMarkers = () => {
      const dot = (at: Translation2d, color: string) => {
        ctx.beginPath();
        ctx.arc(at.x, at.y, dotRadius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.stroke();
      };
      ctx.beginPath();
      ctx.moveTo(targetScreen.x - targetDx, targetScreen.y - targetDy);
      ctx.lineTo(targetScreen.x + targetDx, targetScreen.y + targetDy);
      ctx.lineCap = "round";
      ctx.strokeStyle = background;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.strokeStyle = "#ef6a5e";
      ctx.lineWidth = 5;
      ctx.stroke();
      if (!isLockedY) dot(targetScreen, "#ef6a5e");
      dot(originScreen, "#4488ff");
    };

    if (!isPhone) drawMarkers();

    // --- Draw Trajectories by Group ---
    ctx.save();
    if (isPhone) {
      // They end at the floor, not a little into it
      ctx.beginPath();
      ctx.rect(0, 0, width, floorY + 1);
      ctx.clip();
    }
    trajectoryGroups.forEach((group) => {
      // Use the specified line width, or fallback to 1.5
      ctx.lineWidth = group.lineWidth || 1.5;
      ctx.strokeStyle = group.color;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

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
    ctx.restore();

    if (isPhone) drawPhoneMarkers();

    // Labels last, outlined in the background colour, so the paths behind don't hide them
    ctx.font = "13px system-ui, sans-serif";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = background;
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
    if (isPhone) {
      const drawTwoLines = (name: string, text: string, x: number, y: number) => {
        ctx.font = "12px system-ui, sans-serif";
        ctx.fillStyle = "#8b8a82";
        drawLabel(name, x, y - 7);
        ctx.font = "600 14px system-ui, sans-serif";
        ctx.fillStyle = "#eeede8";
        drawLabel(text, x, Math.max(16, y - 7) + 16);
      };
      const beside = dotRadius + 9;
      if (!isDraggingTarget) {
        drawTwoLines("Shooter", `${away.trim()} ${up(sharedConfig.origin.initialY)}`.trim(), originScreen.x + beside, originScreen.y + lift(isDraggingOrigin));
      }
      if (!isDraggingOrigin) {
        // Up and to the right of it, where the path does not go
        drawTwoLines("Target", up(sharedConfig.target.center.y), targetScreen.x + Math.max(beside, targetDx + 10), targetScreen.y - 6 + lift(isDraggingTarget));
      }
      return;
    }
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
    isPhone,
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
          <div className="zoom-buttons">
            <button className="btn-secondary" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out"><Minus /></button>
            <button className="btn-secondary" onClick={() => zoomBy(1.5)} aria-label="Zoom in"><Plus /></button>
          </div>
        )}
      </div>
    </>
  );
}
