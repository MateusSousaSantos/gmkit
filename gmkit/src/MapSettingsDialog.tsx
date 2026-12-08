import { useEffect, useRef, useState } from "react";
import { Dices, X } from "lucide-react";
import { api } from "./map/api";
import type { MapMirror } from "./map/mirror";
import type { MapSettings } from "./map/types";

/** Name, ambient color, ambient level (design/lighting.md). */
const AMBIENT_PRESETS: [string, number, number][] = [
  ["Day", 0xffffff, 1],
  ["Dusk", 0xffb88a, 0.6],
  ["Night", 0x6878b8, 0.3],
  ["Pitch black", 0x000000, 0],
];

interface Props {
  mirror: MapMirror;
  run(p: Promise<unknown>): void;
  onClose(): void;
}

/** Map-wide settings: name, seed, noise strength, ambient light (design/map-settings.md). */
export function MapSettingsDialog({ mirror, run, onClose }: Props) {
  const [settings, setSettings] = useState(mirror.settings);
  // Last value Rust accepted; a rejected edit puts the preview back to it.
  const committed = useRef(mirror.settings);

  useEffect(() => mirror.subscribe({ settings: () => setSettings(mirror.settings) }), [mirror]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !(e.target instanceof HTMLInputElement) && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
  const reroll = () => commit({ ...settings, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  const noise = Math.round(settings.variation * 100);
  const ambient = Math.round(settings.ambient_level * 100);
  const hex = `#${settings.ambient.toString(16).padStart(6, "0")}`;

  return (
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Map settings">
        <header>
          <h1>Map settings</h1>
          <button className="icon" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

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
          <div className="field" title="Ambient light: how bright the map is where no light reaches">
            <span className="prop">Preset</span>
            {AMBIENT_PRESETS.map(([name, color, level]) => (
              <button
                key={name}
                className={settings.ambient === color && settings.ambient_level === level ? "on" : ""}
                onClick={() => commit({ ...settings, ambient: color, ambient_level: level })}
              >
                {name}
              </button>
            ))}
          </div>
          <label className="field" title="Ambient color and level; Day (white, 100%) turns the light pass off">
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
    </div>
  );
}
