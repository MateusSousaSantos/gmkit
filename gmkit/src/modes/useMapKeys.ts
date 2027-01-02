import { useEffect, useRef } from "react";
import { api } from "../map/api";

/** True while keys belong to the focused field. Sliders and color inputs don't count: they take no letters. */
export function isTyping(target: EventTarget | null) {
  if (target instanceof HTMLInputElement) return target.type !== "range" && target.type !== "color";
  return target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
}

/** Shortcuts of every map mode and of a session: save, undo and redo. Buttons and dropdowns give the keyboard back after a click. */
export function useMapKeys(save: () => void, run: (p: Promise<unknown>) => void, history: { undo(): Promise<unknown>; redo(): Promise<unknown> } = api) {
  const ref = useRef({ save, run, history });
  ref.current = { save, run, history };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      const { save, run, history } = ref.current;
      const key = e.key.toLowerCase();
      if (key === "s") save();
      else if (isTyping(e.target)) return;
      else if (key === "z") run(e.shiftKey ? history.redo() : history.undo());
      else if (key === "y") run(history.redo());
      else return;
      e.preventDefault();
      // A slider commits on key up; the shortcut's key up must not reach it.
      if (key !== "s" && e.target instanceof HTMLInputElement) e.target.blur();
    };
    // A mouse-clicked button or a picked option gives focus back, so Space (pan) doesn't press the
    // button again and letters don't change the select. The layer grip keeps it: Space lifts the layer.
    const onClick = (e: MouseEvent) => {
      const button = e.detail > 0 && e.target instanceof Element ? e.target.closest("button") : null;
      if (button && !button.classList.contains("grip")) button.blur();
    };
    const onChange = (e: Event) => e.target instanceof HTMLSelectElement && e.target.blur();
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onClick, true);
    window.addEventListener("change", onChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("change", onChange);
    };
  }, []);
}
