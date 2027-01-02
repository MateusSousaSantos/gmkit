import { api } from "./api";
import type { Cast } from "./cast";
import { SLOT_SIDE } from "./grass";
import { decodeSlots } from "./slots";
import { CHUNK_SIZE, chunkKey, parseKey, splitTile } from "./types";
import type { Area, AreaId, Board, Card, Character, CharacterId, Command, EdgeCoord, EdgeWall, Handout, Layer, LayerId, LayerView, Light, Line, Look, MapData, MapObject, MapSettings, ObjectId, OpeningType, PlantTypeId, SlotCoord, Terrain, TerrainId, TileCoord, Weather } from "./types";

/** Frontend copy of the map. Rust owns the truth; this only applies what Rust sends. */
export interface LayerMirror extends Omit<Layer, "tiles" | "walls" | "grass" | "trees"> {
  chunks: Map<string, (TerrainId | null)[]>;
  wall_types: NonNullable<Layer["wall_types"]>;
  /** Per chunk: top edges of its cells, then left edges, then corners (design/walls.md). */
  wallChunks: Map<string, (EdgeWall | null)[]>;
  opening_types: NonNullable<Layer["opening_types"]>;
  grass_types: NonNullable<Layer["grass_types"]>;
  /** Per chunk: the grass type of each slot, row by row, 0 = empty (design/grass.md). */
  grassChunks: Map<string, Uint8Array>;
  tree_types: NonNullable<Layer["tree_types"]>;
  /** Per chunk: the tree type of each cell, row by row, 0 = none (design/trees.md). */
  treeChunks: Map<string, Uint8Array>;
}

const CELLS = CHUNK_SIZE * CHUNK_SIZE;

/** Chunk key and index of an edge in its `wallChunks` entry. */
const splitEdge = ({ cell: [x, y], side }: EdgeCoord) => {
  const { key, index } = splitTile(x, y);
  return { key, index: index + (side === "Top" ? 0 : side === "Left" ? CELLS : 2 * CELLS) };
};

/** Chunk key and index of a slot in its `grassChunks` entry. */
const splitSlot = ([i, j]: SlotCoord) => {
  const [cx, cy] = [Math.floor(i / SLOT_SIDE), Math.floor(j / SLOT_SIDE)];
  return { key: chunkKey(cx, cy), index: (j - cy * SLOT_SIDE) * SLOT_SIDE + (i - cx * SLOT_SIDE) };
};

export interface MirrorListener {
  /** A single data cell changed. */
  cell?(layer: LayerId, x: number, y: number): void;
  /** A single edge wall or corner piece changed. */
  edge?(layer: LayerId, edge: EdgeCoord): void;
  /** A grass slot in chunk `key` changed. */
  grass?(layer: LayerId, key: string): void;
  /** A tree of the layer changed. */
  tree?(layer: LayerId): void;
  /** Layers or terrains were added, removed, reordered or edited, or the map was replaced. */
  structure?(): void;
  /** A layer's name, opacity, visibility or lock changed; tiles and terrains did not. */
  props?(layer: LayerId): void;
  /** Map settings changed; `prev` is what they were (design/map-settings.md). */
  settings?(prev: MapSettings): void;
  /** An object (prop or light) was added, changed, moved or removed (`null` = all, e.g. on load). */
  object?(id: ObjectId | null): void;
  /** An area's cell changed. */
  areaCell?(x: number, y: number): void;
  /** An area was added, changed or removed (`null` = all, e.g. on load). */
  area?(id: AreaId | null): void;
  /** The playable area changed. */
  playArea?(): void;
  /** A Look was added, changed or removed. */
  looks?(): void;
  /** The list of handouts changed. */
  handouts?(): void;
  /** A PC or NPC was added, changed, moved or deleted (`null` = all, e.g. on load). */
  character?(id: CharacterId | null): void;
  /** A card or line on the board changed. */
  board?(): void;
  /** A layer was shown or hidden: hidden layers cast no shadows. */
  visible?(): void;
  /** A command from Rust was applied (Rust's state now matches the mirror). */
  applied?(): void;
}

