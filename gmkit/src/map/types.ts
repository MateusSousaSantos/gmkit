// Mirrors the serde shapes in src-tauri/src/{map,command,edges}.rs.

export const CHUNK_SIZE = 32;

export type TerrainId = number;
export type WallTypeId = number;
/** A door or window type: unique within its layer. */
export type OpeningTypeId = number;
/** A grass or tree type: unique within its layer and kind, from 1; 0 = none. */
export type PlantTypeId = number;
export type LayerId = number;
/** Unique across the map (design/hierarchy.md). */
export type ObjectId = number;
export type AreaId = number;
export type LibraryId = string;
export type TileCoord = [number, number];
export type ChunkCoord = [number, number];
/** A quarter-tile square holding at most one tuft (design/grass.md). */
export type SlotCoord = [number, number];

export interface Terrain {
  id: TerrainId;
  name: string;
  atlas: LibraryId | null;
  /** 0xRRGGBB, used when there is no atlas. */
  color: number;
  blocks_light: boolean;
  blocks_move: boolean;
  /** Grouping for pickers, e.g. "natural", "city", "house". */
  tag: string;
  /** This map's chance of each `_variants` tile, row by row; null = library default. */
  variant_weights: number[] | null;
}

/** Where a wall piece sits: the top or left edge of `cell`, or its top-left corner (design/walls.md). */
export interface EdgeCoord {
  cell: TileCoord;
  side: "Top" | "Left" | "Corner";
}

export interface EdgeWall {
  ty: WallTypeId;
  /** The door or window in it (design/openings.md); edges only. */
  opening?: Opening;
}

/** A door or window in an edge wall (design/openings.md). */
export interface Opening {
  ty: OpeningTypeId;
  /** The hinges are at the edge's end (right or bottom) instead of its start; a sliding door slides that way. */
  hinge_end: boolean;
  /** Opens away from the cell that owns the edge: up for a top edge, left for a left edge. */
  outward: boolean;
  /** How far open, 0 (shut) to `MAX_OPEN`: degrees for a hinged door. */
  open: number;
}

/** A door all the way open. */
export const MAX_OPEN = 90;

/** A look for doors or windows and how it behaves (design/openings.md). */
export interface OpeningType {
  id: OpeningTypeId;
  name: string;
  /** Library entry holding the sheet and the row in it. */
  atlas: LibraryId | null;
  /** 0xRRGGBB, used when there is no art. */
  color: number;
  /** A window; one hinged leaf; two hinged leaves; a leaf that slides into the wall. */
  motion: "fixed" | "swing" | "double" | "slide";
  /** False for glass: light passes even when shut. */
  blocks_light: boolean;
}

export interface WallType {
  id: WallTypeId;
  name: string;
  atlas: LibraryId | null;
  /** 0xRRGGBB, used when there is no atlas. */
  color: number;
  tag: string;
}

/** A kind of grass or tree: a strip of still drawings (design/plants.md). */
export interface PlantType {
  id: PlantTypeId;
  name: string;
  atlas: LibraryId | null;
  /** 0xRRGGBB, used when there is no atlas. */
  color: number;
}

/** A grass or tree type of a layer. */
export interface Plant {
  kind: "grass" | "tree";
  id: PlantTypeId;
}

export interface Layer {
  id: LayerId;
  name: string;
  visible: boolean;
  opacity: number;
  gm_only: boolean;
  /** No painting, removing or reordering (editor guard). */
  locked: boolean;
  /** Draw priority, index 0 = bottom. */
  terrains: Terrain[];
  tiles: [ChunkCoord, (TerrainId | null)[]][];
  /** Draw priority, index 0 = bottom. */
  wall_types?: WallType[];
  /** Per chunk: top edges of its cells (row-major), then left edges, then corners. */
  walls?: [ChunkCoord, (EdgeWall | null)[]][];
  /** Doors and windows its walls can hold. */
  opening_types?: OpeningType[];
  grass_types?: PlantType[];
  /** Per chunk: its slots as run-length text (map/slots.ts). */
  grass?: [ChunkCoord, string][];
  tree_types?: PlantType[];
  /** Per chunk: each cell's tree, as run-length text (map/slots.ts). */
  trees?: [ChunkCoord, string][];
  /** Props and lights on this layer; draw order, index 0 = bottom (design/hierarchy.md). */
  objects: MapObject[];
}

