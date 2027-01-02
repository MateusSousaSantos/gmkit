import { useLayoutEffect, useRef } from "react";
import type { PointerEvent, RefObject } from "react";

/**
 * Makes a window move by its title bar and keeps it whole inside the app. `place` is its top left corner in screen px;
 * null = where its CSS puts it. Spread the result on the title bar.
 */
export function useWindowDrag(ref: RefObject<HTMLElement | null>, place: [number, number] | null, onPlace: (place: [number, number]) => void) {
  const grab = useRef<[number, number] | null>(null);

  // Its size changes with what is in it, and the app can be resized: keep it inside.
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      if (!place) return;
      el.style.left = `${Math.max(0, Math.min(place[0], innerWidth - el.offsetWidth))}px`;
      el.style.top = `${Math.max(0, Math.min(place[1], innerHeight - el.offsetHeight))}px`;
    };
    fit();
    const size = new ResizeObserver(fit);
    size.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      size.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [ref, place]);

  const up = () => void (grab.current = null);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as Element).closest("button")) return;
      const r = ref.current!.getBoundingClientRect();
      grab.current = [e.clientX - r.left, e.clientY - r.top];
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      if (grab.current) onPlace([e.clientX - grab.current[0], e.clientY - grab.current[1]]);
    },
    onPointerUp: up,
    onPointerCancel: up,
  };
}
