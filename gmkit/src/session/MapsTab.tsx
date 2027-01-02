import { useState } from "react";
import type { PointerEvent } from "react";
import { ClipboardList, Import, MoreHorizontal, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { MapThumb } from "../home/MapThumb";
import { savedAgo } from "../home/thumbnail";
import type { SessionMap } from "../map/api";
import { Menu } from "../prepare/Menu";
import type { MapModeId } from "./SessionScreen";

interface Props {
  maps: SessionMap[];
  selected: number | null;
  onSelect(id: number): void;
  onAdd(): void;
  onOpen(map: SessionMap, mode: MapModeId): void;
  onRename(map: SessionMap, name: string): void;
  onRemove(map: SessionMap): void;
  /** Copies the board made in Prepare. */
  onBringBoard(map: SessionMap): void;
  hasBoard(map: SessionMap): boolean;
  /** A row was pressed: it may be dragged onto the board. */
  onPress(e: PointerEvent, map: SessionMap): void;
  onBoard(map: SessionMap): boolean;
}

/** The session's maps; the selected one shows what can be done with it. */
export function MapsTab({ maps, selected, onSelect, onAdd, onOpen, onRename, onRemove, onBringBoard, hasBoard, onPress, onBoard }: Props) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);

  const pick = (id: number) => {
    if (id === selected) return;
    setRenaming(false);
    setMenu(false);
    onSelect(id);
  };

  return (
    <section className="session-maps">
      <div className="section-head">
        <h2>Maps</h2>
        <button className="icon add" onClick={onAdd} title="Copy a map of the gallery into this session">
          <Plus size={14} />
          <span>Add map</span>
        </button>
      </div>
      {!maps.length && <p className="note">Add a map from the gallery. The session gets its own copy.</p>}
      <ul>
        {maps.map((m) => {
          const on = m.id === selected;
          return (
            <li key={m.id} className={on ? "on" : ""}>
              <div className="session-row" title="Drag it onto the board" onPointerDown={(e) => !(e.target as HTMLElement).closest("button, input, .card-menu") && onPress(e, m)} onClick={() => pick(m.id)} onDoubleClick={() => !renaming && onOpen(m, "prepare")}>
                <div className="session-thumb">
                  <MapThumb map={m} icon={20} />
                </div>
                {on && renaming ? (
                  <Rename
                    name={m.name}
                    onDone={(name) => {
                      setRenaming(false);
                      if (name && name !== m.name) onRename(m, name);
                    }}
                  />
                ) : (
                  <div className="session-row-text">
                    <b title={m.name}>{m.name}</b>
                    <small>{onBoard(m) ? savedAgo(m.saved) : "not on the board"}</small>
                  </div>
                )}
                {on && (
                  <div className="session-more" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                    <button className={`icon ${menu ? "open" : ""}`} title="More" onClick={() => setMenu(true)}>
                      <MoreHorizontal size={16} />
                    </button>
                    {menu && (
                      <Menu onClose={() => setMenu(false)}>
                        <button
                          role="menuitem"
                          disabled={!hasBoard(m)}
                          title={hasBoard(m) ? "Copies the cards and lines made in Prepare into a frame on this board" : "Nothing on its board in Prepare yet"}
                          onClick={() => {
                            setMenu(false);
                            onBringBoard(m);
                          }}
                        >
                          <Import size={14} />
                          <span>Bring in its board</span>
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenu(false);
                            setRenaming(true);
                          }}
                        >
                          <Pencil size={14} />
                          <span>Rename</span>
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenu(false);
                            onRemove(m);
                          }}
                        >
                          <Trash2 size={14} />
                          <span>Remove</span>
                        </button>
                      </Menu>
                    )}
                  </div>
                )}
              </div>
              {on && (
                <div className="session-actions">
                  <button title="Run the game on this map" onClick={() => onOpen(m, "play")}>
                    <Play size={15} />
                    <span>Play</span>
                  </button>
                  <button onClick={() => onOpen(m, "prepare")}>
                    <ClipboardList size={15} />
                    <span>Prepare</span>
                  </button>
                  <button onClick={() => onOpen(m, "edit")}>
                    <Pencil size={15} />
                    <span>Edit</span>
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Name field; Esc or an empty name keeps the old one. */
function Rename({ name, onDone }: { name: string; onDone(name: string | null): void }) {
  const [text, setText] = useState(name);
  return (
    <input
      autoFocus
      className="session-rename"
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => onDone(text.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(null);
      }}
    />
  );
}