/** Map-wide options (design/map-settings.md). */
export interface MapSettings {
  name: string;
  /** Seeds cosmetic randomness (noise tint, tile variants). */
  seed: number;
  /** Noise tint strength on every terrain layer, 0–1 (design/tile-variety.md). */
  variation: number;
  /** Hour of day, 0–24: where the sun (6–18) or moon is, so its shadows (design/map-settings.md). */
  time: number;
  /** Degrees clockwise, 0–360: turns the sun's path on the map. */
  north: number;
  /** Sun and sky colors and levels were set by hand, so the time of day no longer changes them. */
  custom_sky: boolean;
  /** Sun (or moon) color, 0xRRGGBB (design/lighting.md, Sun). */
  sun: number;
  /** Sun level, 0–1. */
  sun_level: number;
  /** Sky light color, 0xRRGGBB: what shadows and unlit places get. */
  ambient: number;
  /** Sky light level, 0–1. White at 1: no light pass. */
  ambient_level: number;
  /** Rain, snow, fog and wind (design/weather.md). */
  weather: Weather;
  /** Color of the fog outside the playable area, 0xRRGGBB (design/fog-barrier.md). */
  barrier_color: number;
}

/** The part of the map settings that changes during play (design/play.md, Looks). */
export type Moment = Pick<MapSettings, "time" | "custom_sky" | "sun" | "sun_level" | "ambient" | "ambient_level" | "weather">;

/** A moment of the story, prepared: one click goes to it. */
export interface Look {
  /** Chosen by the view: any free one. */
  id: number;
  name: string;
  set: Moment;
}

export type Precip = "None" | "Rain" | "Snow";

/** Map-wide weather, part of `MapSettings` (design/weather.md). */
export interface Weather {
  precip: Precip;
  /** 0–1: drizzle to downpour, flurries to blizzard. */
  amount: number;
  /** Rain only: lightning flashes. */
  storm: boolean;
  /** 0–1: no fog to thick. */
  fog: number;
  /** Degrees clockwise from up the map: where things blow to. */
  wind_dir: number;
  /** 0–1: calm to gale. */
  wind: number;
}

/** The particle part of a map object: a looping effect from the effects manifest (design/particles.md). */
export interface ObjParticles {
  /** Library id of an effect preset, e.g. `builtin:effects/embers`. */
  effect: LibraryId;
  /** From the object's position, in tiles before its rotation and scale. */
  offset: [number, number];
  /** Where particles are born, in tiles; 0 = a point. */
  radius: number;
  /** 0–1; scales the preset's spawn rate. */
  density: number;
  /** 0xRRGGBB replacing the preset's colors; only for tintable presets. */
  tint: number | null;
  on: boolean;
}

/** Mirrors `EffectRecipe` in library.rs: everything about an effect the GM does not tune. */
export interface EffectRecipe {
  rate: number;
  burst: number;
  life: [number, number];
  speed: [number, number];
  dir: number;
  spread: number;
  gravity: number;
  wind: number;
  drag: number;
  motion: "straight" | "wander" | "sway";
  size: [number, number];
  grow: number;
  spin: number;
  flicker: number;
  colors: string[];
  glow: boolean;
  tintable: boolean;
  cap: number;
  frames: number;
  radius: number;
  density: number;
}

export type LightAnim = "None" | "Flicker" | "Pulse";

/** The light part of a map object (design/lighting.md, design/hierarchy.md). */
export interface ObjLight {
  /** From the object's position, in tiles before its rotation and scale. */
  offset: [number, number];
  /** Radius of full light, in tiles. */
  bright: number;
  /** Radius where the light ends, in tiles; at least `bright`. */
  dim: number;
  /** 0xRRGGBB. */
  color: number;
  /** Strength, 0 (dark) to 1 (full); shown as 0–100 %. */
  intensity: number;
  anim: LightAnim;
  /** False: a glow that ignores walls. */
  shadows: boolean;
  /** Off without being deleted. */
  on: boolean;
}

