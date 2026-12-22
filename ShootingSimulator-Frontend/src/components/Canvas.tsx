import { useEffect, useRef, useState } from "react";

interface Props {
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  label: string;
  className?: string;
  /** Width over height. Without it the height comes from the CSS. */
  aspectRatio?: number;
}

/** A canvas that fills its box, stays sharp on any screen, and redraws whenever `draw` changes. */
export default function Canvas({ draw, label, className, aspectRatio }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || size.width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(size.width * ratio);
    const height = Math.round(size.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    draw(ctx, size.width, size.height);
  }, [draw, size]);

  return <canvas ref={ref} className={className} style={{ aspectRatio }} role="img" aria-label={label} />;
}
