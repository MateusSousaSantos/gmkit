import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Dices, RotateCcw } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { MapSettings, Precip, Weather } from "../map/types";
import { CheckButton } from "../CheckButton";
import { LooksSection } from "./LooksSection";
import { WindDial } from "./WindDial";
import { ShadowDial } from "./ShadowDial";
import { TimeBar, isNight, skyAt } from "./TimeBar";

interface Props {
  mirror: MapMirror;
  /** In Edit, without Looks; in Play, without what makes the map rather than the moment (design/play.md). */
  mode?: "edit" | "play";
  run(p: Promise<unknown>): void;
}

/**
 * Map-wide settings: name, seed, noise strength, time of day, sun and sky light (design/map-settings.md),
 * weather (design/weather.md).
 * The sidebar's Config tab, so the map stays in view while settings change (design/editor-tools.md).
 */
export function ConfigTab({ mirror, mode, run }: Props) {
  const [settings, setSettings] = useState(mirror.settings);
  const [colorsOpen, setColorsOpen] = useState(false);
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
  // The time moves the sun, and sets sun and sky colors until they were edited by hand.
  const atTime = (time: number): MapSettings => (settings.custom_sky ? { ...settings, time } : { ...settings, time, ...skyAt(time) });
  const resetSky = () => commit({ ...settings, custom_sky: false, ...skyAt(settings.time) });
  const reroll = () => commit({ ...settings, seed: crypto.getRandomValues(new Uint32Array(1))[0] });
  const noise = Math.round(settings.variation * 100);
  const w = settings.weather;
  const withWeather = (patch: Partial<Weather>): MapSettings => ({ ...settings, weather: { ...w, ...patch } });
  // A 0–100 % weather slider: previews while moving, one EditMap on release.
  const weatherRow = (label: string, title: string, key: "amount" | "fog" | "wind") => (
    <label className="field" title={title}>
      <span className="prop">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={Math.round(w[key] * 100)}
        onChange={(e) => preview(withWeather({ [key]: Number(e.target.value) / 100 }))}
        onPointerUp={() => commit(mirror.settings)}
        onKeyUp={() => commit(mirror.settings)}
      />
      <span className="value">{Math.round(w[key] * 100)}%</span>
    </label>
  );
  const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
  // Color + level row for the sun and the sky.
  const lightRow = (label: string, title: string, color: "sun" | "ambient", lvl: "sun_level" | "ambient_level") => (
    <label className="field" title={title}>
      <span className="prop">{label}</span>
      <input
        type="color"
        value={hex(settings[color])}
        onChange={(e) => preview({ ...settings, custom_sky: true, [color]: parseInt(e.target.value.slice(1), 16) })}
        onBlur={() => commit(mirror.settings)}
      />
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(settings[lvl] * 100)}
        onChange={(e) => preview({ ...settings, custom_sky: true, [lvl]: Number(e.target.value) / 100 })}
        onPointerUp={() => commit(mirror.settings)}
        onKeyUp={() => commit(mirror.settings)}
      />
      <span className="value">{Math.round(settings[lvl] * 100)}%</span>
    </label>
  );

  return (
    <div className="dialog docked" aria-label="Map settings">
      {mode !== "edit" && <LooksSection mirror={mirror} settings={settings} onPick={(set) => commit({ ...settings, ...set })} run={run} />}

      {mode !== "play" && (
        <>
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
        </>
      )}

      <section>
        <h2>Time of day</h2>
        <div title="Moves the sun (or moon) and sets its color and the sky's. Drag, click a label, or use the arrow keys (Shift: 1 h).">
          <TimeBar time={settings.time} onPreview={(t) => preview(atTime(t))} onCommit={(t) => commit(atTime(t))} />
        </div>
      </section>

      {mode !== "play" && (
        <section>
          <h2>Shadows</h2>
          <ShadowDial
            time={settings.time}
            north={settings.north}
            onPreview={(north) => preview({ ...settings, north })}
            onCommit={(north) => commit({ ...settings, north })}
          />
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>
            <button className="collapse" onClick={() => setColorsOpen(!colorsOpen)}>
              {colorsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              Sun &amp; sky colors
            </button>
          </h2>
          {settings.custom_sky ? (
            <button className="icon labelled sky-state" onClick={resetSky} title="Go back to the colors of the time of day">
              <RotateCcw size={12} /> Custom · Reset
            </button>
          ) : (
            <span className="sky-state" title="The time of day sets these; editing one makes them custom">
              Follows time
            </span>
          )}
        </div>
        {colorsOpen && (
          <>
            {lightRow(isNight(settings.time) ? "Moon" : "Sun", "Light from the sun or moon; walls shadow it", "sun", "sun_level")}
            {lightRow("Sky", "Light in shadows and wherever the sun doesn't reach. White at 100% turns the light pass off", "ambient", "ambient_level")}
          </>
        )}
      </section>

      <section>
        <h2>Weather</h2>
        <div className="field">
          <span className="prop">Sky</span>
          <div className="segmented" role="radiogroup">
            {(["None", "Rain", "Snow"] as Precip[]).map((p) => (
              <button key={p} role="radio" aria-checked={w.precip === p} className={w.precip === p ? "on" : ""} onClick={() => commit(withWeather({ precip: p }))}>
                {p === "None" ? "Clear" : p}
              </button>
            ))}
          </div>
          {w.precip === "Rain" && (
            <CheckButton label="Storm" title="Lightning flashes now and then" checked={w.storm} onChange={(storm) => commit(withWeather({ storm }))} />
          )}
        </div>
        {w.precip !== "None" && weatherRow("Amount", "Drizzle to downpour, flurries to blizzard", "amount")}
        {weatherRow("Fog", "How much of the map drifting fog hides", "fog")}
        {weatherRow("Wind", "Slants rain and snow, drifts fog, smoke and leaves", "wind")}
        <WindDial dir={w.wind_dir} onPreview={(wind_dir) => preview(withWeather({ wind_dir }))} onCommit={(wind_dir) => commit(withWeather({ wind_dir }))} />
      </section>
    </div>
  );
}
