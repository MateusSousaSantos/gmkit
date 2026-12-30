import type { PointerEvent as ReactPointerEvent } from "react";
import type { CardOf } from "../../map/types";

/** Pointer travel (px) before a press becomes a drag. */
export const DRAG_PX = 4;

/** Drags something from the sidebar onto the board, its name beside the pointer. A press without travel stays a click. */
export function dragToBoard(e: ReactPointerEvent, of: CardOf, name: string, drop: (of: CardOf, x: number, y: number) => void) {
  if (e.button !== 0) return;
  const [x0, y0] = [e.clientX, e.clientY];
  let ghost: HTMLElement | null = null;
  const move = (m: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < DRAG_PX) return;
      ghost = document.createElement("div");
      ghost.className = "board-ghost";
      ghost.textContent = name;
      document.body.append(ghost);
      document.body.classList.add("placing-object");
    }
    ghost.style.transform = `translate(${m.clientX + 12}px, ${m.clientY + 12}px)`;
  };
  const end = (m: Event) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", esc, true);
    document.body.classList.remove("placing-object");
    if (!ghost) return;
    ghost.remove();
    if (m.type !== "pointerup") return;
    const { clientX, clientY } = m as PointerEvent;
    if (document.elementFromPoint(clientX, clientY)?.closest(".board")) drop(of, clientX, clientY);
  };
  const esc = (k: KeyboardEvent) => {
    if (k.key !== "Escape" || !ghost) return;
    k.stopPropagation();
    end(k);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", esc, true);
}
