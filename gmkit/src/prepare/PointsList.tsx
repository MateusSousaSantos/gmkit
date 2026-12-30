import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Lock, Map as MapIcon, MapPin, Paperclip, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import { areaColors } from "../canvas/areas";
import { api } from "../map/api";
import { barePoint } from "../map/mirror";
import type { MapMirror } from "../map/mirror";
import type { Area, AreaId, CardOf, MapObject, ObjectId } from "../map/types";
import { hex } from "../tabs/LightsTab";
import { useListHeight } from "../useListHeight";
import { dragToBoard } from "./board/drag";
import { newArea, pointArea, putInArea } from "./edits";

/** The board, while it is shown: rows can be dragged onto it (design/board.md). */
export interface ToBoard {
  has(of: CardOf): boolean;
  /** Dropped at a screen point. */
  drop(of: CardOf, x: number, y: number): void;
  /** How many things aren't on it. */
  missing: number;
  placeMissing(): void;
}

interface Props {
  mirror: MapMirror;
  /** Objects with a point part, by number. */
  points: MapObject[];
  nameOf(o: MapObject): string;
  selected: ObjectId | null;
  onSelect(id: ObjectId): void;
  onDelete(id: ObjectId): void;
  selectedArea: AreaId | null;
  onSelectArea(id: AreaId): void;
  /** Areas whose points are folded away. */
  collapsed: AreaId[];
  onToggleArea(id: AreaId): void;
  board?: ToBoard;
  outlines: boolean;
  onToggleOutlines(): void;
  /** The card for a new point was grabbed. */
  onStartPlace(): void;
  run(p: Promise<unknown>): void;
}

/** Pointer travel (px) before a press on a row becomes a drag. */
const DRAG_PX = 4;
/** A drag this close to the list's top or bottom scrolls it, px. */
const EDGE_PX = 24;
/** How fast, px per second. */
const SCROLL_SPEED = 300;

/**
 * The map's points of interest under their areas, and the card that is dragged onto the map to add one
 * (design/prepare.md, Points by area). A point is listed where it stands until it is dragged to another area.
 */
