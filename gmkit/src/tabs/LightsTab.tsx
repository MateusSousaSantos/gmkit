import type { CSSProperties } from "react";
import type { MapMirror } from "../map/mirror";
import type { ObjLight, ObjectDraft, ObjectId } from "../map/types";
import { ObjectInspector } from "./ObjectInspector";

export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** Light part given to a dropped light, or added to a prop; change it once placed. */
export const DEFAULT_LIGHT: ObjLight = { offset: [0, 0], bright: 4, dim: 8, color: 0xffb060, intensity: 1, anim: "None", shadows: true, on: true };

/** A bare light: an object with only a light part (design/hierarchy.md). */
export const LIGHT_DRAFT: ObjectDraft = { name: null, rotation: 0, scale: 1, hidden: false, sprite: null, light: DEFAULT_LIGHT, particles: null, point: null, blocks_light: false };

interface Props {
  mirror: MapMirror;
  /** The light card was grabbed: it follows the pointer until dropped on the map. */
  onStartPlace(draft: ObjectDraft): void;
  /** A bare light or effect to show the options of; a prop's open in a window (ObjectWindow). */
  selected: ObjectId | null;
  onSelect(id: ObjectId | null): void;
  run(p: Promise<unknown>): void;
}

/**
 * Lights tab (design/lighting.md): a light card to drag onto the map, and the selected bare
 * light's (or effect's) inspector. With nothing selected only the card shows.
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
          onStartPlace(LIGHT_DRAFT);
        }}
      >
        <span className="dot" />
        Drag onto the map
      </div>
      {selected !== null && <ObjectInspector key={selected} mirror={mirror} id={selected} onSelect={onSelect} run={run} />}
    </section>
  );
}
