import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";

/** Takes the first file dropped on an element from the system; true while one is held over it. */
export function useFileDrop(el: RefObject<HTMLElement | null>, onDrop: (path: string) => void) {
  const [over, setOver] = useState(false);
  const latest = useRef(onDrop);
  latest.current = onDrop;
  // Files dropped from the system come from the window, not the page.
  useEffect(() => {
    const isOver = ({ x, y }: { x: number; y: number }) => !!el.current?.contains(document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio));
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      setOver(payload.type !== "leave" && payload.type !== "drop" && isOver(payload.position));
      if (payload.type === "drop" && payload.paths.length && isOver(payload.position)) latest.current(payload.paths[0]);
    });
    return () => void stop.then((f) => f());
  }, [el]);
  return over;
}
