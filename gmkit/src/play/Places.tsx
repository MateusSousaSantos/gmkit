import type { CSSProperties } from "react";
import { ChevronDown, ChevronRight, Eye, EyeOff, Lightbulb, LightbulbOff, Lock, Paperclip } from "lucide-react";
import { areaColors } from "../canvas/areas";
import type { MapMirror } from "../map/mirror";
import type { Area, AreaId, MapObject, ObjectId } from "../map/types";
import { pointArea } from "../prepare/edits";
import { hex } from "../tabs/LightsTab";
import { isLit, lampsIn, switchLamps } from "./edits";

interface Props {
  mirror: MapMirror;
  nameOf(o: MapObject): string;
  object: ObjectId | null;
  onObject(id: ObjectId): void;
  area: AreaId | null;
  onArea(id: AreaId): void;
  /** Areas whose points are folded away. */
  collapsed: AreaId[];
  onToggleArea(id: AreaId): void;
  outlines: boolean;
  onToggleOutlines(): void;
  run(p: Promise<unknown>): void;
}

/** The areas with their points of interest, and a switch for all the lamps of each (design/play.md, Screen). */
export function Places({ mirror, nameOf, object, onObject, area, onArea, collapsed, onToggleArea, outlines, onToggleOutlines, run }: Props) {
  const byArea = new Map<AreaId | null, MapObject[]>();
  const points = mirror.allObjects().flatMap(({ object: o }) => (o.point ? [o] : []));
  for (const o of points.sort((a, b) => a.point!.number - b.point!.number)) {
    const a = pointArea(mirror, o);
    byArea.set(a, [...(byArea.get(a) ?? []), o]);
  }
  const colors = areaColors(mirror);

  const pointRow = (o: MapObject) => (
    <li key={o.id} className={`object-row${o.id === object ? " on" : ""}`} onClick={() => onObject(o.id)}>
      <b>{o.point!.number}</b>
      <span className="name">{nameOf(o)}</span>
      {o.point!.access.length > 0 && <Lock size={12} className="tag" aria-label="Behind an access challenge" />}
      {(o.point!.handouts.length > 0 || o.point!.tools.some((t) => t.files.length)) && <Paperclip size={12} className="tag" aria-label="Has handouts" />}
    </li>
  );
  const areaGroup = (a: Area) => {
    const rooms = mirror.roomsOf(a.id);
    const own = byArea.get(a.id) ?? [];
    const open = !collapsed.includes(a.id);
    const lamps = lampsIn(mirror, a.id);
    const lit = lamps.some(({ object }) => isLit(object));
    return (
      <li key={a.id} className="point-area">
        <div className={`area-row${a.id === area ? " on" : ""}`} style={{ "--area-color": hex(colors.get(a.id) ?? a.color) } as CSSProperties} onClick={() => onArea(a.id)}>
          {own.length || rooms.length ? (
            <button
              className="icon chevron"
              title={open ? "Hide its points" : "Show its points"}
              onClick={(e) => {
                e.stopPropagation();
                onToggleArea(a.id);
              }}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="chevron" />
          )}
          <span className={`swatch-dot${mirror.drawnAreas().has(a.id) ? "" : " empty"}`} />
          <span className="name">{a.name}</span>
          {lamps.length > 0 && (
            <button
              className={`icon lamps${lit ? " lit" : ""}`}
              title={`${lit ? "Lights off" : "Lights on"}: ${lamps.length === 1 ? "its lamp" : `its ${lamps.length} lamps`}. Carried lights stay as they are`}
              aria-pressed={lit}
              onClick={(e) => {
                e.stopPropagation();
                run(switchLamps(lamps, !lit));
              }}
            >
              {lit ? <Lightbulb size={14} /> : <LightbulbOff size={14} />}
            </button>
          )}
        </div>
        {open && (own.length > 0 || rooms.length > 0) && (
          <ul>
            {own.map(pointRow)}
            {rooms.map(areaGroup)}
          </ul>
        )}
      </li>
    );
  };

  const outside = byArea.get(null) ?? [];
  const buildings = mirror.areas.filter((a) => a.parent === null);
  return (
    <section className="points">
      <div className="section-head">
        <h2>Areas and points</h2>
        <button className={`icon toggle-overlay ${outlines ? "" : "off"}`} title={outlines ? "Hide area outlines on the map" : "Show area outlines on the map"} onClick={onToggleOutlines}>
          {outlines ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>
      {!buildings.length && !outside.length && <p className="note">This map has no areas or points of interest. Add them in Prepare.</p>}
      <ul className="points-list">
        {buildings.map(areaGroup)}
        {buildings.length > 0 && outside.length > 0 && (
          <li className="point-area">
            <div className="area-row no-area">
              <span className="chevron" />
              <span className="name">No area</span>
            </div>
            <ul>{outside.map(pointRow)}</ul>
          </li>
        )}
        {!buildings.length && outside.map(pointRow)}
      </ul>
    </section>
  );
}
