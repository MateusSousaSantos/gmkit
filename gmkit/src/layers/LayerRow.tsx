import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Eye, EyeOff, GripVertical, Lock, LockOpen, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type { LayerProps, LightId } from "../map/types";
import { hex } from "../tabs/LightsTab";
import type { CSSProperties } from "react";

interface Props {
  mirror: MapMirror;
  layer: LayerMirror;
  selected: boolean;
  onSelect(): void;
  /** Select the card `delta` rows away (↑ = -1). */
  onStep(delta: -1 | 1): void;
  selectedLight: LightId | null;
  onSelectLight(id: LightId): void;
  run(p: Promise<unknown>): void;
}

/** One layer card. Selected cards expand to show opacity. */
export function LayerRow({ mirror, layer: l, selected, onSelect, onStep, selectedLight, onSelectLight, run }: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: l.id,
    disabled: l.locked,
  });
  const [renaming, setRenaming] = useState(false);
  const card = useRef<HTMLLIElement>(null);

  // Keep keyboard focus on the selected card when ↑/↓ moves the selection.
  useEffect(() => {
    if (selected && card.current?.parentElement?.contains(document.activeElement)) card.current.focus();
  }, [selected]);

  const edit = (props: Partial<LayerProps>) => {
    const cur = { name: l.name, opacity: l.opacity };
    run(api.apply({ type: "EditLayer", layer: l.id, old: cur, new: { ...cur, ...props } }));
  };
  const setView = (view: { visible?: boolean; locked?: boolean }) =>
    run(api.setLayerView({ layer: l.id, visible: l.visible, locked: l.locked, ...view }));
  const toggleLock = () => setView({ locked: !l.locked });
  const toggleVisible = () => setView({ visible: !l.visible });
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // keys inside the grip, slider or rename input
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
      className={`layer${selected ? " on" : ""}${isDragging ? " dragging" : ""}`}
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <div className="layer-head">
        <button
          className="icon grip"
          title={l.locked ? "Locked layers can't be moved" : "Drag to reorder (Space, then ↑/↓)"}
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
              if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
            }}
          />
        ) : (
          <span className="name" title="Double-click or F2 to rename" onDoubleClick={() => setRenaming(true)}>
            {l.name}
          </span>
        )}
        <button className={`icon toggle${l.locked ? " shown" : ""}`} title="Lock (L)" onClick={stop(toggleLock)}>
          {l.locked ? <Lock size={14} /> : <LockOpen size={14} />}
        </button>
        <button className={`icon toggle${l.visible ? "" : " shown"}`} title="Visible (H)" onClick={stop(toggleVisible)}>
          {l.visible ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      {selected && (
        <label className="opacity" onClick={(e) => e.stopPropagation()}>
          <span className="prop">Opacity</span>
          {/* Moves preview live; release commits one undoable EditLayer. */}
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(l.opacity * 100)}
            onChange={(e) => mirror.preview(l.id, { opacity: Number(e.target.value) / 100 })}
            onPointerUp={() => edit({})}
            onKeyUp={() => edit({})}
          />
          <span>{Math.round(l.opacity * 100)}%</span>
        </label>
      )}
      {l.lights.length > 0 && (
        <ul className="layer-lights" aria-label={`Lights on ${l.name}`}>
          {l.lights.map((light) => (
            <li
              key={light.id}
              className={`light-row${light.id === selectedLight ? " on" : ""}${light.on ? "" : " off"}`}
              style={{ "--light-color": hex(light.color) } as CSSProperties}
              title={light.hidden ? "Hidden from players" : undefined}
              onClick={(e) => {
                e.stopPropagation();
                onSelectLight(light.id);
              }}
            >
              <span className="dot" />
              Light {light.id}
              {light.hidden && <EyeOff size={12} />}
              <span className="radius">
                {Math.round(light.bright * 10) / 10}/{Math.round(light.dim * 10) / 10}
              </span>
              <button
                className="icon delete"
                title={l.locked ? "Locked layers can't be changed" : "Delete light"}
                disabled={l.locked}
                onClick={stop(() => run(api.apply({ type: "EditLight", layer: l.id, old: light, new: null })))}
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
