import { useEffect, useRef, useState } from "react";
import { Dices } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { MapSettings } from "../map/types";
import { NorthDial } from "./NorthDial";
import { TimeArc, isNight, skyAt } from "./TimeArc";

interface Props {
  mirror: MapMirror;
  run(p: Promise<unknown>): void;
}

/**
 * Map-wide settings: name, seed, noise strength, time of day, sun and sky light (design/map-settings.md).
 * The sidebar's Config tab, so the map stays in view while settings change (design/editor-tools.md).
 */
export function ConfigTab({ mirror, run }: Props) {
  const [settings, setSettings] = useState(mirror.settings);
  // Last value Rust accepted; a rejected edit puts the preview back to it.
  const committed = useRef(mirror.settings);

  useEffect(
    () =>
      mirror.subscribe({
        settings: () => setSettings(mirror.settings),
        // A loaded map replaces the settings without a settings event; the tab mounts before the
        // first snapshot arrives, so without this it kept the blank defaults (name "", seed 0) and
        // sent them back in every EditMap, which Rust rejected (empty name).
        structure: () => {
          committed.current = mirror.settings;
          setSettings(mirror.settings);
        },
      }),
    [mirror],
  );

  const preview = (next: MapSettings) => mirror.previewSettings(next);
  const commit = (next: MapSettings) =>
    run(
      api.apply({ type: "EditMap", old: committed.current, new: next }).then(
        () => void (committed.current = mirror.settings),
        (e) => {
          mirror.previewSettings(committed.current);
          throw e;
        },
      ),
    );
  // The time moves the sun and sets sun and sky like a preset; both stay editable by hand after.
  const atTime = (time: number): MapSettings => ({ ...settings, time, ...skyAt(time) });
  const reroll = () => commit({ ...settings, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  const noise = Math.round(settings.variation * 100);
  const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
  // Color + level row for the sun and the sky.
  const lightRow = (label: string, title: string, color: "sun" | "ambient", lvl: "sun_level" | "ambient_level") => (
    <label className="field" title={title}>
      <span className="prop">{label}</span>
      <input
        type="color"
        value={hex(settings[color])}
        onChange={(e) => preview({ ...settings, [color]: parseInt(e.target.value.slice(1), 16) })}
        onBlur={() => commit(mirror.settings)}
      />
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(settings[lvl] * 100)}
        onChange={(e) => preview({ ...settings, [lvl]: Number(e.target.value) / 100 })}
        onPointerUp={() => commit(mirror.settings)}
        onKeyUp={() => commit(mirror.settings)}
      />
      <span className="value">{Math.round(settings[lvl] * 100)}%</span>
    </label>
  );

  return (
    <div className="dialog docked" aria-label="Map settings">
      <section>
        <h2>General</h2>
        <label className="field">
          <span className="prop">Name</span>
          <input
            key={settings.name}
            defaultValue={settings.name}
            onBlur={(e) => {
              if (e.target.value.trim()) commit({ ...settings, name: e.target.value });
              else e.target.value = settings.name;
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.value = settings.name;
              if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </label>
        <div className="field" title="Seeds the noise pattern and which variant each tile gets">
          <span className="prop">Seed</span>
          <code>{settings.seed}</code>
          <button onClick={reroll}>
            <Dices size={14} /> Reroll
          </button>
        </div>
      </section>

      <section>
        <h2>Tile variety</h2>
        <label className="field" title="Strength of the soft color patches on terrain layers">
          <span className="prop">Noise</span>
          {/* Moves preview live; release commits one undoable EditMap. */}
          <input
            type="range"
            min={0}
            max={100}
            value={noise}
            onChange={(e) => preview({ ...settings, variation: Number(e.target.value) / 100 })}
            onPointerUp={() => commit(mirror.settings)}
            onKeyUp={() => commit(mirror.settings)}
          />
          <span className="value">{noise}%</span>
        </label>
      </section>

      <section>
        <h2>Lighting</h2>
        <div title="Time of day: moves the sun (or moon) and sets its color and the sky's. Drag the sun, click a marker, or use the arrow keys.">
          <TimeArc time={settings.time} onPreview={(t) => preview(atTime(t))} onCommit={(t) => commit(atTime(t))} />
        </div>
        <div className="field" title="Turns the sun's path on this map: where noon shadows point. Drag (Shift: 1° steps) or use the arrow keys">
          <span className="prop">North</span>
          <NorthDial north={settings.north} onPreview={(north) => preview({ ...settings, north })} onCommit={(north) => commit({ ...settings, north })} />
          <span className="value">{Math.round(settings.north)}°</span>
        </div>
        {lightRow(isNight(settings.time) ? "Moon" : "Sun", "Light from the sun or moon; walls shadow it. Fine-tunes what the time of day set", "sun", "sun_level")}
        {lightRow("Sky", "Light in shadows and wherever the sun doesn't reach. White at 100% turns the light pass off", "ambient", "ambient_level")}
      </section>
    </div>
  );
}