const toMirror = ({ tiles, walls, wall_types, opening_types, grass, grass_types, trees, tree_types, ...meta }: Layer): LayerMirror => ({
  ...meta,
  chunks: new Map(tiles.map(([[cx, cy], t]) => [chunkKey(cx, cy), t])),
  wall_types: wall_types ?? [],
  wallChunks: new Map((walls ?? []).map(([[cx, cy], w]) => [chunkKey(cx, cy), w])),
  opening_types: opening_types ?? [],
  grass_types: grass_types ?? [],
  grassChunks: new Map((grass ?? []).map(([[cx, cy], g]) => [chunkKey(cx, cy), decodeSlots(g, SLOT_SIDE * SLOT_SIDE)])),
  tree_types: tree_types ?? [],
  treeChunks: new Map((trees ?? []).map(([[cx, cy], t]) => [chunkKey(cx, cy), decodeSlots(t, CELLS)])),
});

export class MapMirror implements Cast {
  layers: LayerMirror[] = [];
  settings: MapSettings = { name: "", seed: 0, variation: 1, time: 12, north: 0, custom_sky: false, sun: 0xffffff, sun_level: 0.55, ambient: 0xc8d4f0, ambient_level: 0.45, weather: NO_WEATHER, barrier_color: 0x3c4454 };
  areas: Area[] = [];
  /** Per chunk: the area of each cell (design/areas.md). */
  areaChunks = new Map<string, (AreaId | null)[]>();
  /** Bumped by anything that can move an area's outline: its cells, areas, tiles, terrains or a layer's visibility (canvas/areas.ts areaShape). */
  shapeVersion = 0;
  /** Playable cells: a bit per cell, a number per row; empty = no limit (design/fog-barrier.md). */
  playChunks = new Map<string, Uint32Array>();
  /** Bumped when the playable area changes. */
  playVersion = 0;
  /** Files the GM can hand to players (design/prepare.md, Handouts). */
  handouts: Handout[] = [];
  /** Saved moments: time, colors and weather (design/play.md). */
  looks: Look[] = [];
  /** PCs and NPCs, oldest first (design/tokens.md). */
  characters: Character[] = [];
  /** The GM's plan of the story (design/board.md). */
  board: Board = { cards: [], lines: [] };
  private drawn: { version: number; ids: Set<AreaId> } | null = null;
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
    this.areas = map.areas;
    this.areaChunks = new Map(map.area_cells.map(([[cx, cy], a]) => [chunkKey(cx, cy), a]));
    this.playChunks = new Map(map.play_area.map(([[cx, cy], rows]) => [chunkKey(cx, cy), Uint32Array.from(rows)]));
    this.playVersion++;
    this.handouts = map.handouts;
    this.looks = [...map.looks].sort((a, b) => a.id - b.id);
    this.characters = [...map.characters].sort((a, b) => a.id - b.id);
    this.board = map.board;
    this.notify("structure");
    this.listeners.forEach((s) => s.playArea?.());
    this.listeners.forEach((s) => s.object?.(null));
    this.listeners.forEach((s) => s.area?.(null));
    this.listeners.forEach((s) => s.character?.(null));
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
    this.shapeVersion++;
    if (terrain === null && chunk.every((t) => t === null)) l.chunks.delete(key);
    this.listeners.forEach((s) => s.cell?.(layer, x, y));
  }

  getWall(layer: LayerId | LayerMirror, edge: EdgeCoord): EdgeWall | null {
    const l = typeof layer === "number" ? this.layer(layer) : layer;
    const { key, index } = splitEdge(edge);
    return l?.wallChunks.get(key)?.[index] ?? null;
  }

  /** The type of the door or window in a wall, if it has one. */
  openingType(layer: LayerMirror, wall: EdgeWall | null): OpeningType | undefined {
    return wall?.opening && layer.opening_types.find((t) => t.id === wall.opening!.ty);
  }

  /** Whether light stops at the whole edge: a wall that is solid, or whose door is shut and not glass. */
  wallStopsLight(layer: LayerMirror, edge: EdgeCoord): boolean {
    const wall = this.getWall(layer, edge);
    const type = this.openingType(layer, wall);
    return !!wall && (!type || (type.blocks_light && wall.opening!.open === 0));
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
    this.shapeVersion++;
    if (wall === null && chunk.every((w) => w === null)) l.wallChunks.delete(key);
    this.listeners.forEach((s) => s.edge?.(layer, edge));
  }

  getGrass(layer: LayerId | LayerMirror, slot: SlotCoord): PlantTypeId {
    const l = typeof layer === "number" ? this.layer(layer) : layer;
    const { key, index } = splitSlot(slot);
    return l?.grassChunks.get(key)?.[index] ?? 0;
  }

  setGrass(layer: LayerId, slot: SlotCoord, type: PlantTypeId) {
    const l = this.layer(layer);
    if (!l) return;
    const { key, index } = splitSlot(slot);
    let chunk = l.grassChunks.get(key);
    if (!chunk) {
      if (type === 0) return;
      l.grassChunks.set(key, (chunk = new Uint8Array(SLOT_SIDE * SLOT_SIDE)));
    }
    if (chunk[index] === type) return;
    chunk[index] = type;
    if (type === 0 && chunk.every((t) => t === 0)) l.grassChunks.delete(key);
    this.listeners.forEach((s) => s.grass?.(layer, key));
  }

  getTree(layer: LayerId | LayerMirror, [x, y]: TileCoord): PlantTypeId {
    const l = typeof layer === "number" ? this.layer(layer) : layer;
    const { key, index } = splitTile(x, y);
    return l?.treeChunks.get(key)?.[index] ?? 0;
  }

  setTree(layer: LayerId, [x, y]: TileCoord, type: PlantTypeId) {
    const l = this.layer(layer);
    if (!l) return;
    const { key, index } = splitTile(x, y);
    let chunk = l.treeChunks.get(key);
    if (!chunk) {
      if (type === 0) return;
      l.treeChunks.set(key, (chunk = new Uint8Array(CELLS)));
    }
    if (chunk[index] === type) return;
    chunk[index] = type;
    if (type === 0 && chunk.every((t) => t === 0)) l.treeChunks.delete(key);
    this.listeners.forEach((s) => s.tree?.(layer));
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

  /** Every object with its layer and index, bottom first. */
  allObjects() {
    return this.layers.flatMap((layer) => layer.objects.map((object, index) => ({ layer, object, index })));
  }

  /** Every light part placed in the world, with its layer, bottom first. */
  allLights() {
    return this.allObjects().flatMap(({ layer, object }) => {
      const light = lightOf(object);
      return light ? [{ layer, light }] : [];
    });
  }

  object(id: ObjectId) {
    return this.objectLayer(id)?.objects.find((o) => o.id === id);
  }

  /** The layer holding object `id`. */
  objectLayer(id: ObjectId) {
    return this.layers.find((l) => l.objects.some((o) => o.id === id));
  }

  /** Puts `object` in place of the one with its id on `layer` (inserting it at `index` if new, default on top),
   * or removes object `id`. Also previews drags and sliders. */
  setObject(layer: LayerId, id: ObjectId, object: MapObject | null, index?: number) {
    const objects = this.layer(layer)?.objects;
    if (!objects) return;
    const i = objects.findIndex((o) => o.id === id);
    if (object && i >= 0) objects[i] = object;
    else if (object) objects.splice(index ?? objects.length, 0, object);
    else if (i >= 0) objects.splice(i, 1);
    else return;
    this.listeners.forEach((s) => s.object?.(id));
  }

  area(id: AreaId) {
    return this.areas.find((a) => a.id === id);
  }

  /** The area whose ambient, roof and color apply: a room's building, else the area itself. */
  rootArea(id: AreaId) {
    const a = this.area(id);
    return a?.parent != null ? this.area(a.parent) : a;
  }

  /** Revealed: the room or its building is open. */
  isOpen(id: AreaId) {
    return !!(this.area(id)?.open || this.rootArea(id)?.open);
  }

  /** Rooms of an area, in list order. */
  roomsOf(id: AreaId) {
    return this.areas.filter((a) => a.parent === id);
  }

  /** Areas that have cells, their own or a room's. One without is only a name to group points of interest (design/prepare.md). */
  drawnAreas(): Set<AreaId> {
    if (this.drawn?.version !== this.shapeVersion) {
      const ids = new Set<AreaId>();
      for (const chunk of this.areaChunks.values()) for (const a of chunk) if (a !== null) ids.add(a);
      for (const a of this.areas) if (a.parent !== null && ids.has(a.id)) ids.add(a.parent);
      this.drawn = { version: this.shapeVersion, ids };
    }
    return this.drawn.ids;
  }

  areaAt(x: number, y: number): AreaId | null {
    const { key, index } = splitTile(x, y);
    return this.areaChunks.get(key)?.[index] ?? null;
  }

  setAreaAt(x: number, y: number, area: AreaId | null) {
    const { key, index } = splitTile(x, y);
    let chunk = this.areaChunks.get(key);
    if (!chunk) {
      if (area === null) return;
      chunk = new Array(CELLS).fill(null);
      this.areaChunks.set(key, chunk);
    }
    if (chunk[index] === area) return;
    chunk[index] = area;
    this.shapeVersion++;
    if (area === null && chunk.every((a) => a === null)) this.areaChunks.delete(key);
    this.listeners.forEach((s) => s.areaCell?.(x, y));
  }

  playable(x: number, y: number): boolean {
    const { key, index } = splitTile(x, y);
    const rows = this.playChunks.get(key);
    return !!rows && ((rows[Math.floor(index / CHUNK_SIZE)] >>> index % CHUNK_SIZE) & 1) === 1;
  }

  setPlayable(x: number, y: number, on: boolean) {
    if (this.playable(x, y) === on) return;
    const { key, index } = splitTile(x, y);
    let rows = this.playChunks.get(key);
    if (!rows) this.playChunks.set(key, (rows = new Uint32Array(CHUNK_SIZE)));
    rows[Math.floor(index / CHUNK_SIZE)] ^= 1 << index % CHUNK_SIZE;
    if (!on && rows.every((r) => r === 0)) this.playChunks.delete(key);
    this.playVersion++;
    this.listeners.forEach((s) => s.playArea?.());
  }

  /** Every playable cell. */
  playCells() {
    const cells: TileCoord[] = [];
    for (const [key, rows] of this.playChunks) {
      const [cx, cy] = parseKey(key);
      rows.forEach((row, y) => {
        for (let x = 0; x < CHUNK_SIZE; x++) if ((row >>> x) & 1) cells.push([cx * CHUNK_SIZE + x, cy * CHUNK_SIZE + y]);
      });
    }
    return cells;
  }

  /** Puts `area` in place of the one with its id (adding it if new), or removes area `id`. Also previews the area dialog. */
  setArea(id: AreaId, area: Area | null) {
    const i = this.areas.findIndex((a) => a.id === id);
    if (area && i >= 0) this.areas[i] = area;
    else if (area) this.areas.push(area);
    else if (i >= 0) this.areas.splice(i, 1);
    else return;
    this.shapeVersion++;
    this.listeners.forEach((s) => s.area?.(id));
  }

  character(id: CharacterId) {
    return this.characters.find((c) => c.id === id);
  }

  /** Puts `character` in place of the one with its id (adding it if new), or removes it. Also previews drags and sliders. */
  setCharacter(id: CharacterId, character: Character | null) {
    this.characters = swap(this.characters, id, character);
    this.listeners.forEach((s) => s.character?.(id));
  }

  saveCharacter(old: Character | null, next: Character | null): Promise<unknown> {
    const id = (next ?? old)!.id;
    this.setCharacter(id, next);
    return api.apply({ type: "EditCharacter", old, new: next }).catch((e) => {
      this.setCharacter(id, old);
      throw e;
    });
  }

  /** Changes several characters as one undo step; shown at once and put back if Rust refuses. */
  saveCharacters(edits: { old: Character; new: Character }[]): Promise<unknown> {
    if (!edits.length) return Promise.resolve();
    for (const e of edits) this.setCharacter(e.old.id, e.new);
    return api.apply({ type: "Batch", commands: edits.map((e) => ({ type: "EditCharacter", ...e })) }).catch((err) => {
      for (const e of edits) this.setCharacter(e.old.id, e.old);
      throw err;
    });
  }

  readonly readPicture = api.readCharacterPicture;
  readonly importPicture = api.importCharacterPicture;

  /** Puts `card` in place of the one with its id (adding it if new), or takes card `id` off the board. */
  setCard(id: number, card: Card | null) {
    this.board = { ...this.board, cards: swap(this.board.cards, id, card) };
    this.listeners.forEach((s) => s.board?.());
  }

  setLine(id: number, line: Line | null) {
    this.board = { ...this.board, lines: swap(this.board.lines, id, line) };
    this.listeners.forEach((s) => s.board?.());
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
    const toggled = props.visible !== undefined && props.visible !== l.visible;
    Object.assign(l, props);
    if (toggled) this.shapeVersion++;
    this.listeners.forEach((s) => s.props?.(id));
    if (toggled) this.listeners.forEach((s) => s.visible?.());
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
      case "PaintPlants":
        for (const g of cmd.grass) this.setGrass(cmd.layer, g.pos, g.new);
        for (const t of cmd.trees) this.setTree(cmd.layer, t.pos, t.new);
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
      case "EditObject": {
        const o = cmd.new ?? cmd.old;
        if (o) this.setObject(cmd.layer, o.id, cmd.new, cmd.index);
        break;
      }
      case "MoveObject": {
        const [o] = this.layer(cmd.from_layer)?.objects.splice(cmd.from, 1) ?? [];
        if (!o) break;
        this.layer(cmd.to_layer)?.objects.splice(cmd.to, 0, o);
        this.listeners.forEach((s) => s.object?.(o.id));
        break;
      }
      case "EditArea": {
        const area = cmd.new ?? cmd.old;
        if (area) this.setArea(area.id, cmd.new);
        break;
      }
      case "EditHandout": {
        const { old, new: next } = cmd;
        const rest = this.handouts.filter((h) => h.file !== (next ?? old)?.file);
        this.handouts = next ? [...rest, next] : rest;
        this.listeners.forEach((s) => s.handouts?.());
        break;
      }
      case "EditLook": {
        const look = cmd.new ?? cmd.old;
        if (look) this.looks = swap(this.looks, look.id, cmd.new);
        this.listeners.forEach((s) => s.looks?.());
        break;
      }
      case "EditCharacter": {
        const c = cmd.new ?? cmd.old;
        if (c) this.setCharacter(c.id, cmd.new);
        break;
      }
      case "EditCard": {
        const card = cmd.new ?? cmd.old;
        if (card) this.setCard(card.id, cmd.new);
        break;
      }
      case "EditLine": {
        const line = cmd.new ?? cmd.old;
        if (line) this.setLine(line.id, cmd.new);
        break;
      }
      case "PaintAreas":
        for (const c of cmd.cells) this.setAreaAt(c.pos[0], c.pos[1], c.new);
        break;
      case "PaintPlayArea":
        for (const c of cmd.cells) this.setPlayable(c.pos[0], c.pos[1], c.new);
        break;
    }
    const local = ["PaintCells", "PaintEdges", "PaintPlants", "EditLayer", "EditMap", "EditObject", "MoveObject", "EditArea", "PaintAreas", "PaintPlayArea", "EditHandout", "EditLook", "EditCharacter", "EditCard", "EditLine"];
    return !local.includes(cmd.type);
  }

  private notify(event: "structure" | "applied") {
    if (event === "structure") this.shapeVersion++;
    this.listeners.forEach((s) => s[event]?.());
  }
}

