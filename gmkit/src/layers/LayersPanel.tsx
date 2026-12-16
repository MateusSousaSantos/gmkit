import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { ChevronDown, ChevronRight, Minus, Plus } from "lucide-react";
import { LayerRow } from "./LayerRow";
import type { ObjectDrop } from "./LayerRow";
import { useLibrary } from "../tabs/ObjectInspector";
import { api } from "../map/api";
import { layerMeta } from "../map/mirror";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type { Command, LayerId, ObjectId } from "../map/types";

interface Props {
  mirror: MapMirror;
  layers: LayerMirror[];
  selected: LayerId;
  onSelect(id: LayerId): void;
  selectedObject: ObjectId | null;
  /** An object row under a layer was clicked. */
  onSelectObject(id: ObjectId): void;
  /** Runs a Rust call and reports its error. */
  run(p: Promise<unknown>): void;
}

/** Pointer travel (px) before a press on an object row becomes a drag. */
const DRAG_PX = 4;
/** List box height: default, minimum, and where it is remembered (per machine, not map data). */
const LIST_PX = 320;
const MIN_LIST_PX = 120;
const LIST_KEY = "gmkit.layersHeight";

/** Height of the scrolling list, changed by dragging the bar under it. */
function useListHeight() {
  const [height, setHeight] = useState(() => Number(localStorage.getItem(LIST_KEY)) || LIST_PX);
  const start = useRef<{ y: number; h: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, h: height };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    // Leave room for the tabs below.
    const max = Math.max(MIN_LIST_PX, window.innerHeight - 240);
    setHeight(Math.min(max, Math.max(MIN_LIST_PX, s.h + e.clientY - s.y)));
  };
  const onPointerUp = () => {
    if (!start.current) return;
    start.current = null;
    setHeight((h) => {
      localStorage.setItem(LIST_KEY, String(Math.round(h)));
      return h;
    });
  };
  return { height, handle: { onPointerDown, onPointerMove, onPointerUp, onLostPointerCapture: onPointerUp } };
}

/** Layer cards, top layer first, in a resizable scroll box. Drag a grip to reorder (design/layers-ui.md). */

