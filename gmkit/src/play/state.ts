// Play mode's own state (design/play.md): what is selected and shown. The map itself lives in Rust.
import type { ViewFlag, ViewFlags } from "../modes/ViewToggles";
import type { AreaId, CharacterId, ObjectId } from "../map/types";

export type PlayTab = "token" | "places" | "config";

export interface PlayState {
  /** The selected PCs and NPCs; several move together. */
  tokens: CharacterId[];
  object: ObjectId | null;
  /** The area whose scene is shown. */
  area: AreaId | null;
  /** Areas folded in the list. */
  collapsed: AreaId[];
  /** The selected prop's options window is open. */
  options: boolean;
  tab: PlayTab;
  /** Dragged props snap to the grid. */
  snap: boolean;
  /** Tokens do too, unless S turned it off. */
  tokenSnap: boolean;
  /** The character being dragged from the list onto the map. */
  placing: CharacterId | null;
  /** `areas`: their outlines. */
  view: ViewFlags & { areas: boolean };
}

export type PlayEvent =
  /** `add`: it joins the selected ones, or leaves them. */
  | { type: "token"; id: CharacterId; add: boolean }
  | { type: "placeStart"; id: CharacterId }
  | { type: "placeEnd" }
  /** `area`: the one a point is listed under; its card is shown. Left out, the object has none. */
  | { type: "object"; id: ObjectId | null; area?: AreaId | null }
  | { type: "area"; id: AreaId }
  | { type: "toggleArea"; id: AreaId }
  /** Something was removed, here or by undo: it can't stay selected. */
  | { type: "changed"; token(id: CharacterId): boolean; object(id: ObjectId): boolean; area(id: AreaId): boolean }
  | { type: "options" }
  | { type: "tab"; tab: PlayTab }
  | { type: "snap" }
  | { type: "escape" }
  | { type: "view"; flag: ViewFlag | "areas" };

export const initialState: PlayState = {
  tokens: [],
  object: null,
  area: null,
  collapsed: [],
  options: false,
  tab: "token",
  snap: false,
  tokenSnap: true,
  placing: null,
  view: { grid: false, lighting: true, roofs: false, effects: true, crowns: true, barrier: true, areas: false },
};

export const resume = (s: PlayState): PlayState => ({ ...s, placing: null });

export function reduce(s: PlayState, e: PlayEvent): PlayState {
  switch (e.type) {
    case "token": {
      const tokens = !e.add ? [e.id] : s.tokens.includes(e.id) ? s.tokens.filter((id) => id !== e.id) : [...s.tokens, e.id];
      return { ...s, tokens, object: null, options: false, tab: "token" };
    }
    case "placeStart":
      return { ...s, tokens: [e.id], object: null, options: false, tab: "token", placing: e.id };
    case "placeEnd":
      return { ...s, placing: null };
    case "object":
      return { ...s, object: e.id, tokens: [], options: e.id !== null && s.options, ...(e.area !== undefined && { area: e.area, tab: "places" }) };
    case "area":
      return { ...s, area: e.id, object: null, tokens: [], options: false, tab: "places" };
    case "toggleArea":
      return { ...s, collapsed: s.collapsed.includes(e.id) ? s.collapsed.filter((a) => a !== e.id) : [...s.collapsed, e.id] };
    case "changed": {
      const tokens = s.tokens.filter(e.token);
      const gone = s.object !== null && !e.object(s.object);
      return {
        ...s,
        tokens: tokens.length === s.tokens.length ? s.tokens : tokens,
        placing: s.placing !== null && e.token(s.placing) ? s.placing : null,
        object: gone ? null : s.object,
        options: s.options && !gone,
        area: s.area !== null && e.area(s.area) ? s.area : null,
      };
    }
    case "options":
      return { ...s, options: !s.options };
    case "tab":
      return { ...s, tab: e.tab };
    case "snap":
      return s.object !== null ? { ...s, snap: !s.snap } : { ...s, tokenSnap: !s.tokenSnap };
    case "escape":
      // Its own Escape ends a drag (MapCanvas).
      if (s.placing !== null) return s;
      if (s.options) return { ...s, options: false };
      return s.object !== null || s.tokens.length ? { ...s, object: null, tokens: [] } : { ...s, area: null };
    case "view":
      return { ...s, view: { ...s.view, [e.flag]: !s.view[e.flag] } };
  }
}
