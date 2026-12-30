import { useEffect, useRef, useState } from "react";
import { Layers, Plus, Trash2, X } from "lucide-react";
import { api } from "../map/api";
import { CheckButton } from "../CheckButton";
import { objectName } from "../map/mirror";
import type { MapMirror } from "../map/mirror";
import type { EffectRecipe, LibraryEntry, LibraryId, LightAnim, MapObject, ObjLight, ObjParticles, ObjectId } from "../map/types";
import { DEFAULT_LIGHT, hex } from "./LightsTab";
import { PropThumb, PropVariantsDialog } from "./PropsTab";
import { effectEntries, particlesFor } from "./EffectsTab";

interface Props {
  mirror: MapMirror;
  id: ObjectId;
  /** Hides what adds or removes: Delete, and Add and Remove of the light and the effect (design/prepare.md). */
  fixed?: boolean;
  onSelect(id: ObjectId | null): void;
  run(p: Promise<unknown>): void;
}

/** Library entries, loaded once for prop names. */
export function useLibrary() {
  const [entries, setEntries] = useState<Record<LibraryId, LibraryEntry>>({});
  useEffect(() => void api.library().then(setEntries), []);
  return entries;
}

const round = (v: number, step = 100) => Math.round(v * step) / step;

/**
 * The selected object (design/hierarchy.md): name, transform, sprite, light and particle parts.
 * Shown in the options window, or in the Lights and Effects tabs for a bare light or effect. Edits preview in the mirror and commit one undoable
 * `EditObject`; a rejected edit puts the last accepted value back.
 */
export function ObjectInspector({ mirror, id, fixed, onSelect, run }: Props) {
  const [object, setObject] = useState(() => mirror.object(id));
  const committed = useRef(object);
  const [looks, setLooks] = useState(false);
  const library = useLibrary();

  useEffect(
    () =>
      mirror.subscribe({
        object: () => {
          const o = mirror.object(id);
          setObject(o && { ...o });
          if (!o) onSelect(null);
        },
        applied: () => (committed.current = mirror.object(id)),
      }),
    [mirror, id, onSelect],
  );

  const layer = mirror.objectLayer(id);
  if (!object || !layer) return null;
  const locked = layer.locked;
  const prop = object.sprite ? library[object.sprite] : undefined;
  /** Other looks of the same prop, including this one (design/hierarchy.md). */
  const siblings = (prop?.variant_of && library[prop.variant_of]?.prop_variants) || [];
  const effects = effectEntries(library);

  const preview = (next: MapObject) => mirror.setObject(layer.id, id, next);
  const commit = (next: MapObject | null) => {
    const old = committed.current;
    if (!old) return;
    if (!next) onSelect(null);
    run(
      api.apply({ type: "EditObject", layer: layer.id, index: 0, old, new: next }).catch((e) => {
        mirror.setObject(layer.id, id, old);
        throw e;
      }),
    );
  };
  const change = (props: Partial<MapObject>) => commit({ ...object, ...props });

  return (
    <div className="inspector">
      <div className="selected-head">
        <input
          key={object.name ?? ""}
          className="rename"
          defaultValue={object.name ?? ""}
          placeholder={objectName({ ...object, name: null }, prop?.name, object.particles ? library[object.particles.effect]?.name : undefined)}
          title="Name in the layers list"
          disabled={locked}
          onBlur={(e) => e.target.value.trim() !== (object.name ?? "") && change({ name: e.target.value.trim() || null })}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.value = object.name ?? "";
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
        <span className="tag">on {layer.name}</span>
        {!fixed && (
          <button className="remove" title="Delete (Del)" disabled={locked} onClick={() => commit(null)}>
            <Trash2 size={14} />
          </button>
        )}
      </div>

      {/* Position, turn and scale are edited on the map; this only reports them. */}
      <p className="readout">
        {round(object.pos[0], 10)}, {round(object.pos[1], 10)}
        {object.sprite && (
          <>
            {" · "}
            {round(object.rotation, 1)}°{" · "}×{round(object.scale)}
          </>
        )}
      </p>
      <div className="checks">
        <CheckButton label="Hidden" title="GM only: players never see it" checked={object.hidden} disabled={locked} onChange={(hidden) => change({ hidden })} />
      </div>

      {object.sprite && (
        <>
          <h3>Sprite</h3>
          {siblings.length > 0 && prop?.variant_of ? (
            <button className="look-button" title="Choose another look" disabled={locked} onClick={() => setLooks(true)}>
              <PropThumb id={object.sprite} entry={prop} />
              <span>
                {prop.name}
                <span className="tag"> · {prop.variant}</span>
              </span>
              <Layers size={14} />
            </button>
          ) : (
            <p className="note">{prop?.name ?? object.sprite}</p>
          )}
          <div className="checks">
            <CheckButton
              label="Blocks light"
              title="Its outline stops light, so it casts a shadow"
              checked={object.blocks_light}
              disabled={locked}
              onChange={(blocks_light) => change({ blocks_light })}
            />
          </div>
          {looks && prop?.variant_of && library[prop.variant_of] && (
            <PropVariantsDialog
              prop={library[prop.variant_of]}
              library={library}
              selected={object.sprite}
              onPick={(sprite) => {
                setLooks(false);
                if (sprite !== object.sprite) change({ sprite });
              }}
              onClose={() => setLooks(false)}
            />
          )}
        </>
      )}

      {(object.light || !fixed) && <div className="section-head">
        <h3>Light</h3>
        {fixed ? null : object.light && object.sprite ? (
          <button className="icon labelled" title="Remove the light; the prop stays" disabled={locked} onClick={() => change({ light: null })}>
            <X size={14} /> Remove
          </button>
        ) : (
          !object.light && (
            <button className="icon labelled" title="Make this prop emit light" disabled={locked} onClick={() => change({ light: DEFAULT_LIGHT })}>
              <Plus size={14} /> Add light
            </button>
          )
        )}
      </div>}
      {object.light && (
        <LightFields
          value={object.light}
          prop={!!object.sprite}
          onPreview={(light) => preview({ ...object, light })}
          onCommit={(light) => commit({ ...object, light })}
          disabled={locked}
        />
      )}

      {(object.particles || !fixed) && <div className="section-head">
        <h3>Particles</h3>
        {fixed ? null : object.particles && (object.sprite || object.light) ? (
          <button className="icon labelled" title="Remove the effect; the rest stays" disabled={locked} onClick={() => change({ particles: null })}>
            <X size={14} /> Remove
          </button>
        ) : (
          !object.particles && (
            <button
              className="icon labelled"
              title="Give this object a particle effect"
              disabled={locked || effects.length === 0}
              onClick={() => {
                const [fxId, fx] = effects.find(([e]) => e.endsWith("/smoke")) ?? effects[0];
                change({ particles: particlesFor(fxId, fx.effect) });
              }}
            >
              <Plus size={14} /> Add effect
            </button>
          )
        )}
      </div>}
      {object.particles && (
        <ParticleFields
          value={object.particles}
          effects={effects}
          offset={!!(object.sprite || object.light)}
          onPreview={(particles) => preview({ ...object, particles })}
          onCommit={(particles) => commit({ ...object, particles })}
          disabled={locked}
        />
      )}
    </div>
  );
}