/** `list` with `item` in place of the one with its id, sorted by id; null takes `id` out. */
export const swap = <T extends { id: number }>(list: T[], id: number, item: T | null) => {
  const rest = list.filter((t) => t.id !== id);
  return item ? [...rest, item].sort((a, b) => a.id - b.id) : rest;
};

/** Layer metadata without tiles, for commands where Rust fills in the contents. */
export const layerMeta = ({ chunks: _, wallChunks: __, grassChunks: ___, treeChunks: ____, ...meta }: LayerMirror): Layer => ({ ...meta, tiles: [], walls: [], grass: [], trees: [], objects: [] });

/** World position of a point `offset` tiles from an object's center, after its rotation and scale. */
export function objectPoint(o: MapObject, [dx, dy]: [number, number]): [number, number] {
  const a = (o.rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [o.pos[0] + (dx * c - dy * s) * o.scale, o.pos[1] + (dx * s + dy * c) * o.scale];
}

/** An object's light part as placed in the world, or null if it has none. */
export function lightOf(o: MapObject): Light | null {
  if (!o.light) return null;
  const { offset, ...light } = o.light;
  return { ...light, id: o.id, pos: objectPoint(o, offset), hidden: o.hidden };
}

/** Only a point of interest: a described place without a prop, light or effect (design/prepare.md). */
export const barePoint = (o: Pick<MapObject, "sprite" | "light" | "particles" | "point">) => !!o.point && !o.sprite && !o.light && !o.particles;

/** An object's display name: its own, the prop's, the effect's, "Light <id>" or "Point <number>". */
export function objectName(o: MapObject, propName?: string, effectName?: string) {
  return o.name ?? propName ?? (o.sprite ? "Prop" : o.light ? `Light ${o.id}` : o.particles ? (effectName ?? `Effect ${o.id}`) : `Point ${o.point?.number ?? ""}`);
}

/** Clear, calm weather (design/weather.md). */
export const NO_WEATHER: Weather = { precip: "None", amount: 0.5, storm: false, fog: 0, wind_dir: 90, wind: 0.2 };
