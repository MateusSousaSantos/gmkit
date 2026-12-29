// Keyboard shortcuts (design/editor-state.md, Selections and keys): keys become editor events;
// deletes are map edits, run here before the event. Save, undo and redo work in every mode (modes/useMapKeys.ts).
import { useEffect, useRef } from "react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import { VIEW_KEYS } from "../modes/ViewToggles";
import { isTyping } from "../modes/useMapKeys";
import type { EditorEvent, EditorState } from "./state";

/** Plain-key shortcuts (no Ctrl, no Shift). */
const KEYS: Record<string, EditorEvent> = {
  b: { type: "toolKey", tool: "paint" },
  e: { type: "toolKey", tool: "erase" },
  r: { type: "toolKey", tool: "rect" },
  g: { type: "toolKey", tool: "fill" },
  i: { type: "picker" },
  w: { type: "target", target: "walls" },
  d: { type: "target", target: "openings" },
  t: { type: "target", target: "plants" },
  p: { type: "target", target: "props" },
  l: { type: "target", target: "lights" },
  f: { type: "target", target: "effects" },
  a: { type: "target", target: "areas" },
  m: { type: "target", target: "barrier" },
  s: { type: "snap" },
};
const SHIFT_KEYS: Record<string, EditorEvent> = Object.fromEntries(Object.entries(VIEW_KEYS).map(([key, flag]) => [key, { type: "view", flag }]));

export function useEditorKeys(
  state: EditorState,
  dispatch: (e: EditorEvent) => void,
  mirror: MapMirror,
  run: (p: Promise<unknown>) => void,
) {
  const ref = useRef({ state, dispatch, run });
  ref.current = { state, dispatch, run };

  useEffect(() => {
    /** Deletes the selected area (in Areas) or object. */
    const deleteSelection = (s: EditorState) => {
      const { run } = ref.current;
      if (s.target === "areas" && s.area !== null) {
        const area = mirror.area(s.area);
        if (area) run(api.apply({ type: "EditArea", old: area, new: null }));
      } else if (s.object !== null) {
        const object = mirror.object(s.object);
        const layer = mirror.objectLayer(s.object);
        if (object && layer) run(api.apply({ type: "EditObject", layer: layer.id, index: 0, old: object, new: null }));
      } else return false;
      return true;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || isTyping(e.target)) return;
      const { state, dispatch } = ref.current;
      const key = e.key.toLowerCase();
      if ((e.shiftKey ? SHIFT_KEYS : KEYS)[key]) {
        // Holding a key is one press: a repeat would toggle, or drop Rectangle for the free brush.
        if (!e.repeat) dispatch((e.shiftKey ? SHIFT_KEYS : KEYS)[key]);
      }
      else if (key === "escape") dispatch({ type: "escape" });
      else if (
        (key === "delete" || key === "backspace") &&
        deleteSelection(state)
      )
        dispatch({ type: "deleted" });
      else return;
      e.preventDefault();
      // A slider commits on key up; the shortcut's key up must not reach it.
      if (e.target instanceof HTMLInputElement) e.target.blur();
    };
    const onAlt = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      e.preventDefault();
      ref.current.dispatch({ type: "alt", down: e.type === "keydown" });
    };
    const onBlur = () => ref.current.dispatch({ type: "alt", down: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onAlt);
    window.addEventListener("keyup", onAlt);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onAlt);
      window.removeEventListener("keyup", onAlt);
      window.removeEventListener("blur", onBlur);
    };
  }, [mirror]);
}
