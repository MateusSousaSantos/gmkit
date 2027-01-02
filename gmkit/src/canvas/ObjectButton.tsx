import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { Lightbulb, LightbulbOff, SlidersHorizontal } from "lucide-react";
import type { MapView } from "./MapView";
import type { ObjectId } from "../map/types";

interface Props {
  view: RefObject<MapView | null>;
  id: ObjectId;
  /** Its options window is open. */
  open: boolean;
  onToggle(): void;
  /** Whether its light or effect is on; left out, there is no switch. */
  lit?: boolean;
  onSwitch?(): void;
}

/** Space between the object's handles and the button, and between the button and the map's edge, px. */
const GAP = 8;

/**
 * Buttons beside the selected object: one opens its options window (design/hierarchy.md, Selection and
 * tabs), one switches its light in Play (design/play.md). They follow the object: right of its handles,
 * or left of them where the map ends.
 */
export function ObjectButton({ view, id, open, onToggle, lit, onSwitch }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Layout effect: the loop stops before the button leaves the page.
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const el = ref.current!;
      const map = el.parentElement!;
      const box = view.current?.objectBox(id);
      const [w, h] = [map.clientWidth, map.clientHeight];
      const shown = !!box && box.x1 > 0 && box.y1 > 0 && box.x0 < w && box.y0 < h;
      el.style.visibility = shown ? "visible" : "hidden";
      if (!shown) return;
      const [bw, bh] = [el.offsetWidth, el.offsetHeight];
      const inside = (v: number, size: number, max: number) => Math.round(Math.max(GAP, Math.min(v, max - size - GAP)));
      const right = box.x1 + GAP;
      const x = right + bw + GAP <= w ? right : box.x0 - GAP - bw;
      el.style.transform = `translate(${inside(x, bw, w)}px, ${inside((box.y0 + box.y1 - bh) / 2, bh, h)}px)`;
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [view, id]);

  return (
    <div ref={ref} className="object-buttons">
      {lit !== undefined && (
        <button className={`object-button${lit ? " lit" : ""}`} title={lit ? "Switch it off" : "Switch it on"} aria-pressed={lit} onClick={onSwitch}>
          {lit ? <Lightbulb size={16} /> : <LightbulbOff size={16} />}
        </button>
      )}
      <button className={`object-button${open ? " on" : ""}`} title={open ? "Close options" : "Options"} aria-pressed={open} onClick={onToggle}>
        <SlidersHorizontal size={16} />
      </button>
    </div>
  );
}
