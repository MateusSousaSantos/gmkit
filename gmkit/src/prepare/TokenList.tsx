import type { MouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Plus } from "lucide-react";
import { characterName } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import type { Character, CharacterId } from "../map/types";
import { DRAG_PX, dragToBoard } from "./board/drag";
import type { ToBoard } from "./PointsList";
import { TokenFace } from "./TokenFace";

interface Props {
  mirror: MapMirror;
  selected: CharacterId[];
  onClick(id: CharacterId, e: MouseEvent): void;
  /** A row is being dragged: the token follows the pointer until dropped on the map. */
  onStartPlace(id: CharacterId): void;
  /** Adds one of this kind; left out, its group has no button. */
  onAdd: Partial<Record<Character["kind"], () => void>>;
  board?: ToBoard;
  /** What else a row shows, at its end. */
  end(c: Character): ReactNode;
}

/** The map's PCs, then its NPCs, each with where it stands (design/tokens.md, Screen). */
export function TokenList({ mirror, selected, onClick, onStartPlace, onAdd, board, end }: Props) {
  const press = (e: ReactPointerEvent, c: Character) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    if (board) return dragToBoard(e, { Character: c.id }, characterName(c), board.drop);
    dragToMap(e, () => onStartPlace(c.id));
  };
  const group = (kind: Character["kind"], title: string, label: string) => (
    <section>
      <div className="section-head">
        <h2>{title}</h2>
        {onAdd[kind] && (
          <button className="icon labelled" title={`Add a${kind === "Pc" ? "" : "n"} ${label}`} onClick={onAdd[kind]}>
            <Plus size={14} /> {label}
          </button>
        )}
      </div>
      <ul className="token-list">
        {mirror.characters
          .filter((c) => c.kind === kind)
          .map((c) => (
            <li
              key={c.id}
              className={`area-row${selected.includes(c.id) ? " on" : ""}`}
              title={board ? "Drag it onto the board" : c.at ? "Click to show it, drag to move it" : "Drag it onto the map"}
              onPointerDown={(e) => press(e, c)}
              onClick={(e) => onClick(c.id, e)}
            >
              <TokenFace cast={mirror} character={c} size={24} />
              <span className="name">
                {characterName(c)}
                {c.role && <span className="role">{c.role}</span>}
              </span>
              {board ? !board.has({ Character: c.id }) && <span className="tag not-placed">not on the board</span> : <span className={`tag${c.at ? "" : " not-placed"}`}>{whereIs(mirror, c)}</span>}
              {end(c)}
            </li>
          ))}
      </ul>
    </section>
  );
  return (
    <>
      {group("Pc", "PCs", "PC")}
      {group("Npc", "NPCs", "NPC")}
    </>
  );
}

/** The area its token stands in. */
function whereIs(mirror: MapMirror, { at, on }: Character): string {
  if (!at) return on === null ? "not placed" : "on another map";
  const area = mirror.areaAt(Math.floor(at[0]), Math.floor(at[1]));
  return (area !== null && mirror.area(area)?.name) || "outside";
}

/** Calls `start` once a press has travelled; without travel it stays a click. */
function dragToMap(e: ReactPointerEvent, start: () => void) {
  e.preventDefault(); // no text selection while dragging
  // It also keeps the cursor in a field; leaving it is what saves the text.
  (document.activeElement as HTMLElement | null)?.blur();
  const [x, y] = [e.clientX, e.clientY];
  const move = (m: PointerEvent) => {
    if (Math.hypot(m.clientX - x, m.clientY - y) < DRAG_PX) return;
    end();
    start();
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
