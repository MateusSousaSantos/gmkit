import { useRef, useState } from "react";
import type { PointerEvent } from "react";

const MIN_LIST_PX = 120;

/**
 * Height of a sidebar list in its own scroll box, changed by dragging the bar under it (design/layers-ui.md).
 * Remembered under `key`: per machine, not map data.
 */
export function useListHeight(key: string, initial: number) {
  const [height, setHeight] = useState(() => Number(localStorage.getItem(key)) || initial);
  const start = useRef<{ y: number; h: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, h: height };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    // Leave room for the tabs below.
    const max = Math.max(MIN_LIST_PX, window.innerHeight - 240);
    setHeight(Math.min(max, Math.max(MIN_LIST_PX, s.h + e.clientY - s.y)));
  };
  const onPointerUp = () => {
    if (!start.current) return;
    start.current = null;
    setHeight((h) => {
      localStorage.setItem(key, String(Math.round(h)));
      return h;
    });
  };
  return { height, handle: { onPointerDown, onPointerMove, onPointerUp, onLostPointerCapture: onPointerUp } };
}
