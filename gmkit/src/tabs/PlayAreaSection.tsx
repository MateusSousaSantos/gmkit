import { useEffect, useState } from "react";
import { Paintbrush, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import { hex } from "./LightsTab";

interface Props {
  mirror: MapMirror;
  /** The draw tools act on the playable area now. */
  painting: boolean;
  onPaint(): void;
  run(p: Promise<unknown>): void;
}

/** Playable area section of the Areas tab: paint it, set the fog's color, remove it (design/fog-barrier.md). */
export function PlayAreaSection({ mirror, painting, onPaint, run }: Props) {
  const [limited, setLimited] = useState(mirror.playChunks.size > 0);
  const [color, setColor] = useState(mirror.settings.barrier_color);
  useEffect(
    () =>
      mirror.subscribe({
        playArea: () => setLimited(mirror.playChunks.size > 0),
        settings: () => setColor(mirror.settings.barrier_color),
        structure: () => setColor(mirror.settings.barrier_color), // a loaded map
      }),
    [mirror],
  );

  const remove = () => run(api.apply({ type: "PaintPlayArea", cells: mirror.playCells().map((pos) => ({ pos, old: true, new: false })) }));

  return (
    <section className="play-area">
      <h2>Playable area</h2>
      <button className={painting ? "on" : ""} onClick={onPaint} title="Paint the cells the game happens on; the rest of the map is under fog (M)">
        <Paintbrush size={14} /> Paint playable area
      </button>
      {limited ? (
        <>
          <label className="field" title="Color of the fog outside the playable area">
            <span className="prop">Fog</span>
            <input
              type="color"
              value={hex(color)}
              onChange={(e) => mirror.previewSettings({ ...mirror.settings, barrier_color: parseInt(e.target.value.slice(1), 16) })}
              onBlur={() => run(api.apply({ type: "EditMap", old: mirror.settings, new: mirror.settings }))}
            />
          </label>
          <button onClick={remove} title="Clear the playable area: the map is endless again, with no fog">
            <Trash2 size={14} /> Remove limit
          </button>
        </>
      ) : (
        <p className="hint">No limit: the whole map is open. Paint an area to put fog around it.</p>
      )}
    </section>
  );
}
