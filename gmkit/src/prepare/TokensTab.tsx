import { useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { EyeOff, Plus } from "lucide-react";
import { characterName, newCharacter } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import type { Character, CharacterId } from "../map/types";
import { DRAG_PX, dragToBoard } from "./board/drag";
import type { ToBoard } from "./PointsList";
import { TokenCard } from "./TokenCard";
import { TokenFace } from "./TokenFace";

interface Props {
  mirror: MapMirror;
  selected: CharacterId | null;
  onSelect(id: CharacterId | null): void;
  /** Selects it and brings it into view. */
  onShow(id: CharacterId): void;
  /** A row is being dragged: the token follows the pointer until dropped on the map. */
  onStartPlace(id: CharacterId): void;
  /** Tokens snap to the grid. */
  snap: boolean;
  board?: ToBoard;
  run(p: Promise<unknown>): void;
}

/** Every PC and NPC of the map, and the card of the selected one (design/tokens.md, Screen). */
export function TokensTab({ mirror, selected, onSelect, onShow, onStartPlace, snap, board, run }: Props) {
  /** Just added here: its name is typed at once. */
  const [added, setAdded] = useState<CharacterId | null>(null);
  const character = selected === null ? undefined : mirror.character(selected);

  const add = (c: Character) => {
    run(mirror.saveCharacter(null, c));
    setAdded(c.id);
    onSelect(c.id);
  };
  const press = (e: ReactPointerEvent, c: Character) => {
    if (e.button !== 0) return;
    if (board) return dragToBoard(e, { Character: c.id }, characterName(c), board.drop);
    dragToMap(e, () => onStartPlace(c.id));
  };

  const group = (kind: Character["kind"], title: string, label: string) => (
    <section>
      <div className="section-head">
        <h2>{title}</h2>
        <button className="icon labelled" title={`Add a${kind === "Pc" ? "" : "n"} ${label}`} onClick={() => add(newCharacter(mirror, kind))}>
          <Plus size={14} /> {label}
        </button>
      </div>
      <ul className="token-list">
        {mirror.characters
          .filter((c) => c.kind === kind)
          .map((c) => (
            <li
              key={c.id}
              className={`area-row${c.id === selected ? " on" : ""}`}
              title={board ? "Drag it onto the board" : c.at ? "Click to show it, drag to move it" : "Drag it onto the map"}
              onPointerDown={(e) => press(e, c)}
              onClick={() => onShow(c.id)}
            >
              <TokenFace cast={mirror} character={c} size={24} />
              <span className="name">
                {characterName(c)}
                {c.role && <span className="role">{c.role}</span>}
              </span>
              {board ? !board.has({ Character: c.id }) && <span className="tag not-placed">not on the board</span> : <span className={`tag${c.at ? "" : " not-placed"}`}>{whereIs(mirror, c)}</span>}
              {c.hidden && <EyeOff size={14} aria-label="Hidden from players" />}
            </li>
          ))}
      </ul>
    </section>
  );

  return (
    <>
      <div className="tokens-tab">
        {group("Pc", "PCs", "PC")}
        {group("Npc", "NPCs", "NPC")}
        {!mirror.characters.length && <p className="note">Add the players' characters and everyone they can meet, then drag them onto the map.</p>}
      </div>
      {character && (
        <TokenCard
          key={character.id}
          cast={mirror}
          character={character}
          fresh={character.id === added}
          snap={snap}
          onCopy={(copy) => {
            run(mirror.saveCharacter(null, copy));
            onSelect(copy.id);
          }}
          onDelete={() => {
            onSelect(null);
            run(mirror.saveCharacter(character, null));
          }}
          run={run}
        />
      )}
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
