import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { X } from "lucide-react";
import { ObjectInspector } from "./tabs/ObjectInspector";
import type { MapMirror } from "./map/mirror";
import type { MapObject, ObjectId } from "./map/types";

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
  const grab = useRef<[number, number] | null>(null);

  // Its height changes with the object's parts, and the app can be resized: keep it inside.
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      if (!place) return;
      el.style.left = `${Math.max(0, Math.min(place[0], innerWidth - el.offsetWidth))}px`;
      el.style.top = `${Math.max(0, Math.min(place[1], innerHeight - el.offsetHeight))}px`;
    };
    fit();
    const size = new ResizeObserver(fit);
    size.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      size.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [place]);

  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const r = ref.current!.getBoundingClientRect();
    grab.current = [e.clientX - r.left, e.clientY - r.top];
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (grab.current) setPlace((lastPlace = [e.clientX - grab.current[0], e.clientY - grab.current[1]]));
  };
  const up = () => (grab.current = null);

  const title = object.sprite ? "Prop options" : object.light ? "Light options" : "Effect options";
  return (
    <div ref={ref} className={place ? "object-window dialog moved" : "object-window dialog"} role="dialog" aria-label={title}>
      <header onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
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
