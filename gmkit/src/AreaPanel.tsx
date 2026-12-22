import { useEffect, useRef, useState } from "react";
import { Eraser, PaintBucket, Paintbrush, SquareDashed, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { api } from "./map/api";
import { CheckButton } from "./CheckButton";
import { hex } from "./tabs/LightsTab";
import { pieceCount } from "./canvas/areas";
import type { MapMirror } from "./map/mirror";
import type { Area, AreaId, LibraryId } from "./map/types";
import type { EditorEvent, EditorState, Mode, Shape } from "./editor/state";

interface Props {
  mirror: MapMirror;
  id: AreaId;
  state: EditorState;
  dispatch(e: EditorEvent): void;
  run(p: Promise<unknown>): void;
  onClose(): void;
}

/** The cell tools: [mode, shape, icon, label, tooltip]. They set the left toolbar's tool. */
const TOOLS: [Mode, Shape, LucideIcon, string, string][] = [
  ["paint", "free", Paintbrush, "Brush", "Paint cells into this area"],
  ["paint", "rect", SquareDashed, "Box", "Drag a box of cells into this area"],
  ["paint", "fill", PaintBucket, "Room", "Click inside a room closed by walls to add all of it"],
  ["erase", "free", Eraser, "Brush", "Erase cells from this area; other areas are left alone (or right drag)"],
  ["erase", "rect", SquareDashed, "Box", "Drag a box to erase this area's cells inside it"],
  ["erase", "fill", PaintBucket, "Piece", "Click a piece of this area to remove it whole"],
];

/**
 * The selected area's panel, docked at the map's left edge so the map stays usable (design/areas.md,
 * Editor): cell tools to add and remove its cells, then name, color, light, roof, open, split.
 */
export function AreaPanel({ mirror, id, state, dispatch, run, onClose }: Props) {
  const [area, setArea] = useState(() => mirror.area(id));
  // Last value Rust accepted; a rejected edit puts the preview back to it.
  const committed = useRef(area);
  const [roofs, setRoofs] = useState<[LibraryId, string][]>([]);

  useEffect(
    () =>
      mirror.subscribe({
        area: () => {
          const a = mirror.area(id);
          setArea(a && { ...a });
          if (!a) onClose();
        },
        applied: () => (committed.current = mirror.area(id)),
      }),
    [mirror, id, onClose],
  );

  // Any terrain atlas can be a roof; `_variants` sheets are not atlases of their own.
  useEffect(() => {
    void api.library().then((lib) => {
      const sheets = new Set(Object.values(lib).map((e) => e.variants));
      setRoofs(
        Object.entries(lib)
          .filter(([lid, e]) => e.kind === "TerrainAtlas" && !sheets.has(lid))
          .map(([lid, e]) => [lid, e.name]),
      );
    });
  }, []);

  if (!area) return null;
  const building = area.parent !== null ? mirror.area(area.parent) : undefined;
  const preview = (next: Area) => mirror.setArea(id, next);
  const commit = (next: Area) => {
    const old = committed.current;
    if (!old) return;
    run(
      api.apply({ type: "EditArea", old, new: next }).catch((e) => {
        mirror.setArea(id, old);
        throw e;
      }),
    );
  };
  const own = "Own" in area.ambient ? area.ambient.Own : null;
  const share = "Sky" in area.ambient ? area.ambient.Sky.share : null;
  const level = Math.round((own?.level ?? share ?? 0) * 100);
  const withOwn = (o: { color: number; level: number }): Area => ({ ...area, ambient: { Own: o } });
  const withSky = (s: number): Area => ({ ...area, ambient: { Sky: { share: s } } });
  const pieces = building || mirror.roomsOf(id).length ? 1 : pieceCount(mirror, id);

  const tool = state.tool.kind === "draw" && !state.alt ? state.tool : null;

  return (
    <div className="area-panel dialog" role="dialog" aria-label="Area options">
        <header>
          <h1>
            {building ? "Room" : "Area"}: {area.name}
          </h1>
          <button className="icon" title="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <section className="cell-tools">
          {(["paint", "erase"] as const).map((mode) => (
            <div className="field" key={mode}>
              <span className="prop">{mode === "paint" ? "Add" : "Remove"}</span>
              {TOOLS.filter(([m]) => m === mode).map(([m, shape, Icon, label, title]) => (
                <button
                  key={shape}
                  className={`cell-tool ${mode} ${tool?.shape === shape && state.mode === m ? "on" : ""}`}
                  title={title}
                  onClick={() => dispatch({ type: "drawTool", mode: m, shape })}
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
          ))}
          <p className="note">The outline shows where the area really ends: walls count up to where light stops.</p>
        </section>

        <section>
          <label className="field">
            <span className="prop">Name</span>
            <input
              key={area.name}
              defaultValue={area.name}
              onBlur={(e) => {
                if (e.target.value.trim()) commit({ ...area, name: e.target.value });
                else e.target.value = area.name;
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") e.currentTarget.value = area.name;
                if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </label>
          {building && (
            <div className="field">
              <span className="prop" />
              <CheckButton label="Open" title="Revealed: players see inside this room" checked={area.open} onChange={(open) => commit({ ...area, open })} />
            </div>
          )}
          {building && <p className="note">Light, roof and color come from {building.name}.</p>}
          {!building && (
            <label className="field" title="Color of the area on the map while areas are shown">
              <span className="prop">Color</span>
              <input
                type="color"
                value={hex(area.color)}
                onChange={(e) => preview({ ...area, color: parseInt(e.target.value.slice(1), 16) })}
                onBlur={() => commit(mirror.area(id)!)}
              />
            </label>
          )}
        </section>

        {!building && (
          <>
            <section>
              <h2>Light</h2>
              <div className="field" title="Base light inside where no sun or lamp reaches. Sky: a share of the sky light, so it follows the time of day. Own: a fixed color.">
                <span className="prop">Inside</span>
                <button className={own ? "" : "on"} onClick={() => own && commit(withSky(0.25))}>
                  Sky
                </button>
                <button className={own ? "on" : ""} onClick={() => own || commit(withOwn({ color: 0, level: 0 }))}>
                  Own
                </button>
              </div>
              <label className="field" title={own ? "Fixed light inside; black 0% = dark" : "Share of the sky light inside; 0% = dark like a cellar"}>
                <span className="prop" />
                {own && (
                  <input
                    type="color"
                    value={hex(own.color)}
                    onChange={(e) => preview(withOwn({ ...own, color: parseInt(e.target.value.slice(1), 16) }))}
                    onBlur={() => commit(mirror.area(id)!)}
                  />
                )}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={level}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    preview(own ? withOwn({ ...own, level: v }) : withSky(v));
                  }}
                  onPointerUp={() => commit(mirror.area(id)!)}
                  onKeyUp={() => commit(mirror.area(id)!)}
                />
                <span className="value">{level}%</span>
              </label>
              <div className="field">
                <span className="prop" />
                <CheckButton
                  label="Covered"
                  title="The roof blocks the sun: it only comes in through doorways and holes"
                  checked={area.covered}
                  onChange={(covered) => commit({ ...area, covered })}
                />
              </div>
              {area.covered && (
                <div className="field">
                  <span className="prop" />
                  <CheckButton
                    label="Weather inside"
                    title="Rain, snow and fog still fall inside: a ruin, a broken roof"
                    checked={area.weather_inside}
                    onChange={(weather_inside) => commit({ ...area, weather_inside })}
                  />
                </div>
              )}
            </section>

            <section>
              <h2>Roof</h2>
              <label className="field" title="Tiles drawn over the whole area, above everything; shown with the roof button (Shift+R)">
                <span className="prop">Tiles</span>
                <select value={area.roof ?? ""} onChange={(e) => commit({ ...area, roof: e.target.value || null })}>
                  <option value="">None</option>
                  {roofs.map(([lid, name]) => (
                    <option key={lid} value={lid}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <span className="prop" />
                <CheckButton
                  label="Open"
                  title="Revealed: players see inside every room (the GM sees the roof faded)"
                  checked={area.open}
                  onChange={(open) => commit({ ...area, open })}
                />
              </div>
            </section>
            {pieces > 1 && (
              <section>
                <div className="field" title="The area is in separate pieces: keep the largest, make each other piece its own area">
                  <button onClick={() => run(api.splitArea(id))}>Split into {pieces} areas</button>
                </div>
              </section>
            )}
          </>
        )}
    </div>
  );
}
