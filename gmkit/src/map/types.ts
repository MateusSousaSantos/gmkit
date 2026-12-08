// Mirrors the serde shapes in src-tauri/src/{map,command,edges}.rs.

export const CHUNK_SIZE = 32;

export type TerrainId = number;
export type WallTypeId = number;
export type LayerId = number;
export type LibraryId = string;
export type TileCoord = [number, number];
export type ChunkCoord = [number, number];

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
}

export interface WallType {
  id: WallTypeId;
  name: string;
  atlas: LibraryId | null;
  /** 0xRRGGBB, used when there is no atlas. */
  color: number;
  tag: string;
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
}

/** Map-wide options (design/map-settings.md). */
export interface MapSettings {
  name: string;
  /** Seeds cosmetic randomness (noise tint, tile variants). */
  seed: number;
  /** Noise tint strength on every terrain layer, 0–1 (design/tile-variety.md). */
  variation: number;
}

export interface MapData {
  settings: MapSettings;
  layers: Layer[];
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

export type Command =
  | { type: "PaintCells"; layer: LayerId; cells: Cell[] }
  | { type: "PaintEdges"; layer: LayerId; edges: EdgeChange[] }
  | { type: "AddLayer"; index: number; layer: Layer }
  | { type: "RemoveLayer"; index: number; layer: Layer }
  | { type: "ReorderLayer"; from: number; to: number }
  | { type: "EditTerrain"; layer: LayerId; old: Terrain; new: Terrain }
  | { type: "EditLayer"; layer: LayerId; old: LayerProps; new: LayerProps }
  | { type: "EditMap"; old: MapSettings; new: MapSettings }
  /** Several commands as one undo step (e.g. erasing tiles and walls together). */
  | { type: "Batch"; commands: Command[] };

/** Mirrors `LibraryEntry` in library.rs. */
export interface LibraryEntry {
  name: string;
  kind: "TerrainAtlas" | "Prop";
  file: string;
  tag: string;
  /** Terrain atlases: library id of the `<atlas>_variants` sheet (3×3 alternate full tiles). */
  variants?: LibraryId;
  /** Terrain atlases: weight of each variant, row by row. Missing = all equal. */
  variant_weights?: number[];
  /** Terrain atlases: full tiles may be mirrored horizontally. */
  flip?: boolean;
}

/** Segment between grid vertices that blocks light and/or movement. */
export interface Edge {
  a: [number, number];
  b: [number, number];
  blocks_light: boolean;
  blocks_move: boolean;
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
