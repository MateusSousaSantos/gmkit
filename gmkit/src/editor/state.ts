// Editor state machine (design/editor-state.md): tool, draw target, open tab, selections.
// A pure reducer: components and shortcuts send events, map edits happen outside.
import type { AreaId, LayerId, ObjectDraft, ObjectId, OpeningTypeId, Plant, TerrainId, WallTypeId } from "../map/types";
import { samePlant } from "../map/plants";
import type { PlantBrush } from "../map/plants";
import type { ViewFlags } from "../modes/ViewToggles";

export type Mode = "paint" | "erase";
/** Free brush, rectangle or bucket; each paints or erases by the mode. */
export type Shape = "free" | "rect" | "fill";
/** The toolbar's buttons: Paint and Erase are the free brush in that mode. */
export type ToolButton = Mode | "rect" | "fill";
export type Tool =
  | { kind: "none" } // no tool: left drag moves props and lights, Alt still picks
  | { kind: "draw"; shape: Shape }
  | { kind: "pick"; back: Shape | null }; // `back`: where the picker returns
/** What the draw tools act on. Props, lights and effects all select and move any object. */
export type Target = "tiles" | "walls" | "openings" | "plants" | "props" | "lights" | "effects" | "areas" | "barrier";
/** Right sidebar tabs (design/editor-tools.md, Sidebar tabs). */
export type Tab = "tiles" | "props" | "lights" | "effects" | "areas" | "config";

export interface EditorState {
  tool: Tool;
  /** Last of Paint/Erase used; kept while no tool or the picker is active. */
  mode: Mode;
  /** Alt held: picks without leaving the tool. */
  alt: boolean;
  target: Target;
  tab: Tab;
  layer: LayerId;
  terrain: TerrainId;
  wallType: WallTypeId;
  /** The door or window the tools put in walls (design/openings.md). */
  openingType: OpeningTypeId;
  /** The plant brush (design/plants.md). */
  plants: PlantBrush;
  /** Selected prop or light (design/hierarchy.md). */
  object: ObjectId | null;
  /** The selected object's options window is open. */
  options: boolean;
  area: AreaId | null;
  /** A prop or light card is being dragged onto the map. */
  placing: ObjectDraft | null;
  /** Props and lights snap to the grid (S). */
  snap: boolean;
  view: ViewFlags & { edges: boolean; areas: boolean };
}

export type EditorEvent =
  | { type: "toolKey"; tool: ToolButton } // B, E, R, G: always select
  | { type: "toolButton"; tool: ToolButton } // clicking the selected one deselects it
  | { type: "drawTool"; mode: Mode; shape: Shape } // the area panel's cell tools
  | { type: "picker" } // I or the picker button
  | { type: "alt"; down: boolean }
  | { type: "target"; target: Target } // W, D, T, P, L, F, A, M
  | { type: "tab"; tab: Tab }
  | { type: "layer"; id: LayerId }
  | { type: "layers"; ids: LayerId[]; added?: LayerId } // the mirror's layer list changed
  | { type: "terrain"; id: TerrainId; layer?: LayerId } // from the Tiles tab, or picked on the map
  | { type: "wall"; id: WallTypeId; layer?: LayerId }
  | { type: "opening"; id: OpeningTypeId; layer?: LayerId }
  | { type: "plant"; plant: Plant; layer?: LayerId } // the brush holds only this one
  | { type: "plantToggle"; plant: Plant } // Ctrl + click: in or out of the mix
  | { type: "plantBrush"; brush: Partial<Pick<PlantBrush, "size" | "density">> }
  /** `layer` is the object's layer and `target` the tab it opens (Props for a sprite, Lights for a
   * light, else Effects); without them only the selection changes. */
  | { type: "object"; id: ObjectId | null; layer?: LayerId; target?: ObjectTarget }
  | { type: "objectsChanged"; exists: (id: ObjectId) => boolean }
  | { type: "options" } // the button beside the selected object, or the window's close button
  /** Selected in the Areas tab or picked on the map. */
  | { type: "area"; id: AreaId; from: "tab" | "map" }
  | { type: "areaDetected"; id: AreaId } // the bucket's room: selected, the tool stays
  | { type: "areasChanged"; exists: (id: AreaId) => boolean }
  | { type: "placeStart"; draft: ObjectDraft }
  | { type: "placeEnd" }
  | { type: "snap" }
  | { type: "escape" }
  | { type: "deleted" } // the selection under Delete was removed
  | { type: "view"; flag: keyof EditorState["view"] };