/** A prop, a light, or a prop that emits light, placed on a layer (design/hierarchy.md). */
export interface MapObject {
  id: ObjectId;
  /** Shown in the hierarchy; null falls back to the prop's name or "Light <id>". */
  name: string | null;
  /** Center, tile units. */
  pos: [number, number];
  /** Degrees, clockwise. */
  rotation: number;
  scale: number;
  /** GM only; never sent to players. */
  hidden: boolean;
  /** Library image drawn centered on `pos`. */
  sprite: LibraryId | null;
  light: ObjLight | null;
  /** Looping particle effect (design/particles.md). */
  particles: ObjParticles | null;
  /** What players can find here (design/prepare.md). */
  point: Point | null;
  /** The sprite's outline stops light: the prop casts a shadow (design/hierarchy.md, Prop shadows). */
  blocks_light: boolean;
}

/** The point-of-interest part of an object; its title is the object's name (design/prepare.md). GM only. */
export interface Point {
  /** 0 on a new point: Rust gives it the next number. */
  number: number;
  summary: string;
  skills: PointSkill[];
  /** What stands between the characters and the point (desafios de acesso). */
  access: Challenge[];
  tools: PointTool[];
  /** Files linked to the place itself (`Handout.file`). */
  handouts: string[];
  notes: string;
  /** The area it is listed under when the GM put it there; null = the one it stands in. The area may be gone. */
  area: AreaId | null;
}

export interface PointSkill {
  name: string;
  /** `id` marks a check that a line on the board is attached to; 0 = none has been (design/board.md). */
  checks: { id: number; dt: number | null; info: string }[];
}

export interface PointTool {
  /** Like a check's: unique among the point's checks and tools, or 0. */
  id: number;
  name: string;
  info: string;
  /** Files it hands out (`Handout.file`). */
  files: string[];
  /** What the tool's own mechanic needs; null = `info` alone says how it works there. */
  setup: ToolSetup | null;
}

/** Point against the room around it. */
export type Reading = "Colder" | "Same" | "Hotter";

/** The system's tools that are more than a text (design/prepare.md, Tools). */
export type ToolSetup =
  | { Lab: { dice: number } }
  | { Emf: { frequency: string } }
  /** Each phrase is its word groups in the right order; `decoys` are the false groups. */
  | { Radio: { phrases: string[][]; decoys: string[] } }
  | { Thermometer: { reading: Reading } };

/** One obstacle in front of a point (design/prepare.md, Access challenges). */
export interface Challenge {
  kind: ChallengeKind;
  notes: string;
}

export interface Question {
  ask: string;
  answer: string;
}

/** Numbers are null until filled in; `goal` is the meta de pontuação. */
export type ChallengeKind =
  | { Lock: { dice: number; die: number; tries: number | null; dt: number | null; goal: number | null } }
  | { Reach: { dt: number | null } }
  | "Balance"
  | { Climb: { dt: number | null; goal: number | null } }
  | { Hack: { dice: number; questions: Question[] } }
  | { Hold: { dt: number | null } };

/** A skill (perícia) of the list shared by every map; `color` is 0xRRGGBB. */
export interface SkillType {
  name: string;
  color: number;
  attribute: "Físico" | "Mente" | "Emoção";
  /** Added by the GM; the system's own can't be removed. */
  custom: boolean;
}

/** An object before it is placed: everything but its id and position. */
export type ObjectDraft = Omit<MapObject, "id" | "pos">;

/** A light part placed in the world: what the light pass and gizmos draw. `id` is its object's. */
export interface Light extends Omit<ObjLight, "offset"> {
  id: ObjectId;
  /** World position, tile units. */
  pos: [number, number];
  hidden: boolean;
}

/** Base light inside an area: a share of the sky, or a fixed color (design/areas.md, Light). */
export type Ambient = { Sky: { share: number } } | { Own: { color: number; level: number } };

/** A named set of cells under a roof, with its own base light (design/areas.md). */
export interface Area {
  id: AreaId;
  name: string;
  /** Editor overlay color, 0xRRGGBB. */
  color: number;
  /** Base light inside, replacing the sky on its cells. */
  ambient: Ambient;
  /** The roof stops the sun: it enters only through doorways and holes. */
  covered: boolean;
  /** Rain, snow and fog fall inside although it is covered (design/weather.md). */
  weather_inside: boolean;
  /** Terrain atlas from the library drawn over the area's cells. */
  roof: LibraryId | null;
  /** Roof not drawn for players. */
  open: boolean;
  /** Set for a room: it uses this area's ambient, roof and color (design/areas.md, Rooms). */
  parent: AreaId | null;
  scene: Scene;
}

