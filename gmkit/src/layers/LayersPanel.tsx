import { useEffect, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { ChevronDown, ChevronRight, Minus, Plus } from "lucide-react";
import { LayerRow } from "./LayerRow";
import { api } from "../map/api";
import { layerMeta } from "../map/mirror";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type { LayerId, LightId } from "../map/types";

interface Props {
  mirror: MapMirror;
  layers: LayerMirror[];
  selected: LayerId;
  onSelect(id: LayerId): void;
  selectedLight: LightId | null;
  /** A light row under a layer was clicked. */
  onSelectLight(id: LightId): void;
  /** Runs a Rust call and reports its error. */
  run(p: Promise<unknown>): void;
}

/** Layer cards, top layer first. Drag a grip to reorder (design/layers-ui.md). */
export function LayersPanel({ mirror, layers, selected, onSelect, selectedLight, onSelectLight, run }: Props) {
  const [open, setOpen] = useState(true);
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
    <section>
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
              <ul className="layers" role="listbox" aria-label="Layers">
                {shown.map((l, i) => (
                  <LayerRow
                    key={l.id}
                    mirror={mirror}
                    layer={l}
                    selected={l.id === selected}
                    onSelect={() => onSelect(l.id)}
                    onStep={(d) => shown[i + d] && onSelect(shown[i + d].id)}
                    selectedLight={selectedLight}
                    onSelectLight={onSelectLight}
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
                      lights: [],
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
          </div>
        </>
      )}
    </section>
  );
}
