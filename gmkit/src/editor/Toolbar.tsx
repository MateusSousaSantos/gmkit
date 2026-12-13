// Left toolbar (design/editor-tools.md): Paint, Erase, Rectangle, Bucket, picker.
import { Eraser, PaintBucket, Paintbrush, Pipette, SquareDashed } from "lucide-react";
import { activeButton, isPicking, type EditorEvent, type EditorState } from "./state";

export function Toolbar({ state, dispatch }: { state: EditorState; dispatch: (e: EditorEvent) => void }) {
  const { mode, target } = state;
  const active = activeButton(state);
  return (
    <aside className={`sidebar tools ${mode}`}>
      <button className={active === "paint" ? "on" : ""} onClick={() => dispatch({ type: "toolButton", tool: "paint" })} title="Paint (B)">
        <Paintbrush size={24} />
      </button>
      <button className={active === "erase" ? "on" : ""} onClick={() => dispatch({ type: "toolButton", tool: "erase" })} title="Erase (E)">
        <Eraser size={24} />
      </button>
      {(
        [
          ["rect", SquareDashed, "Rectangle (R)"],
          ["fill", PaintBucket, "Bucket fill (G)"],
        ] as const
      ).map(([t, Icon, title]) => (
        <button
          key={t}
          className={active === t ? "on" : ""}
          disabled={t === "fill" && target === "walls" && mode === "paint"}
          onClick={() => dispatch({ type: "toolButton", tool: t })}
          title={`${title}: ${mode === "paint" ? "paints" : "erases"}; Paint/Erase switch it`}
        >
          <Icon size={24} />
          <span className={`badge ${mode}`}>{mode === "paint" ? <Paintbrush size={11} /> : <Eraser size={11} />}</span>
        </button>
      ))}
      <button className={`picker ${isPicking(state) ? "on" : ""}`} onClick={() => dispatch({ type: "picker" })} title="Pick terrain (I, or hold Alt)">
        <Pipette size={24} />
      </button>
    </aside>
  );
}
