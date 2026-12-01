// Mirrors the serde shapes in src-tauri/src/{map,command}.rs.

export const CHUNK_SIZE = 32;

export type TileId = number;
export type Tile = TileId | null;
export type LayerId = number;
export type TileCoord = [number, number];
export type ChunkCoord = [number, number];

export interface Layer {
  id: LayerId;
  name: string;
  visible: boolean;
  opacity: number;
  gm_only: boolean;
  tiles: [ChunkCoord, Tile[]][];
}

export interface MapData {
  name: string;
  layers: Layer[];
}

export interface Cell {
  pos: TileCoord;
  old: Tile;
  new: Tile;
}

export type Command =
  | { type: "PaintTiles"; layer: LayerId; cells: Cell[] }
  | { type: "AddLayer"; index: number; layer: Layer }
  | { type: "RemoveLayer"; index: number; layer: Layer }
  | { type: "ReorderLayer"; from: number; to: number };

export const chunkKey = (cx: number, cy: number) => `${cx},${cy}`;

/** Tile coord → chunk coord + row-major index. Floor/mod keep negatives correct. */
export function splitTile(x: number, y: number) {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const index = (y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE);
  return { cx, cy, key: chunkKey(cx, cy), index };
}