export type Mood = "Normal" | "Unpleasant" | "Disturbing" | "Abominable";

/** An area as the place of an investigation (design/prepare.md, Scene). GM only. */
export interface Scene {
  /** Read out when the scene begins. */
  intro: string;
  /** Sets the damage of sobrecarga mental. */
  mood: Mood;
  /** The clues for a good Recapitular and Compartilhar. */
  recap: string;
  share: string;
  /** Files linked to the area (`Handout.file`). */
  handouts: string[];
}

/** A file the GM can hand to players (design/prepare.md, Handouts). `file` is its key and never changes. */
export interface Handout {
  file: string;
  name: string;
}

export type CharacterId = number;

/** A PC or NPC, and its token on the map (design/tokens.md). */
export interface Character {
  /** Chosen by the view: any free one. */
  id: CharacterId;
  name: string;
  kind: "Pc" | "Npc";
  /** What it is, in a few words. */
  role: string;
  /** Null = a placeholder with the name's first letter. */
  picture: Picture | null;
  /** Ring and placeholder letter, 0xRRGGBB. */
  color: number;
  /** Tiles across, one of `TOKEN_SIZES`. */
  size: number;
  /** Center of its token, tile units; null = not placed. */
  at: [number, number] | null;
  /** Players don't see it. */
  hidden: boolean;
  /** What players see. */
  description: string;
  /** Descrição contextual: GM only. */
  notes: string;
  light: ObjLight | null;
  particles: ObjParticles | null;
  /** In a session: the map it stands on. In a map of the session, only set while that is another one. */
  on: SessionMapId | null;
  /** A player's ficha; only in a session. */
  sheet: Sheet | null;
}

/** Stays when the map is renamed. */
export type SessionMapId = number;

export const DICE = ["D4", "D6", "D8", "D10", "D12", "D20"] as const;
export type Die = (typeof DICE)[number];

/** Points or boxes: what is left (or filled) now, and the most there can be. */
export interface Pool {
  now: number;
  max: number;
}

export const PROFILES = ["Executor", "Analista", "Vigilante"] as const;
export type Profile = (typeof PROFILES)[number];

/** A player's ficha (design/sheets.md). */
export interface Sheet {
  /** Who plays it. */
  player: string;
  concept: string;
  profile: Profile | null;
  vocation: string;
  age: string;
  level: number;
  /** Físico, Mente, Emoção. */
  attributes: [Die, Die, Die];
  /** By the perícia's name; one that is missing is a d4. */
  skills: Record<string, Die>;
  pv: Pool;
  pd: Pool;
  abilities: Ability[];
  items: Item[];
  story: string;
  sin: string;
  relations: Relation[];
  /** How the picture sits in its frame; null = around the token's face. */
  portrait: Crop | null;
}

/** The square of one picture that is seen in the ficha's frame. */
export interface Crop {
  file: string;
  /** Middle of the square, 0–1 across the image. */
  center: [number, number];
  /** 1 = as large as fits in the image, less shows more than that; at most 8. */
  zoom: number;
}

export interface Ability {
  name: string;
  text: string;
  /** Boxes that fill as it is used; End scene empties them. */
  counter: Pool | null;
  /** PD to use it. */
  cost: number | null;
}

export interface Item {
  name: string;
  spaces: number;
}

/** 0 to 3 points toward another player. */
export interface Relation {
  to: CharacterId;
  points: number;
  text: string;
}

/** The square of an image that fills a token. */
export interface Picture {
  /** In the map's `characters` folder. */
  file: string;
  /** Middle of the square, 0–1 across the image. */
  center: [number, number];
  /** 1 = as large as fits in the image; at most 8. */
  zoom: number;
  /** The character's colored ring around it. */
  border: boolean;
}

export const TOKEN_SIZES = [0.5, 1, 2, 3, 4];

/** The GM's plan of the story (design/board.md). GM only. `Of` is what a card can stand for: a session's board has more kinds. */
export interface Board<Of = CardOf> {
  cards: Card<Of>[];
  lines: Line[];
}