interface FieldsProps {
  value: ObjLight;
  /** The light belongs to a prop: its offset from the prop can be edited. */
  prop: boolean;
  /** While a slider or the color moves. */
  onPreview(next: ObjLight): void;
  /** On release, or for one-step changes. */
  onCommit(next: ObjLight): void;
  disabled?: boolean;
}

export function LightFields({ value: light, prop, onPreview, onCommit, disabled }: FieldsProps) {
  // What a slider's or the color's release commits: the last previewed value.
  const latest = useRef(light);
  latest.current = light;
  const commitLatest = () => onCommit(latest.current);

  const slider = (key: "bright" | "dim", label: string) => (
    <label className="field">
      <span className="prop">{label}</span>
      <input
        type="range"
        min={0}
        max={30}
        step={0.5}
        value={light[key]}
        onChange={(e) => {
          const r = Number(e.target.value);
          // Bright pushes dim out and dim pulls bright in, so 0 ≤ bright ≤ dim holds.
          onPreview(key === "bright" ? { ...light, bright: r, dim: Math.max(light.dim, r) } : { ...light, dim: r, bright: Math.min(light.bright, r) });
        }}
        onPointerUp={commitLatest}
        onKeyUp={commitLatest}
      />
      <span className="value">{round(light[key], 10)}</span>
    </label>
  );

  const offset = (axis: 0 | 1, label: string) => (
    <label className="field" title="From the prop's center, in tiles (before its turn and scale)">
      <span className="prop">{label}</span>
      <input
        type="number"
        step={0.125}
        value={round(light.offset[axis], 1000)}
        onChange={(e) => {
          if (e.target.value === "" || !Number.isFinite(e.target.valueAsNumber)) return;
          const o: [number, number] = [...light.offset];
          o[axis] = e.target.valueAsNumber;
          onPreview({ ...light, offset: o });
        }}
        onBlur={commitLatest}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </label>
  );

  return (
    <fieldset className="light-fields" disabled={disabled}>
      {slider("bright", "Bright")}
      {slider("dim", "Dim")}
      <label className="field" title="How strong the light is">
        <span className="prop">Intensity</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(light.intensity * 100)}
          onChange={(e) => onPreview({ ...light, intensity: Number(e.target.value) / 100 })}
          onPointerUp={commitLatest}
          onKeyUp={commitLatest}
        />
        <span className="value">{Math.round(light.intensity * 100)}%</span>
      </label>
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
      {prop && (
        <div className="row">
          {offset(0, "Offset X")}
          {offset(1, "Y")}
        </div>
      )}
      <div className="checks">
        <CheckButton label="Casts shadows" title="Off: a glow that ignores walls" checked={light.shadows} onChange={(shadows) => onCommit({ ...light, shadows })} />
        <CheckButton label="On" title="Switch off without deleting" checked={light.on} onChange={(on) => onCommit({ ...light, on })} />
      </div>
    </fieldset>
  );
}

