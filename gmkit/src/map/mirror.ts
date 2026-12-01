import { CHUNK_SIZE, chunkKey, splitTile } from "./types";
import type { Command, Layer, LayerId, MapData, Tile } from "./types";

/** Frontend copy of the map. Rust owns the truth; this only applies what Rust sends. */
export interface LayerMirror extends Omit<Layer, "tiles"> {
  chunks: Map<string, Tile[]>;
}

export interface MirrorListener {
  /** A single cell changed. */
  cell?(layer: LayerId, key: string, index: number, tile: Tile): void;
  /** Layers were added, removed, reordered, toggled or the whole map was replaced. */
  structure?(): void;
}

const toMirror = ({ tiles, ...meta }: Layer): LayerMirror => ({
  ...meta,
  chunks: new Map(tiles.map(([[cx, cy], t]) => [chunkKey(cx, cy), t])),
});

export class MapMirror {
  layers: LayerMirror[] = [];
  private listeners = new Set<MirrorListener>();

  subscribe(l: MirrorListener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  layer(id: LayerId) {
    return this.layers.find((l) => l.id === id);
  }

  load(map: MapData) {
    this.layers = map.layers.map(toMirror);
    this.notifyStructure();
  }

  get(layer: LayerId, x: number, y: number): Tile {
    const { key, index } = splitTile(x, y);
    return this.layer(layer)?.chunks.get(key)?.[index] ?? null;
  }

  set(layer: LayerId, x: number, y: number, tile: Tile) {
    const l = this.layer(layer);
    if (!l) return;
    const { key, index } = splitTile(x, y);
    let chunk = l.chunks.get(key);
    if (!chunk) {
      if (tile === null) return;
      chunk = new Array(CHUNK_SIZE * CHUNK_SIZE).fill(null);
      l.chunks.set(key, chunk);
    }
    if (chunk[index] === tile) return;
    chunk[index] = tile;
    if (tile === null && chunk.every((t) => t === null)) l.chunks.delete(key);
    this.listeners.forEach((s) => s.cell?.(layer, key, index, tile));
  }

  /** View-only state (not a command, see design/layers.md). */
  setVisible(layer: LayerId, visible: boolean) {
    const l = this.layer(layer);
    if (l) l.visible = visible;
    this.notifyStructure();
  }

  apply(cmd: Command) {
    switch (cmd.type) {
      case "PaintTiles":
        for (const c of cmd.cells) this.set(cmd.layer, c.pos[0], c.pos[1], c.new);
        return;
      case "AddLayer":
        this.layers.splice(cmd.index, 0, toMirror(cmd.layer));
        break;
      case "RemoveLayer":
        this.layers.splice(cmd.index, 1);
        break;
      case "ReorderLayer":
        this.layers.splice(cmd.to, 0, ...this.layers.splice(cmd.from, 1));
        break;
    }
    this.notifyStructure();
  }

  private notifyStructure() {
    this.listeners.forEach((s) => s.structure?.());
  }
}

/** Layer metadata without tiles, for commands where Rust fills in the contents. */
export const layerMeta = ({ chunks: _, ...meta }: LayerMirror): Layer => ({ ...meta, tiles: [] });
