import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { DoorClosed, DoorOpen, Eye, EyeOff, ScanSearch, Settings, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { Area, AreaId } from "../map/types";
import { hex } from "./LightsTab";
import { areaColors } from "../canvas/areas";

interface Props {
  mirror: MapMirror;
  selected: AreaId | null;
  /** Selects an area and enters Areas mode, where the draw tools paint its cells. */
  onSelect(id: AreaId): void;
  /** The selected area was deleted here; the tool stays, like the Delete key. */
  onDeleted(): void;
  /** Opens the area's options. */
  onOpen(id: AreaId): void;
  overlay: boolean;
  onToggleOverlay(): void;
  run(p: Promise<unknown>): void;
  onStatus(message: string): void;
}

/** Pointer travel (px) before a press on a row becomes a drag. */
const DRAG_PX = 4;

/**
 * Areas section (design/areas.md): the color-coded list with rooms under their building, the
 * overlay toggle and room detection. Dragging a row onto another nests it (pointer events,
 * not HTML5 drag and drop, which Tauri's file drop breaks on Windows).
 */
export function AreasTab({ mirror, selected, onSelect, onDeleted, onOpen, overlay, onToggleOverlay, run, onStatus }: Props) {
  const [areas, setAreas] = useState<Area[]>(() => [...mirror.areas]);
  useEffect(() => mirror.subscribe({ area: () => setAreas([...mirror.areas]), areaCell: () => setAreas([...mirror.areas]) }), [mirror]);
  const [drag, setDrag] = useState<{ id: AreaId; over: AreaId | "top" | null } | null>(null);
  const press = useRef<{ id: AreaId; x: number; y: number } | null>(null);
  // The click that ends a drag must not also select.
  const dragged = useRef(false);

  const colors = areaColors(mirror);
  const drawn = mirror.drawnAreas();
  const ordered = areas.filter((a) => a.parent === null).flatMap((a) => [a, ...areas.filter((r) => r.parent === a.id)]);

  const detect = () =>
    run(api.detectRooms().then((n) => onStatus(n ? `Detected ${n} room${n > 1 ? "s" : ""}` : "No new enclosed rooms")));
  const remove = (a: Area) => {
    if (a.id === selected || (selected !== null && mirror.area(selected)?.parent === a.id)) onDeleted();
    run(api.apply({ type: "EditArea", old: a, new: null }));
  };
  const edit = (a: Area, next: Partial<Area>) => run(api.apply({ type: "EditArea", old: a, new: { ...a, ...next } }));

  /** Where a dragged area would go: under the row's building, back to the top level, or nowhere. */
  const dropTarget = (x: number, y: number, id: AreaId): AreaId | "top" | null => {
    const el = document.elementFromPoint(x, y);
    const row = el?.closest<HTMLElement>("[data-area]");
    if (!row) return el?.closest(".areas") ? "top" : null;
    const target = mirror.area(Number(row.dataset.area));
    const parent = target ? (target.parent ?? target.id) : undefined;
    return parent === undefined || parent === id ? null : parent;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (!drag && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
    // Capture only once it is a drag, so plain clicks still reach the row.
    if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    setDrag({ id: p.id, over: dropTarget(e.clientX, e.clientY, p.id) });
  };

  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    if (!drag || !p) return;
    setDrag(null);
    const a = mirror.area(p.id);
    if (!a || drag.over === null) return;
    const parent = drag.over === "top" ? null : drag.over;
    if (parent !== a.parent) edit(a, { parent });
  };

  return (
    <section className={`areas ${drag?.over === "top" ? "drop-top" : ""}`} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
      <div className="section-head">
        <h2>Areas</h2>
        <button className={`icon toggle-overlay ${overlay ? "" : "off"}`} title={overlay ? "Hide areas on the map" : "Show areas on the map"} onClick={onToggleOverlay}>
          {overlay ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      <button
        className="detect"
        onClick={detect}
        title="Make an area for every space closed in by walls (doorways up to 2 tiles count as closed); spaces that touch across a wall become rooms of one building"
      >
        <ScanSearch size={14} /> Detect rooms
      </button>
      <ul className="area-list">
        {ordered.map((a) => (
          <li
            key={a.id}
            data-area={a.id}
            className={`area-row ${a.parent !== null ? "room" : ""} ${a.id === selected ? "on" : ""} ${drag?.over === a.id ? "drop" : ""} ${drag?.id === a.id ? "dragging" : ""}`}
            style={{ "--area-color": hex(colors.get(a.id) ?? a.color) } as CSSProperties}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
              press.current = { id: a.id, x: e.clientX, y: e.clientY };
              dragged.current = false;
            }}
            onClick={() => dragged.current || onSelect(a.id)}
            onDoubleClick={() => onOpen(a.id)}
            title="Click to select and paint its cells (Esc deselects); double-click for options; drag onto another area to make it a room"
          >
            <span className={`swatch-dot${drawn.has(a.id) ? "" : " empty"}`} title={drawn.has(a.id) ? undefined : "No space on the map: it only groups points of interest until cells are painted"} />
            <span className="name">{a.name}</span>
            <button
              className={`icon door ${a.open ? "shown" : ""}`}
              title={a.open ? "Revealed: players see inside. Click to close" : a.parent !== null ? "Reveal this room" : "Reveal the whole area"}
              onClick={(e) => {
                e.stopPropagation();
                edit(a, { open: !a.open });
              }}
            >
              {a.open ? <DoorOpen size={14} /> : <DoorClosed size={14} />}
            </button>
            <button
              className="icon"
              title="Area options"
              onClick={(e) => {
                e.stopPropagation();
                onOpen(a.id);
              }}
            >
              <Settings size={14} />
            </button>
            <button
              className="icon delete"
              title={mirror.roomsOf(a.id).length ? "Delete area and its rooms" : "Delete area"}
              onClick={(e) => {
                e.stopPropagation();
                remove(a);
              }}
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
      {!areas.length && <p className="hint">Draw walls around a room, then Detect rooms, or use the bucket (A) inside it.</p>}
    </section>
  );
}
