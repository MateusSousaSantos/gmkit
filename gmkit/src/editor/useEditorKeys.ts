// Keyboard shortcuts (design/editor-state.md, Selections and keys): keys become editor events;
// undo, redo and deletes are map edits, run here before the event.
import { useEffect, useRef } from "react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { EditorEvent, EditorState } from "./state";

/** Plain-key shortcuts (no Ctrl, no Shift). */
const KEYS: Record<string, EditorEvent> = {
  b: { type: "toolKey", tool: "paint" },
  e: { type: "toolKey", tool: "erase" },
  r: { type: "toolKey", tool: "rect" },
  g: { type: "toolKey", tool: "fill" },
  i: { type: "picker" },
  w: { type: "target", target: "walls" },
  p: { type: "target", target: "props" },
  l: { type: "target", target: "lights" },
  f: { type: "target", target: "effects" },
  a: { type: "target", target: "areas" },
  s: { type: "snap" },
};
const SHIFT_KEYS: Record<string, EditorEvent> = {
  l: { type: "view", flag: "lighting" },
  r: { type: "view", flag: "roofs" },
  g: { type: "view", flag: "grid" },
  f: { type: "view", flag: "effects" },
};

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
      if (e.target instanceof HTMLInputElement) return;
      const { state, dispatch, run } = ref.current;
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "z") run(e.shiftKey ? api.redo() : api.undo());
      else if (e.ctrlKey && key === "y") run(api.redo());
      else if (e.ctrlKey) return;
      else if (e.shiftKey && SHIFT_KEYS[key]) dispatch(SHIFT_KEYS[key]);
      else if (!e.shiftKey && KEYS[key]) dispatch(KEYS[key]);
      else if (key === "escape") dispatch({ type: "escape" });
      else if (
        (key === "delete" || key === "backspace") &&
        deleteSelection(state)
      )
        dispatch({ type: "deleted" });
      else return;
      e.preventDefault();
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