interface ParticleProps {
  value: ObjParticles;
  effects: [LibraryId, LibraryEntry & { effect: EffectRecipe }][];
  /** The effect shares its object with a sprite or light: its offset can be edited. */
  offset: boolean;
  onPreview(next: ObjParticles): void;
  onCommit(next: ObjParticles): void;
  disabled?: boolean;
}

/** Effect, radius, density, tint (tintable presets only), offset and on (design/particles.md). */
export function ParticleFields({ value: fx, effects, offset, onPreview, onCommit, disabled }: ParticleProps) {
  const latest = useRef(fx);
  latest.current = fx;
  const commitLatest = () => onCommit(latest.current);
  const recipe = effects.find(([id]) => id === fx.effect)?.[1].effect;

  const coord = (axis: 0 | 1, label: string) => (
    <label className="field" title="From the object's center, in tiles (before its turn and scale)">
      <span className="prop">{label}</span>
      <input
        type="number"
        step={0.125}
        value={round(fx.offset[axis], 1000)}
        onChange={(e) => {
          if (e.target.value === "" || !Number.isFinite(e.target.valueAsNumber)) return;
          const o: [number, number] = [...fx.offset];
          o[axis] = e.target.valueAsNumber;
          onPreview({ ...fx, offset: o });
        }}
        onBlur={commitLatest}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </label>
  );

  return (
    <fieldset className="light-fields" disabled={disabled}>
      <label className="field">
        <span className="prop">Effect</span>
        <select
          value={fx.effect}
          onChange={(e) => {
            // A new effect keeps radius and density; a tint is kept only if the new one allows it.
            const next = effects.find(([id]) => id === e.target.value)?.[1].effect;
            onCommit({ ...fx, effect: e.target.value, tint: next?.tintable ? fx.tint : null });
          }}
        >
          {!recipe && <option value={fx.effect}>{fx.effect}</option>}
          {effects.map(([id, e]) => (
            <option key={id} value={id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field" title="Where particles are born, in tiles; 0 = a point. Drag its ring on the map too.">
        <span className="prop">Radius</span>
        <input type="range" min={0} max={20} step={0.5} value={fx.radius} onChange={(e) => onPreview({ ...fx, radius: Number(e.target.value) })} onPointerUp={commitLatest} onKeyUp={commitLatest} />
        <span className="value">{round(fx.radius, 10)}</span>
      </label>
      <label className="field" title="How many particles">
        <span className="prop">Density</span>
        <input type="range" min={0} max={100} step={5} value={Math.round(fx.density * 100)} onChange={(e) => onPreview({ ...fx, density: Number(e.target.value) / 100 })} onPointerUp={commitLatest} onKeyUp={commitLatest} />
        <span className="value">{Math.round(fx.density * 100)}%</span>
      </label>
      {recipe?.tintable && (
        <label className="field" title="Recolor the effect">
          <span className="prop">Tint</span>
          <input type="color" value={hex(fx.tint ?? 0xffffff)} onChange={(e) => onPreview({ ...fx, tint: parseInt(e.target.value.slice(1), 16) })} onBlur={commitLatest} />
          {fx.tint !== null && (
            <button className="icon labelled" title="Back to the effect's own colors" onClick={() => onCommit({ ...fx, tint: null })}>
              <X size={14} /> Reset
            </button>
          )}
        </label>
      )}
      {offset && (
        <div className="row">
          {coord(0, "Offset X")}
          {coord(1, "Y")}
        </div>
      )}
      <div className="checks">
        <CheckButton label="On" title="Switch off without deleting" checked={fx.on} onChange={(on) => onCommit({ ...fx, on })} />
      </div>
    </fieldset>
  );
}