export interface Card<Of = CardOf> {
  /** Chosen by the view: any free one. Later cards are drawn on top. */
  id: number;
  /** Top left corner, px at zoom 1. */
  pos: [number, number];
  /** Null = its own size. The height counts only for areas. */
  size: [number, number] | null;
  of: Of;
}

/** What a card stands for; `Handout` holds its file, `Note` its text. */
export type CardOf = { Area: AreaId } | { Point: ObjectId } | { Handout: string } | { Character: CharacterId } | "Map" | { Note: string };

/** An arrow drawn by the GM. */
export interface Line {
  id: number;
  from: End;
  to: End;
  label: string;
}

export interface End {
  card: number;
  /** The row it is attached to; null = the card itself. */
  clue: Clue | null;
}

/** A check or tool of a point by its id, or an area's Recapitular or Compartilhar. */
export type Clue = { Row: number } | "Recap" | "Share";

export interface MapData {
  settings: MapSettings;
  layers: Layer[];
  areas: Area[];
  area_cells: [ChunkCoord, (AreaId | null)[]][];
  /** Playable cells, a bit per cell and a number per row; empty = no limit (design/fog-barrier.md). */
  play_area: [ChunkCoord, number[]][];
  handouts: Handout[];
  characters: Character[];
  looks: Look[];
  board: Board;
}

export interface Cell {
  pos: TileCoord;
  old: TerrainId | null;
  new: TerrainId | null;
}

export interface EdgeChange {
  edge: EdgeCoord;
  old: EdgeWall | null;
  new: EdgeWall | null;
}

/** What grows at one place, a grass slot or a tree's cell; type 0 = nothing. */
export interface PlantChange<P> {
  pos: P;
  old: PlantTypeId;
  new: PlantTypeId;
}

export interface AreaCell {
  pos: TileCoord;
  old: AreaId | null;
  new: AreaId | null;
}

/** One cell of the playable area. */
export interface PlayCell {
  pos: TileCoord;
  old: boolean;
  new: boolean;
}

/** Undoable layer properties; visibility and lock are `LayerView`. */
export interface LayerProps {
  name: string;
  opacity: number;
}

/** Saved but not undoable layer state (design/layers-ui.md). */
export interface LayerView {
  layer: LayerId;
  visible: boolean;
  locked: boolean;
}

export type BoardCommand<Of = CardOf> = { type: "EditCard"; old: Card<Of> | null; new: Card<Of> | null } | { type: "EditLine"; old: Line | null; new: Line | null };

export type Command =
  | { type: "PaintCells"; layer: LayerId; cells: Cell[] }
  | { type: "PaintEdges"; layer: LayerId; edges: EdgeChange[] }
  | { type: "PaintPlants"; layer: LayerId; grass: PlantChange<SlotCoord>[]; trees: PlantChange<TileCoord>[] }
  | { type: "AddLayer"; index: number; layer: Layer }
  | { type: "RemoveLayer"; index: number; layer: Layer }
  | { type: "ReorderLayer"; from: number; to: number }
  | { type: "EditTerrain"; layer: LayerId; old: Terrain; new: Terrain }
  | { type: "EditLayer"; layer: LayerId; old: LayerProps; new: LayerProps }
  | { type: "EditMap"; old: MapSettings; new: MapSettings }
  /** Add (`old: null`, at `index`), change, or remove (`new: null`) an object; Rust assigns an added object's id
   * and fills in `index` for the others. */
  | { type: "EditObject"; layer: LayerId; index: number; old: MapObject | null; new: MapObject | null }
  /** Remove at `from`, then insert at `to` in the list as it is after the removal; keeps the id. */
  | { type: "MoveObject"; from_layer: LayerId; from: number; to_layer: LayerId; to: number }
  /** Add (`old: null`), change, or remove (`new: null`, also clears its cells) an area. */
  | { type: "EditArea"; old: Area | null; new: Area | null }
  | { type: "EditHandout"; old: Handout | null; new: Handout | null }
  | { type: "PaintAreas"; cells: AreaCell[] }
  | { type: "PaintPlayArea"; cells: PlayCell[] }
  /** Add (`old: null`), change, place, move or delete (`new: null`) a PC or NPC. */
  | { type: "EditCharacter"; old: Character | null; new: Character | null }
  | { type: "EditLook"; old: Look | null; new: Look | null }
  | BoardCommand
  /** Several commands as one undo step (e.g. erasing cells and the props on them). */
  | { type: "Batch"; commands: Command[] };

