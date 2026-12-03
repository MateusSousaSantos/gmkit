import { CHUNK_SIZE, chunkKey, splitTile } from "./types";
import type { Command, Layer, LayerId, LayerView, MapData, Terrain, TerrainId } from "./types";

/** Frontend copy of the map. Rust owns the truth; this only applies what Rust sends. */
export interface LayerMirror extends Omit<Layer, "tiles"> {
  chunks: Map<string, (TerrainId | null)[]>;
}

export interface MirrorListener {
  /** A single data cell changed. */
  cell?(layer: LayerId, x: number, y: number): void;
  /** Layers or terrains were added, removed, reordered or edited, or the map was replaced. */
  structure?(): void;
  /** A layer's name, opacity, variation, visibility or lock changed; tiles and terrains did not. */
  props?(layer: LayerId): void;
  /** A command from Rust was applied (Rust's state now matches the mirror). */
  applied?(): void;
}

const toMirror = ({ tiles, ...meta }: Layer): LayerMirror => ({
  ...meta,
  chunks: new Map(tiles.map(([[cx, cy], t]) => [chunkKey(cx, cy), t])),
});

export class MapMirror {
  layers: LayerMirror[] = [];
  seed = 0;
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
    this.seed = map.seed;
    this.notify("structure");
  }

  get(layer: LayerId | LayerMirror, x: number, y: number): TerrainId | null {
    const l = typeof layer === "number" ? this.layer(layer) : layer;
    const { key, index } = splitTile(x, y);
    return l?.chunks.get(key)?.[index] ?? null;
  }

  set(layer: LayerId, x: number, y: number, terrain: TerrainId | null) {
    const l = this.layer(layer);
    if (!l) return;
    const { key, index } = splitTile(x, y);
    let chunk = l.chunks.get(key);
    if (!chunk) {
      if (terrain === null) return;
      chunk = new Array(CHUNK_SIZE * CHUNK_SIZE).fill(null);
      l.chunks.set(key, chunk);
    }
    if (chunk[index] === terrain) return;
    chunk[index] = terrain;
    if (terrain === null && chunk.every((t) => t === null)) l.chunks.delete(key);
    this.listeners.forEach((s) => s.cell?.(layer, x, y));
  }

  /** Saved, not undoable state from Rust's `map:layer-view` (design/layers-ui.md). */
  setView({ layer, visible, locked }: LayerView) {
    this.setProps(layer, { visible, locked });
  }

  /** Live opacity or variation while a slider moves; an `EditLayer` command commits it. */
  preview(layer: LayerId, props: Partial<Pick<LayerMirror, "opacity" | "variation">>) {
    this.setProps(layer, props);
  }

  /** Live terrain edit while a slider moves; an `EditTerrain` command commits it. */
  previewTerrain(layer: LayerId, terrain: Terrain) {
    const terrains = this.layer(layer)?.terrains;
    const i = terrains?.findIndex((t) => t.id === terrain.id) ?? -1;
    if (!terrains || i < 0) return;
    terrains[i] = terrain;
    this.notify("structure");
  }

  private setProps(id: LayerId, props: Partial<LayerMirror>) {
    const l = this.layer(id);
    if (!l) return;
    Object.assign(l, props);
    this.listeners.forEach((s) => s.props?.(id));
  }

  apply(cmd: Command) {
    switch (cmd.type) {
      case "PaintCells":
        for (const c of cmd.cells) this.set(cmd.layer, c.pos[0], c.pos[1], c.new);
        break;
      case "AddLayer":
        this.layers.splice(cmd.index, 0, toMirror(cmd.layer));
        break;
      case "RemoveLayer":
        this.layers.splice(cmd.index, 1);
        break;
      case "ReorderLayer":
        this.layers.splice(cmd.to, 0, ...this.layers.splice(cmd.from, 1));
        break;
      case "EditTerrain": {
        const terrains = this.layer(cmd.layer)?.terrains;
        const i = terrains?.findIndex((t) => t.id === cmd.new.id) ?? -1;
        if (terrains && i >= 0) terrains[i] = cmd.new;
        break;
      }
      case "EditLayer":
        this.setProps(cmd.layer, cmd.new);
        break;
    }
    if (cmd.type !== "PaintCells" && cmd.type !== "EditLayer") this.notify("structure");
    this.notify("applied");
  }

  private notify(event: "structure" | "applied") {
    this.listeners.forEach((s) => s[event]?.());
  }
}

/** Layer metadata without tiles, for commands where Rust fills in the contents. */
export const layerMeta = ({ chunks: _, ...meta }: LayerMirror): Layer => ({ ...meta, tiles: [] });
