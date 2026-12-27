import React, { useEffect, useRef, useState } from "react";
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
  const [size, setSize] = useState({ width: 1200, height: 600 });

  // Null: framed around the shot. Zooming or panning takes over from there.
  const [ownView, setOwnView] = useState<View | null>(null);
  const { zoom, pan } = ownView ?? fitView(size, initialX, sharedConfig, bestTrajectory);
  // The view must hold still while a marker is dragged; afterwards it goes back to following the shot.
  const followsAfterDrag = useRef(false);

  const moveShooter = (x: number) => setInitialX(Math.max(-MAX_DISTANCE, Math.min(0, Number(x.toFixed(2)))));

  // Interaction State
  const [isDraggingTarget, setIsDraggingTarget] = useState(false);
  const [isDraggingOrigin, setIsDraggingOrigin] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isHoveringTarget, setIsHoveringTarget] = useState(false);
  const [isHoveringOrigin, setIsHoveringOrigin] = useState(false);

  const lastMouse = useRef<Translation2d>({ x: 0, y: 0 });
  const dragOffset = useRef<Translation2d>({ x: 0, y: 0 });
  const clickStartPos = useRef<Translation2d>({ x: 0, y: 0 });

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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const preventScroll = (e: WheelEvent) => e.preventDefault();
    canvas.addEventListener("wheel", preventScroll, { passive: false });
    return () => canvas.removeEventListener("wheel", preventScroll);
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
    const canvas = canvasRef.current;
    if (!canvas) return;

    const zoomSensitivity = 0.002;
    const delta = -e.deltaY * zoomSensitivity;
    let newZoom = zoom * Math.exp(delta);
    newZoom = Math.max(10, Math.min(newZoom, 1000000));

    const { x: mouseX, y: mouseY } = getMouseCoords(e, canvas);
    const worldX = (mouseX - pan.x) / zoom;
    const worldY = (size.height - mouseY - pan.y) / zoom;

    setOwnView({
      zoom: newZoom,
      pan: {
        x: mouseX - worldX * newZoom,
        y: size.height - mouseY - worldY * newZoom,
      },
    });
  };

  // Euclidean distance for circular hitboxes
  const isHoveringDot = (
    worldCoords: Translation2d,
    dotX: number,
    dotY: number,
  ) => {
    const hitRadius = Math.max(0.5, 10 / zoom);
    const dx = worldCoords.x - dotX;
    const dy = worldCoords.y - dotY;
    return Math.sqrt(dx * dx + dy * dy) <= hitRadius;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const { x: mouseX, y: mouseY } = getMouseCoords(e, canvas);
    clickStartPos.current = { x: mouseX, y: mouseY };
    const worldCoords = toWorld(mouseX, mouseY, size.height);
    canvas.setPointerCapture(e.pointerId);
    followsAfterDrag.current = ownView === null;
    setOwnView({ zoom, pan });

    if (isHoveringDot(worldCoords, sharedConfig.target.center.x, sharedConfig.target.center.y)) {
      setIsDraggingTarget(true);
      dragOffset.current = {
        x: sharedConfig.target.center.x - worldCoords.x,
        y: sharedConfig.target.center.y - worldCoords.y,
      };
    } else if (
      isHoveringDot(worldCoords, initialX, sharedConfig.origin.initialY)
    ) {
      setIsDraggingOrigin(true);
      dragOffset.current = {
        x: initialX - worldCoords.x,
        y: sharedConfig.origin.initialY - worldCoords.y,
      };
    } else {
      setIsPanning(true);
    }
    lastMouse.current = { x: mouseX, y: mouseY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const { x: mouseX, y: mouseY } = getMouseCoords(e, canvas);
    const worldCoords = toWorld(mouseX, mouseY, size.height);

    setIsHoveringTarget(
      isHoveringDot(worldCoords, sharedConfig.target.center.x, sharedConfig.target.center.y),
    );
    setIsHoveringOrigin(
      isHoveringDot(worldCoords, initialX, sharedConfig.origin.initialY),
    );

    if (isDraggingTarget) {
      const newY = !isLockedY
        ? Math.max(0, Number((worldCoords.y + dragOffset.current.y).toFixed(2)))
        : sharedConfig.target.center.y;

      if (newY !== sharedConfig.target.center.y) {
        updateConfig("target", { center: { ...sharedConfig.target.center, y: newY } });
      }
    } else if (isDraggingOrigin) {
      if (!isLockedOriginX)
        moveShooter(worldCoords.x + dragOffset.current.x);

      const newY = !isLockedOriginY
        ? Math.max(0, Number((worldCoords.y + dragOffset.current.y).toFixed(2)))
        : sharedConfig.origin.initialY;

      if (newY !== sharedConfig.origin.initialY) {
        updateConfig("origin", { initialY: newY });
      }
    } else if (isPanning) {
      const dx = mouseX - lastMouse.current.x;
      const dy = mouseY - lastMouse.current.y;
      setOwnView({ zoom, pan: { x: pan.x + dx, y: pan.y - dy } });
    }

    lastMouse.current = { x: mouseX, y: mouseY };
  };

  const endDrag = (panned: boolean) => {
    if (followsAfterDrag.current && !panned) setOwnView(null);
    setIsDraggingTarget(false);
    setIsDraggingOrigin(false);
    setIsPanning(false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    let panned = false;
    if (canvas) {
      const { x: mouseX, y: mouseY } = getMouseCoords(e, canvas);
      const dx = mouseX - clickStartPos.current.x;
      const dy = mouseY - clickStartPos.current.y;
      const dragDistance = Math.sqrt(dx * dx + dy * dy);

      panned = isPanning && dragDistance >= 5;

      if (dragDistance < 5) {
        const worldCoords = toWorld(mouseX, mouseY, size.height);
        if (isHoveringOrigin && !isDraggingTarget) {
          if (!isLockedOriginX) moveShooter(worldCoords.x);
          if (!isLockedOriginY) {
            const newY = Math.max(0, Number(worldCoords.y.toFixed(2)));
            updateConfig("origin", { initialY: newY });
          }
        } else if (!isDraggingOrigin && !isDraggingTarget) {
          if (!isLockedOriginY) {
            const newY = Math.max(0, Number(worldCoords.y.toFixed(2)));
            updateConfig("origin", { initialY: newY });
          }
          if (!isLockedOriginX) moveShooter(worldCoords.x);
        }
      }
    }
    endDrag(panned);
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
    ctx.arc(originScreen.x, originScreen.y, 6, 0, Math.PI * 2);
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
    ctx.arc(targetScreen.x, targetScreen.y, 6, 0, Math.PI * 2);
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
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    };
    drawLabel(`Shooter, ${+sharedConfig.origin.initialY.toFixed(2)} m up`, originScreen.x + 12, originScreen.y + 4);
    drawLabel(`Target, ${+sharedConfig.target.center.y.toFixed(2)} m up`, targetScreen.x + 12, targetScreen.y + 22);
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
  ]);

  // Dynamic Cursor
  let cursorStyle = "default";
  if (isDraggingTarget) {
    if (isLockedY) cursorStyle = "ew-resize";
    else cursorStyle = "grabbing";
  } else if (isDraggingOrigin) {
    if (isLockedOriginX && isLockedOriginY) cursorStyle = "not-allowed";
    else if (isLockedOriginX) cursorStyle = "ns-resize";
    else if (isLockedOriginY) cursorStyle = "ew-resize";
    else cursorStyle = "grabbing";
  } else if (isHoveringTarget) {
    cursorStyle = isLockedY ? "not-allowed" : "grab";
  } else if (isHoveringOrigin) {
    cursorStyle = isLockedOriginX && isLockedOriginY ? "not-allowed" : "grab";
  } else if (isPanning) {
    cursorStyle = "move";
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        cursor: cursorStyle,
        // On a phone, swiping up and down still scrolls the page
        touchAction: "pan-y",
      }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => endDrag(false)}
    />
  );
}
