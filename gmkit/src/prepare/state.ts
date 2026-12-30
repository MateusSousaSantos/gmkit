// Prepare mode's own state (design/prepare.md): what is selected and shown. The map itself lives in Rust.
import type { AreaId, CharacterId, ObjectDraft, ObjectId } from "../map/types";
import type { ViewFlag, ViewFlags } from "../modes/ViewToggles";

export type PrepareTab = "point" | "scene" | "tokens" | "handouts" | "config";

export interface PrepareState {
  /** The board is shown in place of the map (design/board.md). */
  board: boolean;
  object: ObjectId | null;
  /** The selected PC or NPC (design/tokens.md). */
  token: CharacterId | null;
  /** The highlighted area; a new point goes in it if it has no space on the map. */
  area: AreaId | null;
  /** Areas folded in the list. */
  collapsed: AreaId[];
  /** The selected prop's options window is open. */
  options: boolean;
  tab: PrepareTab;
  /** Dragged props snap to the grid. */
  snap: boolean;
  /** Tokens do too, unless S turned it off. */
  tokenSnap: boolean;
  /** The point card is being dragged onto the map. */
  placing: ObjectDraft | null;
  /** The character being dragged from the list onto the map. */
  placingToken: CharacterId | null;
  /** `areas`: their outlines. */
  view: ViewFlags & { areas: boolean };
}

export type PrepareEvent =
  /** `area`: the one a point is listed under, highlighted and unfolded with it. */
  | { type: "object"; id: ObjectId | null; area?: AreaId | null }
  /** Objects changed; a removed one can't stay selected. */
  | { type: "objectsChanged"; exists(id: ObjectId): boolean }
  | { type: "token"; id: CharacterId | null }
  | { type: "placeToken"; id: CharacterId }
  | { type: "charactersChanged"; exists(id: CharacterId): boolean }
  | { type: "area"; id: AreaId }
  | { type: "toggleArea"; id: AreaId }
  | { type: "areasChanged"; exists(id: AreaId): boolean }
  /** Shows the board or the map; without `on`, the other one. */
  | { type: "board"; on?: boolean }
  | { type: "options" }
  | { type: "tab"; tab: PrepareTab }
  | { type: "snap" }
  | { type: "placeStart"; draft: ObjectDraft }
  | { type: "placeEnd" }
  | { type: "escape" }
  | { type: "view"; flag: ViewFlag | "areas" };

/** Opens as the map will be played: lit, without the grid. */
export const initialState: PrepareState = {
  board: false,
  object: null,
  token: null,
  area: null,
  collapsed: [],
  options: false,
  tab: "point",
  snap: false,
  tokenSnap: true,
  placing: null,
  placingToken: null,
  view: { grid: false, lighting: true, roofs: false, effects: true, crowns: true, barrier: true, areas: true },
};

export const resume = (s: PrepareState): PrepareState => ({ ...s, placing: null, placingToken: null });

export function reduce(s: PrepareState, e: PrepareEvent): PrepareState {
  switch (e.type) {
    case "object":
      // Picking something shows its card, also when it was already picked; clicking empty ground leaves the open tab alone.
      return {
        ...s,
        object: e.id,
        token: null,
        area: e.area === undefined ? s.area : e.area,
        options: e.id !== null && s.options,
        tab: e.id !== null ? "point" : s.tab,
      };
    case "objectsChanged":
      return s.object === null || e.exists(s.object) ? s : { ...s, object: null, options: false };
    case "token":
      return e.id === null ? { ...s, token: null } : { ...s, token: e.id, object: null, options: false, tab: "tokens" };
    case "placeToken":
      return { ...s, token: e.id, object: null, options: false, tab: "tokens", placingToken: e.id };
    case "charactersChanged":
      return s.token === null || e.exists(s.token) ? s : { ...s, token: null, placingToken: null };
    case "area":
      // One selection at a time: the area takes over from the object or token.
      return { ...s, area: e.id, object: null, token: null, options: false, tab: "scene" };
    case "toggleArea":
      return { ...s, collapsed: s.collapsed.includes(e.id) ? s.collapsed.filter((a) => a !== e.id) : [...s.collapsed, e.id] };
    case "areasChanged":
      return s.area === null || e.exists(s.area) ? s : { ...s, area: null };
    case "board":
      return { ...s, board: e.on ?? !s.board, options: false, placing: null, placingToken: null };
    case "options":
      return { ...s, options: !s.options };
    case "tab":
      return { ...s, tab: e.tab };
    case "snap":
      return s.token !== null ? { ...s, tokenSnap: !s.tokenSnap } : { ...s, snap: !s.snap };
    case "placeStart":
      return { ...s, placing: e.draft };
    case "placeEnd":
      return { ...s, placing: null, placingToken: null };
    case "escape":
      // Its own Escape ends a drag (MapCanvas).
      if (s.placing || s.placingToken !== null) return s;
      if (s.options) return { ...s, options: false };
      return s.object !== null || s.token !== null ? { ...s, object: null, token: null } : { ...s, area: null };
    case "view":
      return { ...s, view: { ...s.view, [e.flag]: !s.view[e.flag] } };
  }
}