export const initialState: EditorState = {
  tool: { kind: "draw", shape: "free" },
  mode: "paint",
  alt: false,
  target: "tiles",
  tab: "tiles",
  layer: 0,
  terrain: 0,
  wallType: 0,
  openingType: 0,
  plants: { mix: [{ kind: "grass", id: 1 }], size: 2, density: 0.6 },
  object: null,
  options: false,
  area: null,
  placing: null,
  snap: false,
  view: { lighting: false, roofs: false, edges: false, areas: false, grid: true, effects: true, barrier: true, crowns: true },
};

/** The state to come back to from another mode: nothing held or dragged. */
export const resume = (s: EditorState): EditorState => ({ ...s, alt: false, placing: null });

/** Targets that select, move and delete map objects. */
export type ObjectTarget = "props" | "lights" | "effects";
export const isObjectTarget = (t: Target): t is ObjectTarget => t === "props" || t === "lights" || t === "effects";

/** Targets painted from the Tiles tab. */
const TILES_TARGETS = ["tiles", "walls", "openings", "plants"] as const;
export type TilesTarget = (typeof TILES_TARGETS)[number];
const isTilesTarget = (t: Target): t is TilesTarget => (TILES_TARGETS as readonly Target[]).includes(t);

/** The tab an object opens when selected from elsewhere: Props for a sprite or a bare point of interest, Lights for a light, else Effects. */
export const objectTarget = (o: { sprite: unknown; light: unknown; particles: unknown }): ObjectTarget => (o.sprite ? "props" : o.light ? "lights" : o.particles ? "effects" : "props");

/** A bare light or effect shows its options in the open Lights or Effects tab; anything else in a window. */
export const optionsInTab = (s: EditorState, o: { sprite: unknown }) => !o.sprite && (s.tab === "lights" || s.tab === "effects");

const draw = (shape: Shape): Tool => ({ kind: "draw", shape });
const NONE: Tool = { kind: "none" };

/** The toolbar button shown as selected, if any (not while picking). */
export function activeButton(s: EditorState): ToolButton | null {
  if (s.alt || s.tool.kind !== "draw") return null;
  return s.tool.shape === "free" ? s.mode : s.tool.shape;
}

/** Walls have no bucket paint, the playable area no bucket at all; plants, doors and windows have only the free brush. */
export const shapeAllowed = ({ target, mode }: EditorState, shape: Shape | ToolButton) =>
  !((shape === "fill" && ((target === "walls" && mode === "paint") || target === "barrier")) || ((shape === "fill" || shape === "rect") && (target === "plants" || target === "openings")));

/** B / E: on Rectangle or Bucket switch the mode first; once it matches, go to the free brush. */
function selectTool(s: EditorState, b: ToolButton): EditorState {
  if (!shapeAllowed(s, b)) return s;
  if (b === "rect" || b === "fill") return { ...s, tool: draw(b) };
  const shape = s.tool.kind === "draw" ? s.tool.shape : null;
  if ((shape === "rect" || shape === "fill") && s.mode !== b) return { ...s, mode: b };
  return { ...s, tool: draw("free"), mode: b };
}

/** After choosing something to paint with: paint mode; shapes stay, anything else becomes the free brush. */
function paintWith(s: EditorState): EditorState {
  const shape = s.tool.kind === "draw" ? s.tool.shape : s.tool.kind === "pick" ? s.tool.back : null;
  return { ...s, mode: "paint", tool: draw(shape === "rect" || shape === "fill" ? shape : "free") };
}

/** Sets the target; its tab opens. Areas shows its overlay; the playable area shows its fog and leaves no area
 * selected, whose panel would paint something else; a plant brush with trees shows the crowns. */
function enter(s: EditorState, target: Target): EditorState {
  const view = target === "areas" ? { ...s.view, areas: true } : target === "barrier" ? { ...s.view, barrier: true } : target === "plants" && s.plants.mix.some((p) => p.kind === "tree") ? { ...s.view, crowns: true } : s.view;
  const tab = isTilesTarget(target) ? "tiles" : target === "barrier" ? "areas" : target;
  return { ...s, target, tab, view, area: target === "barrier" ? null : s.area };
}

export function reduce(s: EditorState, e: EditorEvent): EditorState {
  let next = step(s, e);
  // The options window follows the selection and closes with it.
  if (next.object === null && next.options) next = { ...next, options: false };
  // Whatever leads to a shape the target can't use gets the free brush.
  return next.tool.kind === "draw" && !shapeAllowed(next, next.tool.shape) ? { ...next, tool: draw("free") } : next;
}