/** Mirrors `LibraryEntry` in library.rs. */
export interface LibraryEntry {
  name: string;
  kind: "TerrainAtlas" | "WallAtlas" | "Opening" | "Prop" | "NormalMap" | "Effect" | "Grass" | "Tree" | "Trunk";
  file: string;
  tag: string;
  /** Terrain atlases: library id of the `<atlas>_variants` sheet (3×3 alternate full tiles). */
  variants?: LibraryId;
  /** Terrain atlases: weight of each variant, row by row. Missing = all equal. */
  variant_weights?: number[];
  /** Terrain atlases: full tiles may be mirrored horizontally. */
  flip?: boolean;
  /** Props, grass and trees: 0xRRGGBB shown while the image is missing. */
  color?: number;
  /** Props: light copied onto the object when placed. */
  light?: ObjLight;
  /** Props: `blocks_light` copied onto the object when placed. */
  blocks_light?: boolean;
  /** Built-in props: their manifest's `category`, `theme` and `tags`, for filtering (design/library.md). */
  category?: string;
  theme?: string;
  tags?: string[];
  /** Props: library id of the image's `_n.png` normal map (design/normal-maps.md). */
  normal?: LibraryId;
  /** Props: `[w, h]` on the map in tiles; missing = the PNG's size at 32 px per tile. */
  size?: [number, number];
  /** Props with variants: the variant entries in picker order, first = default. */
  prop_variants?: LibraryId[];
  /** Prop variants: the prop they are a look of. */
  variant_of?: LibraryId;
  /** Prop variants: the variant's own name, e.g. "Blue" (`name` is the prop's). */
  variant?: string;
  /** Props: particles copied onto the object when placed (design/particles.md). */
  particles?: ObjParticles;
  /** Effects: the recipe; `file` is the particle sprite. */
  effect?: EffectRecipe;
  /** Doors and windows: their row in the sheet, 0 = top (design/openings.md). */
  row?: number;
  /** Trees: room kept around the trunk and height, in tiles; whether it narrows to a tip; the trunk's image (design/trees.md). */
  tree?: { space: number; height: number; cone: boolean; trunk?: LibraryId };
}

/** Segment between grid vertices that blocks light and/or movement. */
export interface Edge {
  a: [number, number];
  b: [number, number];
  blocks_light: boolean;
  blocks_move: boolean;
}

/** Segment that stops light, in tile units (`light_edges` in edges.rs). */
export interface Seg {
  a: [number, number];
  b: [number, number];
}

/** What casts sun shadows in one chunk (`sun_shadows` in edges.rs), tiles. */
export interface SunShadows {
  /** Outline of light-blocking terrain and edge walls. */
  segs: Seg[];
  /** Light-blocking cells as row runs [y, x start, x end), whose tops stay lit. */
  solid: [number, number, number][];
}

export const chunkKey = (cx: number, cy: number) => `${cx},${cy}`;
export const parseKey = (key: string) => key.split(",").map(Number) as [number, number];

/** Cell coord → chunk coord + row-major index. Floor/mod keep negatives correct. */
export function splitTile(x: number, y: number) {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const index = (y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE);
  return { cx, cy, key: chunkKey(cx, cy), index };
}

/** What a card of a session's board stands for (design/session.md); a handout without a map is the session's own. */
export type SessionCardOf =
  | { Character: CharacterId }
  | { Map: SessionMapId }
  | { Handout: { map: SessionMapId | null; file: string } }
  | { Area: { map: SessionMapId; id: AreaId } }
  | { Point: { map: SessionMapId; id: ObjectId } }
  | { Note: string }
  | { Frame: string };

/** An edit of a session: `old: null` adds, `new: null` removes. */
export type SessionCommand = { type: "EditCharacter"; old: Character | null; new: Character | null } | { type: "EditHandout"; old: Handout | null; new: Handout | null } | BoardCommand<SessionCardOf>;
