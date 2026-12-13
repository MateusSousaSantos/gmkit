import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../map/api";
import { CheckButton } from "../CheckButton";
import type { MapMirror } from "../map/mirror";
import type { LightAnim, LightId } from "../map/types";
import type { LightDraft } from "../canvas/MapCanvas";

export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** Settings of a light dropped onto the map; change them once it is placed. */
export const DEFAULT_LIGHT: LightDraft = { bright: 4, dim: 8, color: 0xffb060, anim: "None", shadows: true, hidden: false, on: true };

interface Props {
  mirror: MapMirror;
  /** The light card was grabbed: it follows the pointer until dropped on the map. */
  onStartPlace(): void;
  selected: LightId | null;
  onSelect(id: LightId | null): void;
  run(p: Promise<unknown>): void;
}

/**
 * Lights section (design/lighting.md): a light card to drag onto the map, and the settings
 * of the selected light. With no light selected only the card shows.
 */
export function LightsTab({ mirror, onStartPlace, selected, onSelect, run }: Props) {
  return (
    <section className="lights">
      <h2>Lights</h2>
      <div
        className="light-card"
        style={{ "--light-color": hex(DEFAULT_LIGHT.color) } as CSSProperties}
        title="Drag onto the map to place this light on the selected layer"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault(); // no text selection while dragging
          onStartPlace();
        }}
      >
        <span className="dot" />
        Drag onto the map
      </div>
      {selected !== null && <SelectedLight key={selected} mirror={mirror} id={selected} onSelect={onSelect} run={run} />}
    </section>
  );
}

/** Edits a placed light: previews in the mirror, commits one undoable `EditLight`. */
function SelectedLight({ mirror, id, onSelect, run }: { mirror: MapMirror; id: LightId; onSelect(id: LightId | null): void; run(p: Promise<unknown>): void }) {
  const [light, setLight] = useState(() => mirror.light(id));
  // Last value Rust accepted; a rejected edit puts the preview back to it.
  const committed = useRef(light);

  useEffect(
    () =>
      mirror.subscribe({
        light: () => {
          const l = mirror.light(id);
          setLight(l && { ...l });
          if (!l) onSelect(null);
        },
        applied: () => (committed.current = mirror.light(id)),
      }),
    [mirror, id, onSelect],
  );

  const layer = mirror.lightLayer(id);
  if (!light || !layer) return null;
  const commit = (next: LightDraft | null) => {
    const old = committed.current;
    if (!old) return;
    if (!next) onSelect(null);
    run(
      api.apply({ type: "EditLight", layer: layer.id, old, new: next && { ...old, ...next } }).catch((e) => {
        mirror.setLight(layer.id, id, old);
        throw e;
      }),
    );
  };

  return (
    <>
      <div className="selected-head">
        <span className="tag">
          Light {id} on {layer.name}
        </span>
        <button className="remove" title="Delete light (Del)" disabled={layer.locked} onClick={() => commit(null)}>
          <Trash2 size={14} />
        </button>
      </div>
      <LightFields value={light} onPreview={(next) => mirror.setLight(layer.id, id, { ...light, ...next })} onCommit={commit} disabled={layer.locked} />
    </>
  );
}

interface FieldsProps {
  value: LightDraft;
  /** While a slider or the color moves. */
  onPreview(next: LightDraft): void;
  /** On release, or for one-step changes. */
  onCommit(next: LightDraft): void;
  disabled?: boolean;
}

function LightFields({ value: light, onPreview, onCommit, disabled }: FieldsProps) {
  // What a slider's or the color's release commits: the last previewed value.
  const latest = useRef(light);
  latest.current = light;
  const commitLatest = () => onCommit(latest.current);

  const slider = (prop: "bright" | "dim", label: string) => (
    <label className="field">
      <span className="prop">{label}</span>
      <input
        type="range"
        min={0}
        max={30}
        step={0.5}
        value={light[prop]}
        onChange={(e) => {
          const r = Number(e.target.value);
          // Bright pushes dim out and dim pulls bright in, so 0 ≤ bright ≤ dim holds.
          onPreview(prop === "bright" ? { ...light, bright: r, dim: Math.max(light.dim, r) } : { ...light, dim: r, bright: Math.min(light.bright, r) });
        }}
        onPointerUp={commitLatest}
        onKeyUp={commitLatest}
      />
      <span className="value">{Math.round(light[prop] * 10) / 10}</span>
    </label>
  );

  return (
    <fieldset className="light-fields" disabled={disabled}>
      {slider("bright", "Bright")}
      {slider("dim", "Dim")}
      <label className="field">
        <span className="prop">Color</span>
        <input type="color" value={hex(light.color)} onChange={(e) => onPreview({ ...light, color: parseInt(e.target.value.slice(1), 16) })} onBlur={commitLatest} />
        <span className="prop">Anim</span>
        <select value={light.anim} onChange={(e) => onCommit({ ...light, anim: e.target.value as LightAnim })}>
          <option>None</option>
          <option>Flicker</option>
          <option>Pulse</option>
        </select>
      </label>
      <div className="checks">
        <CheckButton label="Casts shadows" title="Off: a glow that ignores walls" checked={light.shadows} onChange={(shadows) => onCommit({ ...light, shadows })} />
        <CheckButton label="Hidden" title="GM only: players never see this light" checked={light.hidden} onChange={(hidden) => onCommit({ ...light, hidden })} />
        <CheckButton label="On" title="Switch off without deleting" checked={light.on} onChange={(on) => onCommit({ ...light, on })} />
      </div>
    </fieldset>
  );
}