export function PointsList(props: Props) {
  const { mirror, points, nameOf, selected, onSelect, onDelete, selectedArea, onSelectArea, collapsed, onToggleArea, board, outlines, onToggleOutlines, onStartPlace, run } = props;
  const { height, handle } = useListHeight("gmkit.pointsHeight", 220);
  const [renaming, setRenaming] = useState<AreaId | null>(null);

  // An area added here is selected and gets its name typed at once.
  const adding = useRef(false);
  useEffect(
    () =>
      mirror.subscribe({
        area: (id) => {
          if (!adding.current || id === null) return;
          adding.current = false;
          onSelectArea(id);
          setRenaming(id);
        },
      }),
    [mirror],
  );
  const addArea = () => {
    adding.current = true;
    run(
      api.apply({ type: "EditArea", old: null, new: newArea(mirror) }).catch((e) => {
        adding.current = false;
        throw e;
      }),
    );
  };

  // Dragging a point to another area (pointer events, like the layers list).
  const press = useRef<{ id: ObjectId; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: ObjectId; over: AreaId | "none" | null } | null>(null);
  // The click that ends a drag must not also select.
  const dragged = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const pointer = useRef<[number, number]>([0, 0]);
  /** The group under the pointer. */
  const groupAt = ([x, y]: [number, number]): AreaId | "none" | null => {
    const group = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-group]")?.dataset.group;
    return group === undefined ? null : group === "none" ? "none" : Number(group);
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = press.current;
    if (!p) return;
    pointer.current = [e.clientX, e.clientY];
    if (!drag && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
    // Capture only once it is a drag, so plain clicks still reach the row.
    if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    setDrag({ id: p.id, over: groupAt(pointer.current) });
  };
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    let last = performance.now();
    let frame = 0;
    const scroll = (now: number) => {
      frame = requestAnimationFrame(scroll);
      const el = list.current!;
      const { top, bottom } = el.getBoundingClientRect();
      const y = pointer.current[1];
      // Whole pixels, and no jump after a slow frame.
      const step = Math.ceil((SCROLL_SPEED * Math.min(100, Math.max(0, now - last))) / 1000);
      last = now;
      const by = y < top + EDGE_PX ? -step : y > bottom - EDGE_PX ? step : 0;
      const was = el.scrollTop;
      if (by) el.scrollTop += by;
      if (el.scrollTop !== was) setDrag((d) => d && { ...d, over: groupAt(pointer.current) });
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [dragging]);
  // A point picked on the map is brought into view in the list.
  useEffect(() => void list.current?.querySelector(".object-row.on")?.scrollIntoView({ block: "nearest" }), [selected]);
  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    if (!drag || !p) return;
    setDrag(null);
    if (drag.over !== null) run(putInArea(mirror, p.id, drag.over === "none" ? null : drag.over));
  };
  const onPointerCancel = () => {
    press.current = null;
    setDrag(null);
  };

  const byArea = new Map<AreaId | null, MapObject[]>();
  for (const o of points) {
    const a = pointArea(mirror, o);
    byArea.set(a, [...(byArea.get(a) ?? []), o]);
  }
  const drawn = mirror.drawnAreas();
  const colors = areaColors(mirror);
  const buildings = mirror.areas.filter((a) => a.parent === null);

  const pointRow = (o: MapObject) => (
    <li
      key={o.id}
      className={`object-row${o.id === selected ? " on" : ""}${o.id === drag?.id ? " dragging" : ""}`}
      title={board ? "Click to show it, drag it onto the board or to another area" : mirror.areas.length ? "Click to show it, drag to put it in another area" : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        press.current = { id: o.id, x: e.clientX, y: e.clientY };
        dragged.current = false;
        if (board) dragToBoard(e, { Point: o.id }, nameOf(o), board.drop);
      }}
      onClick={() => dragged.current || onSelect(o.id)}
    >
      <b>{o.point!.number}</b>
      <span className="name">{nameOf(o)}</span>
      {board && !board.has({ Point: o.id }) && <span className="tag not-placed">not on the board</span>}
      {o.point!.access.length > 0 && <Lock size={12} className="tag" aria-label="Behind an access challenge" />}
      {(o.point!.handouts.length > 0 || o.point!.tools.some((t) => t.files.length)) && <Paperclip size={12} className="tag" aria-label="Has handouts" />}
      {barePoint(o) && <MapPin size={12} className="tag" aria-label="A place, not a prop" />}
      <button
        className="icon delete"
        title={barePoint(o) ? "Delete" : "Delete the description; the prop stays"}
        onClick={(e) => {
          e.stopPropagation();
          onDelete(o.id);
        }}
      >
        <Trash2 size={12} />
      </button>
    </li>
  );

  const areaGroup = (a: Area) => {
    const rooms = mirror.roomsOf(a.id);
    const own = byArea.get(a.id) ?? [];
    const open = !collapsed.includes(a.id);
    const count = rooms.reduce((n, r) => n + (byArea.get(r.id)?.length ?? 0), own.length);
    // Real areas carry light and roofs: only Edit mode deletes them.
    const dummy = !drawn.has(a.id);
    const rename = (name: string) => {
      setRenaming(null);
      if (name.trim() && name.trim() !== a.name) run(api.apply({ type: "EditArea", old: a, new: { ...a, name: name.trim() } }));
    };
    return (
      <li key={a.id} className={`point-area${drag?.over === a.id ? " drop" : ""}`} data-group={a.id}>
        <div
          className={`area-row${a.id === selectedArea ? " on" : ""}`}
          style={{ "--area-color": hex(colors.get(a.id) ?? a.color) } as CSSProperties}
          title={drawn.has(a.id) ? "Click to show it on the map, double-click to rename" : "No space on the map. While selected, new points go in it. Double-click to rename"}
          onPointerDown={(e) => board && !(e.target as HTMLElement).closest("button, input") && dragToBoard(e, { Area: a.id }, a.name, board.drop)}
          onClick={() => onSelectArea(a.id)}
          onDoubleClick={() => setRenaming(a.id)}
        >
          {count || rooms.length ? (
            <button
              className="icon chevron"
              title={open ? "Hide its points" : "Show its points"}
              onClick={(e) => {
                e.stopPropagation();
                onToggleArea(a.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="chevron" />
          )}
          <span className={`swatch-dot${drawn.has(a.id) ? "" : " empty"}`} />
          {renaming === a.id ? (
            <input
              className="rename"
              autoFocus
              defaultValue={a.name}
              aria-label="Area name"
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onBlur={(e) => rename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") e.currentTarget.value = a.name;
                if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
              }}
            />
          ) : (
            <span className="name">
              {a.name}
              {!open && count > 0 && <span className="count"> ({count})</span>}
            </span>
          )}
          {board && !board.has({ Area: a.id }) && <span className="tag not-placed">not on the board</span>}
          {dummy && (
            <button
              className="icon delete"
              title="Delete this area; its points go back to where they stand on the map"
              onClick={(e) => {
                e.stopPropagation();
                run(api.apply({ type: "EditArea", old: a, new: null }));
              }}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
        {open && (own.length > 0 || rooms.length > 0) && (
          <ul>
            {own.map(pointRow)}
            {rooms.map(areaGroup)}
          </ul>
        )}
      </li>
    );
  };

  const outside = byArea.get(null) ?? [];
  return (
    <section className="points">
      <div className="section-head">
        <h2>Points of interest</h2>
        <span className="head-buttons">
          <button className="icon labelled" title="Add an area with no space on the map, to group points" onClick={addArea}>
            <Plus size={14} /> Area
          </button>
          {!board && (
            <button
              className={`icon toggle-overlay ${outlines ? "" : "off"}`}
              title={outlines ? "Hide area outlines on the map" : "Show area outlines on the map"}
              onClick={onToggleOutlines}
            >
              {outlines ? <Eye size={14} /> : <EyeOff size={14} />}
            </button>
          )}
        </span>
      </div>
      {board ? (
        <div className="board-adds">
          <div className="light-card" title="Drag onto the board to write a note" onPointerDown={(e) => dragToBoard(e, { Note: "" }, "Note", board.drop)}>
            <StickyNote size={14} /> Note
          </div>
          <div className="light-card" title="Drag onto the board for a picture of the map" onPointerDown={(e) => dragToBoard(e, "Map", "Map", board.drop)}>
            <MapIcon size={14} /> Map
          </div>
          <button disabled={!board.missing} title="Puts every area, point, character and handout that isn't on the board beside what is there" onClick={board.placeMissing}>
            Place all missing
          </button>
        </div>
      ) : (
        <div
          className="light-card"
          title="Drag onto a prop to describe it, or onto the map to mark a place"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault(); // no text selection while dragging
            onStartPlace();
          }}
        >
          <Search size={14} />
          Point of interest
          <span className="tag">drag onto a prop or the map</span>
        </div>
      )}
      <ul ref={list} className="points-list" style={{ height }} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
        {buildings.map(areaGroup)}
        {!buildings.length
          ? outside.map(pointRow)
          : (outside.length > 0 || drag) && (
              <li className={`point-area${drag?.over === "none" ? " drop" : ""}`} data-group="none">
                <div className="area-row no-area" title="Points that stand in no area. Drop one here to list it where it stands">
                  <span className="chevron" />
                  <span className="name">No area</span>
                </div>
                <ul>{outside.map(pointRow)}</ul>
              </li>
            )}
      </ul>
      <div className="resize-bar" title="Drag to resize the list" {...handle} />
    </section>
  );
}