export function LayersPanel({ mirror, layers, selected, onSelect, selectedObject, onSelectObject, run }: Props) {
  const [open, setOpen] = useState(true);
  const { height, handle } = useListHeight();
  const library = useLibrary();
  // Layers whose objects are listed; the selected layer and the selected object's layer open by themselves.
  const [expanded, setExpanded] = useState<Set<LayerId>>(() => new Set());
  const objectLayer = selectedObject === null ? undefined : mirror.objectLayer(selectedObject)?.id;
  useEffect(() => {
    const add = [selected, objectLayer].filter((id): id is LayerId => id !== undefined);
    setExpanded((cur) => (add.every((id) => cur.has(id)) ? cur : new Set([...cur, ...add])));
  }, [selected, objectLayer]);
  const toggle = (id: LayerId) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Dragging an object row (pointer events; design/hierarchy.md).
  const press = useRef<{ id: ObjectId; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: ObjectId; drop: ObjectDrop | null } | null>(null);
  // The click that ends a drag must not also select.
  const dragged = useRef(false);

  const dropAt = (x: number, y: number, id: ObjectId): ObjectDrop | null => {
    const el = document.elementFromPoint(x, y);
    const row = el?.closest<HTMLElement>("[data-object]");
    if (row) {
      const object = Number(row.dataset.object);
      if (object === id) return null;
      const r = row.getBoundingClientRect();
      return { layer: Number(row.dataset.layer), object, above: y < r.top + r.height / 2 };
    }
    const card = el?.closest<HTMLElement>("[data-layer-card]");
    return card ? { layer: Number(card.dataset.layerCard), object: null } : null;
  };

  /** The move a drop means, or null if it changes nothing. Lists show the top object first. */
  const moveFor = (id: ObjectId, drop: ObjectDrop): Command | null => {
    const src = mirror.objectLayer(id);
    const dst = mirror.layer(drop.layer);
    if (!src || !dst) return null;
    const from = src.objects.findIndex((o) => o.id === id);
    const same = src.id === dst.id;
    let to = dst.objects.length;
    if (drop.object !== null) {
      const t = dst.objects.findIndex((o) => o.id === drop.object);
      // Above a row = drawn over it = after it in the list.
      to = drop.above ? t + 1 : t;
    }
    if (same && from < to) to--;
    return same && from === to ? null : { type: "MoveObject", from_layer: src.id, from, to_layer: dst.id, to };
  };

  const onObjectPress = (id: ObjectId, e: PointerEvent) => {
    press.current = { id, x: e.clientX, y: e.clientY };
    dragged.current = false;
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (!drag && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
    // Capture only once it is a drag, so plain clicks still reach the row.
    if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
    dragged.current = true;
    setDrag({ id: p.id, drop: dropAt(e.clientX, e.clientY, p.id) });
  };

  const onPointerUp = () => {
    const p = press.current;
    press.current = null;
    if (!drag || !p) return;
    setDrag(null);
    const cmd = drag.drop && moveFor(p.id, drag.drop);
    if (cmd) run(api.apply(cmd));
  };
  // Order shown between a drop and Rust's `ReorderLayer` echo, so the card doesn't snap back.
  const [pending, setPending] = useState<LayerId[] | null>(null);
  useEffect(() => setPending(null), [layers]);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const top = [...layers].reverse();
  const shown = pending ? pending.map((id) => top.find((l) => l.id === id)!) : top;
  const index = layers.findIndex((l) => l.id === selected);
  const active = layers[index];
  const last = layers.length - 1;

  /** Sends the previewed opacity as one undoable EditLayer; its echo replaces the preview. */
  const commitOpacity = () => {
    if (!active) return;
    const cur = { name: active.name, opacity: active.opacity };
    run(api.apply({ type: "EditLayer", layer: active.id, old: cur, new: cur }));
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = top.findIndex((l) => l.id === active.id);
    const to = top.findIndex((l) => l.id === over.id);
    setPending(arrayMove(top, from, to).map((l) => l.id));
    run(
      api.apply({ type: "ReorderLayer", from: last - from, to: last - to }).catch((e) => {
        setPending(null);
        throw e;
      }),
    );
  };

  return (
    <section onPointerMove={onPointerMove} onPointerUp={onPointerUp} className={drag ? "dragging-object" : undefined}>
      <h2>
        <button className="collapse" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          Layers
        </button>
      </h2>
      {open && (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={onDragEnd}
          >
            <SortableContext items={shown.map((l) => l.id)} strategy={verticalListSortingStrategy}>
              <ul className="layers" role="listbox" aria-label="Layers" style={{ height }}>
                {shown.map((l, i) => (
                  <LayerRow
                    key={l.id}
                    mirror={mirror}
                    layer={l}
                    selected={l.id === selected}
                    onSelect={() => onSelect(l.id)}
                    onStep={(d) => shown[i + d] && onSelect(shown[i + d].id)}
                    selectedObject={selectedObject}
                    onSelectObject={(id) => dragged.current || onSelectObject(id)}
                    open={expanded.has(l.id)}
                    onToggleOpen={() => toggle(l.id)}
                    onObjectPress={onObjectPress}
                    drop={drag?.drop ?? null}
                    dragging={drag?.id ?? null}
                    library={library}
                    run={run}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <div className="row">
            <button
              className="add"
              onClick={() =>
                run(
                  api.apply({
                    type: "AddLayer",
                    index: index + 1,
                    layer: {
                      id: 0,
                      name: `Layer ${layers.length + 1}`,
                      visible: true,
                      opacity: 1,
                      gm_only: false,
                      locked: false,
                      terrains: [],
                      tiles: [],
                      objects: [],
                    },
                  }),
                )
              }
            >
              <Plus size={14} /> Add
            </button>
            <button
              className="remove"
              title={active?.locked ? "Locked layers can't be removed" : undefined}
              disabled={!active || active.locked || layers.length < 2}
              onClick={() => run(api.apply({ type: "RemoveLayer", index, layer: layerMeta(active) }))}
            >
              <Minus size={14} /> Remove
            </button>
            {active && (
              <label className="opacity" title={`Opacity of ${active.name}`}>
                <span className="prop">Opacity</span>
                {/* Moves preview live; release commits one undoable EditLayer. */}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(active.opacity * 100)}
                  onChange={(e) => mirror.preview(active.id, { opacity: Number(e.target.value) / 100 })}
                  onPointerUp={commitOpacity}
                  onKeyUp={commitOpacity}
                />
                <span>{Math.round(active.opacity * 100)}%</span>
              </label>
            )}
          </div>
          <div className="resize-bar" role="separator" aria-orientation="horizontal" title="Drag to resize the layers list" {...handle} />
        </>
      )}
    </section>
  );
}