function step(s: EditorState, e: EditorEvent): EditorState {
  switch (e.type) {
    case "toolKey":
      return selectTool(s, e.tool);
    case "toolButton":
      return activeButton(s) === e.tool ? { ...s, tool: NONE } : selectTool(s, e.tool);
    case "drawTool":
      return { ...s, mode: e.mode, tool: draw(e.shape) };
    case "picker":
      if (s.tool.kind === "pick") return { ...s, tool: s.tool.back ? draw(s.tool.back) : NONE };
      return { ...s, tool: { kind: "pick", back: s.tool.kind === "draw" ? s.tool.shape : null } };
    case "alt":
      return s.alt === e.down ? s : { ...s, alt: e.down };
    case "target":
      return paintWith(enter(s, e.target));
    case "tab":
      if (e.tab === "config") return { ...s, tab: "config" };
      return paintWith(enter(s, e.tab === "tiles" && isTilesTarget(s.target) ? s.target : e.tab));
    case "layer":
      return { ...s, layer: e.id };
    case "layers": {
      const layer = e.added ?? (e.ids.includes(s.layer) ? s.layer : (e.ids[0] ?? 0));
      return layer === s.layer ? s : { ...s, layer };
    }
    case "terrain":
      return paintWith(enter({ ...s, terrain: e.id, layer: e.layer ?? s.layer }, "tiles"));
    case "wall":
      return paintWith(enter({ ...s, wallType: e.id, layer: e.layer ?? s.layer }, "walls"));
    case "opening":
      return paintWith(enter({ ...s, openingType: e.id, layer: e.layer ?? s.layer }, "openings"));
    case "plant":
      return paintWith(enter({ ...s, plants: { ...s.plants, mix: [e.plant] }, layer: e.layer ?? s.layer }, "plants"));
    case "plantToggle": {
      const { mix } = s.plants;
      const rest = mix.filter((p) => !samePlant(p, e.plant));
      // The mix is never empty: the last plant stays.
      const next = rest.length === mix.length ? [...mix, e.plant] : rest.length ? rest : mix;
      return paintWith(enter({ ...s, plants: { ...s.plants, mix: next } }, "plants"));
    }
    case "plantBrush":
      return { ...s, plants: { ...s.plants, ...e.brush } };
    case "object": {
      if (e.id === null || e.layer === undefined || !e.target) return { ...s, object: e.id };
      // Props, Lights and Effects act on any object, so any of them stays open.
      const target = isObjectTarget(s.target) ? s.target : e.target;
      const next = enter({ ...s, object: e.id, layer: e.layer }, target);
      // With no tool, selecting an object keeps no tool.
      return s.tool.kind === "none" ? next : paintWith(next);
    }
    case "objectsChanged":
      return s.object !== null && !e.exists(s.object) ? { ...s, object: null } : s;
    case "options":
      return { ...s, options: !s.options };
    case "area":
      // From the map the target is Areas already: its tab opens, a hidden overlay stays hidden.
      return paintWith(e.from === "tab" ? enter({ ...s, area: e.id }, "areas") : { ...s, area: e.id, tab: "areas" });
    case "areaDetected":
      return { ...s, area: e.id };
    case "areasChanged":
      return s.area !== null && !e.exists(s.area) ? { ...s, area: null } : s;
    case "placeStart":
      return { ...paintWith(enter(s, objectTarget(e.draft))), object: null, placing: e.draft };
    case "placeEnd":
      return { ...s, placing: null };
    case "snap":
      return isObjectTarget(s.target) ? { ...s, snap: !s.snap } : s;
    case "escape":
      return { ...s, object: null, area: s.target === "areas" ? null : s.area };
    case "deleted":
      return s.target === "areas" && s.area !== null ? { ...s, area: null } : { ...s, object: null };
    case "view":
      return { ...s, view: { ...s.view, [e.flag]: !s.view[e.flag] } };
  }
}

/** True while picking: the picker tool or Alt held. */
export const isPicking = (s: EditorState) => s.alt || s.tool.kind === "pick";

/** The canvas brush shape. */
export const brushShape = (s: EditorState): Shape | "pick" | "none" =>
  isPicking(s) ? "pick" : s.tool.kind === "draw" ? s.tool.shape : "none";

/** Which Tiles tab swatch kind shows as painting, if any. */
export const paintingTarget = (s: EditorState): TilesTarget | null =>
  s.tool.kind !== "none" && s.mode === "paint" && isTilesTarget(s.target) ? s.target : null;
