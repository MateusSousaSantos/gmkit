import { CHUNK_SIZE, chunkKey, splitTile } from "./types";
import type { Command, EdgeCoord, EdgeWall, Layer, LayerId, LayerView, Light, LightId, MapData, MapSettings, Terrain, TerrainId } from "./types";

/** Frontend copy of the map. Rust owns the truth; this only applies what Rust sends. */
export interface LayerMirror extends Omit<Layer, "tiles" | "walls"> {
  chunks: Map<string, (TerrainId | null)[]>;
  wall_types: NonNullable<Layer["wall_types"]>;
  /** Per chunk: top edges of its cells, then left edges, then corners (design/walls.md). */
  wallChunks: Map<string, (EdgeWall | null)[]>;
}

const CELLS = CHUNK_SIZE * CHUNK_SIZE;

/** Chunk key and index of an edge in its `wallChunks` entry. */
const splitEdge = ({ cell: [x, y], side }: EdgeCoord) => {
  const { key, index } = splitTile(x, y);
  return { key, index: index + (side === "Top" ? 0 : side === "Left" ? CELLS : 2 * CELLS) };
};

export interface MirrorListener {
  /** A single data cell changed. */
  cell?(layer: LayerId, x: number, y: number): void;
  /** A single edge wall or corner piece changed. */
  edge?(layer: LayerId, edge: EdgeCoord): void;
  /** Layers or terrains were added, removed, reordered or edited, or the map was replaced. */
  structure?(): void;
  /** A layer's name, opacity, visibility or lock changed; tiles and terrains did not. */
  props?(layer: LayerId): void;
  /** Map settings changed; `prev` is what they were (design/map-settings.md). */
  settings?(prev: MapSettings): void;
  /** A light was added, changed or removed (`null` = the whole list, e.g. on load). */
  light?(id: LightId | null): void;
  /** A command from Rust was applied (Rust's state now matches the mirror). */
  applied?(): void;
}

const toMirror = ({ tiles, walls, wall_types, ...meta }: Layer): LayerMirror => ({
  ...meta,
  chunks: new Map(tiles.map(([[cx, cy], t]) => [chunkKey(cx, cy), t])),
  wall_types: wall_types ?? [],
  wallChunks: new Map((walls ?? []).map(([[cx, cy], w]) => [chunkKey(cx, cy), w])),
});

export class MapMirror {
  layers: LayerMirror[] = [];
  settings: MapSettings = { name: "", seed: 0, variation: 1, ambient: 0xffffff, ambient_level: 1 };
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
    this.settings = map.settings;
    this.notify("structure");
    this.listeners.forEach((s) => s.light?.(null));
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

  getWall(layer: LayerId | LayerMirror, edge: EdgeCoord): EdgeWall | null {
    const l = typeof layer === "number" ? this.layer(layer) : layer;
    const { key, index } = splitEdge(edge);
    return l?.wallChunks.get(key)?.[index] ?? null;
  }

  setWall(layer: LayerId, edge: EdgeCoord, wall: EdgeWall | null) {
    const l = this.layer(layer);
    if (!l) return;
    const { key, index } = splitEdge(edge);
    let chunk = l.wallChunks.get(key);
    if (!chunk) {
      if (wall === null) return;
      chunk = new Array(3 * CELLS).fill(null);
      l.wallChunks.set(key, chunk);
    }
    chunk[index] = wall;
    if (wall === null && chunk.every((w) => w === null)) l.wallChunks.delete(key);
    this.listeners.forEach((s) => s.edge?.(layer, edge));
  }

  /** Saved, not undoable state from Rust's `map:layer-view` (design/layers-ui.md). */
  setView({ layer, visible, locked }: LayerView) {
    this.setProps(layer, { visible, locked });
  }

  /** Live opacity while a slider moves; an `EditLayer` command commits it. */
  preview(layer: LayerId, props: Partial<Pick<LayerMirror, "opacity">>) {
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

  /** Every light with its layer, bottom layer first. */
  allLights() {
    return this.layers.flatMap((layer) => layer.lights.map((light) => ({ layer, light })));
  }

  light(id: LightId) {
    return this.lightLayer(id)?.lights.find((l) => l.id === id);
  }

  /** The layer holding light `id`. */
  lightLayer(id: LightId) {
    return this.layers.find((l) => l.lights.some((x) => x.id === id));
  }

  /** Puts `light` in place of the one with its id on `layer` (adding it if new), or removes light `id`. Also previews drags. */
  setLight(layer: LayerId, id: LightId, light: Light | null) {
    const lights = this.layer(layer)?.lights;
    if (!lights) return;
    const i = lights.findIndex((l) => l.id === id);
    if (light && i >= 0) lights[i] = light;
    else if (light) lights.push(light);
    else if (i >= 0) lights.splice(i, 1);
    else return;
    this.listeners.forEach((s) => s.light?.(id));
  }

  /** Live settings while a slider moves; an `EditMap` command commits them. */
  previewSettings(settings: MapSettings) {
    this.setSettings(settings);
  }

  private setSettings(settings: MapSettings) {
    const prev = this.settings;
    this.settings = settings;
    this.listeners.forEach((s) => s.settings?.(prev));
  }

  private setProps(id: LayerId, props: Partial<LayerMirror>) {
    const l = this.layer(id);
    if (!l) return;
    Object.assign(l, props);
    this.listeners.forEach((s) => s.props?.(id));
  }

  apply(cmd: Command) {
    if (this.applyOne(cmd)) this.notify("structure");
    this.notify("applied");
  }

  /** Applies without notifying; true if layers or terrains changed. */
  private applyOne(cmd: Command): boolean {
    switch (cmd.type) {
      case "Batch":
        return cmd.commands.map((c) => this.applyOne(c)).some(Boolean);
      case "PaintCells":
        for (const c of cmd.cells) this.set(cmd.layer, c.pos[0], c.pos[1], c.new);
        break;
      case "PaintEdges":
        for (const e of cmd.edges) this.setWall(cmd.layer, e.edge, e.new);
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
      case "EditMap":
        this.setSettings(cmd.new);
        break;
      case "EditLight": {
        const light = cmd.new ?? cmd.old;
        if (light) this.setLight(cmd.layer, light.id, cmd.new);
        break;
      }
    }
    return cmd.type !== "PaintCells" && cmd.type !== "PaintEdges" && cmd.type !== "EditLayer" && cmd.type !== "EditMap" && cmd.type !== "EditLight";
  }

  private notify(event: "structure" | "applied") {
    this.listeners.forEach((s) => s[event]?.());
  }
}

/** Layer metadata without tiles, for commands where Rust fills in the contents. */
export const layerMeta = ({ chunks: _, wallChunks: __, ...meta }: LayerMirror): Layer => ({ ...meta, tiles: [], walls: [], lights: [] });
