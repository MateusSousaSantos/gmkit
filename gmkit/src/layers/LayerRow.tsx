import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  LockOpen,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../map/api";
import { objectName } from "../map/mirror";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type {
  LayerId,
  LayerProps,
  LibraryEntry,
  LibraryId,
  MapObject,
  ObjectId,
} from "../map/types";
import { hex } from "../tabs/LightsTab";
import { useImageUrl } from "../tabs/PropsTab";
import type { CSSProperties, PointerEvent } from "react";

/** Where a dragged object row would land: above or below a row, or on top of a layer. */
export type ObjectDrop =
  | { layer: LayerId; object: ObjectId; above: boolean }
  | { layer: LayerId; object: null };

interface Props {
  mirror: MapMirror;
  layer: LayerMirror;
  selected: boolean;
  onSelect(): void;
  /** Select the card `delta` rows away (↑ = -1). */
  onStep(delta: -1 | 1): void;
  selectedObject: ObjectId | null;
  onSelectObject(id: ObjectId): void;
  /** Objects listed under the card (design/hierarchy.md). */
  open: boolean;
  onToggleOpen(): void;
  /** A press on an object row, which may become a drag. */
  onObjectPress(id: ObjectId, e: PointerEvent): void;
  /** The current drop target while an object row is dragged. */
  drop: ObjectDrop | null;
  dragging: ObjectId | null;
  library: Record<LibraryId, LibraryEntry>;
  run(p: Promise<unknown>): void;
}

/** One layer card, always one line; opacity lives in the panel footer (design/layers-ui.md). */
export function LayerRow(props: Props) {
  const {
    layer: l,
    selected,
    onSelect,
    onStep,
    open,
    onToggleOpen,
    run,
  } = props;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: l.id,
    disabled: l.locked,
  });
  const [renaming, setRenaming] = useState(false);
  const card = useRef<HTMLLIElement>(null);

  // Keep keyboard focus on the selected card when ↑/↓ moves the selection.
  useEffect(() => {
    if (
      selected &&
      card.current?.parentElement?.contains(document.activeElement)
    )
      card.current.focus();
  }, [selected]);

  const edit = (props: Partial<LayerProps>) => {
    const cur = { name: l.name, opacity: l.opacity };
    run(
      api.apply({
        type: "EditLayer",
        layer: l.id,
        old: cur,
        new: { ...cur, ...props },
      }),
    );
  };
  const setView = (view: { visible?: boolean; locked?: boolean }) =>
    run(
      api.setLayerView({
        layer: l.id,
        visible: l.visible,
        locked: l.locked,
        ...view,
      }),
    );
  const toggleLock = () => setView({ locked: !l.locked });
  const toggleVisible = () => setView({ visible: !l.visible });
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // keys inside the grip or rename input
    if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return; // Shift+L etc. are app shortcuts
    const actions: Record<string, () => void> = {
      ArrowUp: () => onStep(-1),
      ArrowDown: () => onStep(1),
      F2: () => setRenaming(true),
      l: toggleLock,
      h: toggleVisible,
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };

  return (
    <li
      ref={(el) => {
        setNodeRef(el);
        card.current = el;
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`layer${selected ? " on" : ""}${isDragging ? " dragging" : ""}${props.drop?.layer === l.id && props.drop.object === null ? " drop-into" : ""}`}
      data-layer-card={l.id}
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <div className="layer-head">
        {l.objects.length > 0 ? (
          <button
            className="icon chevron"
            title={open ? "Hide props and lights" : "Show props and lights"}
            onClick={stop(onToggleOpen)}
          >
            {open && l.objects.length ? (
              <ChevronDown size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
          </button>
        ) : null}
        <button
          className="icon grip"
          title={
            l.locked
              ? "Locked layers can't be moved"
              : "Drag to reorder (Space, then ↑/↓)"
          }
          {...attributes}
          {...listeners}
          disabled={l.locked}
        >
          <GripVertical size={14} />
        </button>
        {renaming ? (
          <input
            className="rename"
            autoFocus
            defaultValue={l.name}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => {
              setRenaming(false);
              if (e.target.value.trim()) edit({ name: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.value = l.name;
              if (e.key === "Escape" || e.key === "Enter")
                e.currentTarget.blur();
            }}
          />
        ) : (
          <span
            className="name"
            title="Double-click or F2 to rename"
            onDoubleClick={() => setRenaming(true)}
          >
            {l.name}
            {!open && l.objects.length > 0 && (
              <span className="count"> ({l.objects.length})</span>
            )}
          </span>
        )}
        <button
          className={`icon toggle${l.locked ? " shown" : ""}`}
          title="Lock (L)"
          onClick={stop(toggleLock)}
        >
          {l.locked ? <Lock size={14} /> : <LockOpen size={14} />}
        </button>
        <button
          className={`icon toggle${l.visible ? "" : " shown"}`}
          title="Visible (H)"
          onClick={stop(toggleVisible)}
        >
          {l.visible ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      {open && l.objects.length > 0 && (
        <ul
          className="layer-objects"
          aria-label={`Props and lights on ${l.name}`}
        >
          {/* Top of the list is drawn on top. */}
          {[...l.objects].reverse().map((o) => (
            <ObjectRow key={o.id} {...props} object={o} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** One prop or light under its layer: icon, name, light radii, delete. Drag it to reorder or move. */
function ObjectRow({
  object: o,
  layer: l,
  selectedObject,
  onSelectObject,
  onObjectPress,
  drop,
  dragging,
  library,
  run,
}: Props & { object: MapObject }) {
  const url = useImageUrl(o.sprite);
  const light = o.light;
  const target =
    drop?.object === o.id ? (drop.above ? " drop-above" : " drop-below") : "";
  return (
    <li
      className={`object-row${o.id === selectedObject ? " on" : ""}${light && !light.on ? " off" : ""}${o.id === dragging ? " dragging" : ""}${target}`}
      style={
        light
          ? ({ "--light-color": hex(light.color) } as CSSProperties)
          : undefined
      }
      data-object={o.id}
      data-layer={l.id}
      title={
        o.hidden
          ? "Hidden from players"
          : "Drag to reorder, or onto another layer to move it"
      }
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("button"))
          return;
        e.stopPropagation();
        onObjectPress(o.id, e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelectObject(o.id);
      }}
    >
      {o.sprite ? (
        <span
          className="thumb"
          style={{ backgroundImage: url && `url(${url})` }}
        />
      ) : light ? (
        <span className="dot" />
      ) : o.particles ? (
        <Sparkles size={12} className="fx-icon" />
      ) : (
        <Search size={12} className="fx-icon" />
      )}
      <span className="name">
        {objectName(
          o,
          o.sprite ? library[o.sprite]?.name : undefined,
          o.particles ? library[o.particles.effect]?.name : undefined,
        )}
      </span>
      {o.hidden && <EyeOff size={12} />}
      {light && (
        <span className="radius">
          {o.sprite && <span className="dot" />}
          {Math.round(light.bright * 10) / 10}/{Math.round(light.dim * 10) / 10}
        </span>
      )}
      <button
        className="icon delete"
        title={l.locked ? "Locked layers can't be changed" : "Delete"}
        disabled={l.locked}
        onClick={(e) => {
          e.stopPropagation();
          run(
            api.apply({
              type: "EditObject",
              layer: l.id,
              index: 0,
              old: o,
              new: null,
            }),
          );
        }}
      >
        <Trash2 size={12} />
      </button>
    </li>
  );
}
