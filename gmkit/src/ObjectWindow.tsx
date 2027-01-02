import { useRef, useState } from "react";
import { X } from "lucide-react";
import { ObjectInspector } from "./tabs/ObjectInspector";
import type { MapMirror } from "./map/mirror";
import type { MapObject, ObjectId } from "./map/types";
import { useWindowDrag } from "./windowDrag";

interface Props {
  mirror: MapMirror;
  object: MapObject;
  /** Prepare mode: no deleting, and no adding or removing of its light or effect (design/prepare.md). */
  fixed?: boolean;
  onSelect(id: ObjectId | null): void;
  run(p: Promise<unknown>): void;
  onClose(): void;
}

/** Where the window was last dragged to, kept while the app runs; null = the map's top right corner. */
let lastPlace: [number, number] | null = null;

/**
 * The selected object's options in a window dragged by its title bar (design/hierarchy.md, Selection
 * and tabs). It follows the selection and always stays whole inside the app.
 */
export function ObjectWindow({ mirror, object, fixed, onSelect, run, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(lastPlace);
  const drag = useWindowDrag(ref, place, (p) => setPlace((lastPlace = p)));

  const title = object.sprite ? "Prop options" : object.light ? "Light options" : "Effect options";
  return (
    <div ref={ref} className={place ? "object-window dialog moved" : "object-window dialog"} role="dialog" aria-label={title}>
      <header {...drag}>
        <h1>{title}</h1>
        <button className="icon" title="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="body">
        <ObjectInspector key={object.id} mirror={mirror} id={object.id} fixed={fixed} onSelect={onSelect} run={run} />
      </div>
    </div>
  );
}
