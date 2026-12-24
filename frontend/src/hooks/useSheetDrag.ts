import { useCallback, useRef, useState } from "react";

export const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Momentum projection (Apple's `project()` from Designing Fluid Interfaces). */
const project = (velocity: number, decelerationRate = 0.998) =>
  ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);

/** Drag a bottom sheet down to dismiss it. */
export function useSheetDrag(onDismiss: () => void, enabled = true) {
  const drag = useRef({ active: false, startY: 0, lastY: 0, lastT: 0, velocity: 0 });
  const [offset, setOffset] = useState<number | null>(null);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled || prefersReducedMotion()) return;
      const interactive = "[data-sheet-scroll],input,select,button";
      if ((e.target as HTMLElement).closest(interactive)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        active: true,
        startY: e.clientY,
        lastY: e.clientY,
        lastT: performance.now(),
        velocity: 0,
      };
      setOffset(0);
    },
    [enabled]
  );

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    const now = performance.now();
    d.velocity = ((e.clientY - d.lastY) / (now - d.lastT || 16)) * 1000;
    d.lastY = e.clientY;
    d.lastT = now;
    const moved = e.clientY - d.startY;
    // Rubber-band when pulled up past the resting position.
    setOffset(moved < 0 ? moved * 0.35 : moved);
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d.active) return;
      d.active = false;
      setOffset(null);
      const projected = d.lastY - d.startY + project(d.velocity);
      if (projected > (e.currentTarget as HTMLElement).offsetHeight * 0.4) onDismiss();
    },
    [onDismiss]
  );

  return {
    /** Pixels dragged, or null when at rest. */
    offset,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}
