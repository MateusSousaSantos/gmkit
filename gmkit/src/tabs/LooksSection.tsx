import { useEffect, useReducer, useState } from "react";
import type { MouseEvent } from "react";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { Look, MapSettings, Moment } from "../map/types";

interface Props {
  mirror: MapMirror;
  /** What is set now, previews included. */
  settings: MapSettings;
  onPick(set: Moment): void;
  run(p: Promise<unknown>): void;
}

const momentOf = ({ time, custom_sky, sun, sun_level, ambient, ambient_level, weather }: MapSettings): Moment => ({ time, custom_sky, sun, sun_level, ambient, ambient_level, weather });
const KEYS = ["time", "custom_sky", "sun", "sun_level", "ambient", "ambient_level"] as const;
const WEATHER_KEYS = ["precip", "amount", "storm", "fog", "wind_dir", "wind"] as const;
const same = (a: Moment, b: Moment) => KEYS.every((k) => a[k] === b[k]) && WEATHER_KEYS.every((k) => a.weather[k] === b.weather[k]);

/** The color open ground gets: sun and sky together. */
function tint({ sun, sun_level, ambient, ambient_level }: Moment) {
  const part = (shift: number) => Math.min(255, Math.round(((sun >> shift) & 255) * sun_level + ((ambient >> shift) & 255) * ambient_level));
  return `rgb(${part(16)} ${part(8)} ${part(0)})`;
}

const clock = (time: number) => `${Math.floor(time) % 24}:${String(Math.floor((time % 1) * 60)).padStart(2, "0")}`;
const describe = ({ time, weather: w }: Moment) => [clock(time), w.precip !== "None" && (w.storm && w.precip === "Rain" ? "Storm" : w.precip), w.fog > 0 && "Fog"].filter(Boolean).join(", ");

/** Saved moments of the evening: time, colors and weather under a name; a click goes to one (design/play.md). */
export function LooksSection({ mirror, settings, onPick, run }: Props) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => mirror.subscribe({ looks: refresh, structure: refresh }), [mirror]);
  const [renaming, setRenaming] = useState<number | null>(null);
  const edit = (old: Look | null, next: Look | null) => run(api.apply({ type: "EditLook", old, new: next }));
  const now = momentOf(settings);
  const add = () => {
    const id = mirror.looks.reduce((n, l) => Math.max(n, l.id), 0) + 1;
    edit(null, { id, name: `Look ${id}`, set: now });
    setRenaming(id);
  };
  const button = (Icon: LucideIcon, title: string, act: () => void) => (
    <button
      className="icon"
      title={title}
      onClick={(e: MouseEvent) => {
        e.stopPropagation(); // the row goes to the look
        act();
      }}
    >
      <Icon size={12} />
    </button>
  );
  return (
    <section>
      <div className="section-head">
        <h2>Looks</h2>
        <button className="icon labelled" title="Save the time, colors and weather set now under a name" onClick={add}>
          <Plus size={14} /> Save current
        </button>
      </div>
      {mirror.looks.length > 0 && (
        <ul className="map-looks">
          {mirror.looks.map((l) => {
            const on = same(l.set, now);
            return (
              <li key={l.id} className={on ? "on" : ""} title={on ? "Set now" : "Click to go to it"} onClick={() => on || renaming === l.id || onPick(l.set)}>
                <i style={{ background: tint(l.set) }} />
                {renaming === l.id ? (
                  <input
                    autoFocus
                    defaultValue={l.name}
                    aria-label="Name of the look"
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => {
                      setRenaming(null);
                      const name = e.target.value.trim();
                      if (name && name !== l.name) edit(l, { ...l, name });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") e.currentTarget.value = l.name;
                      if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
                    }}
                  />
                ) : (
                  <span className="name">
                    {l.name} <small>{describe(l.set)}</small>
                  </span>
                )}
                {renaming !== l.id && (
                  <>
                    {!on && button(RefreshCw, "Change it to what is set now", () => edit(l, { ...l, set: now }))}
                    {button(Pencil, "Rename", () => setRenaming(l.id))}
                    {button(Trash2, "Delete this look", () => edit(l, null))}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
