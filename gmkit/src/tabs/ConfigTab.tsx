import { useEffect, useRef, useState } from "react";
import { Dices } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { MapSettings } from "../map/types";
import { TimeArc, skyAt } from "./TimeArc";

interface Props {
  mirror: MapMirror;
  run(p: Promise<unknown>): void;
}

/**
 * Map-wide settings: name, seed, noise strength, time of day, ambient light (design/map-settings.md).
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
  // The time sets ambient like a preset; ambient stays editable by hand after.
  const atTime = (time: number): MapSettings => ({ ...settings, time, ...skyAt(time) });
  const reroll = () => commit({ ...settings, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  const noise = Math.round(settings.variation * 100);
  const ambient = Math.round(settings.ambient_level * 100);
  const hex = `#${settings.ambient.toString(16).padStart(6, "0")}`;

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
        <div title="Time of day: sets the ambient color and level below. Drag the sun, click a marker, or use the arrow keys.">
          <TimeArc time={settings.time} onPreview={(t) => preview(atTime(t))} onCommit={(t) => commit(atTime(t))} />
        </div>
        <label className="field" title="Ambient light where no light reaches; fine-tunes what the time of day set. White at 100% turns the light pass off">
          <span className="prop">Ambient</span>
          <input
            type="color"
            value={hex}
            onChange={(e) => preview({ ...settings, ambient: parseInt(e.target.value.slice(1), 16) })}
            onBlur={() => commit(mirror.settings)}
          />
          <input
            type="range"
            min={0}
            max={100}
            value={ambient}
            onChange={(e) => preview({ ...settings, ambient_level: Number(e.target.value) / 100 })}
            onPointerUp={() => commit(mirror.settings)}
            onKeyUp={() => commit(mirror.settings)}
          />
          <span className="value">{ambient}%</span>
        </label>
      </section>
    </div>
  );
}
