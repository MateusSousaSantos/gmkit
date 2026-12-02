import { Application, Container, Graphics, Sprite, Texture, TextureSource } from "pixi.js";
import { CHUNK_SIZE, parseKey, splitTile, chunkKey } from "../map/types";
import type { LayerId, Terrain } from "../map/types";
import type { LayerMirror, MapMirror } from "../map/mirror";
import { api, libraryImage } from "../map/api";
import { CORNERS, TILE_SIZE, placeholderAtlas, sliceAtlas, tileParts, tilesTouching } from "./dualgrid";

// 32×32 pixel art: no smoothing when zoomed.
TextureSource.defaultOptions.scaleMode = "nearest";

const CHUNK_PX = TILE_SIZE * CHUNK_SIZE;
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
const ZOOM_START = 2;
/** Below this on-screen tile size the grid is hidden; it would be noise. */
const GRID_MIN_PX = 8;

/**
 * Display objects for one 32×32 chunk of display tiles. One sub-container per
 * terrain priority keeps draw order and batches per atlas. Sprites are created
 * lazily and kept when the view is pooled.
 */
class ChunkView {
  readonly container = new Container();
  private groups: { container: Container; sprites: (Sprite | undefined)[] }[] = [];

  /** Display chunk (cx, cy) starts half a tile up-left of data chunk (cx, cy). */
  place(cx: number, cy: number) {
    this.container.position.set(cx * CHUNK_PX - TILE_SIZE / 2, cy * CHUNK_PX - TILE_SIZE / 2);
  }

  clear() {
    for (const g of this.groups) for (const s of g.sprites) if (s) s.visible = false;
  }

  setTile(i: number, parts: [number, number][], textures: Texture[][]) {
    const top = parts.length ? parts[parts.length - 1][0] : -1;
    while (this.groups.length <= top) {
      const container = new Container();
      this.container.addChild(container);
      this.groups.push({ container, sprites: [] });
    }
    this.groups.forEach((g, priority) => {
      const mask = parts.find((p) => p[0] === priority)?.[1];
      let s = g.sprites[i];
      if (mask === undefined) {
        if (s) s.visible = false;
        return;
      }
      if (!s) {
        s = g.sprites[i] = new Sprite();
        s.position.set((i % CHUNK_SIZE) * TILE_SIZE, Math.floor(i / CHUNK_SIZE) * TILE_SIZE);
        g.container.addChild(s);
      }
      s.texture = textures[priority][mask];
      s.visible = true;
    });
  }
}

interface LayerView {
  container: Container;
  chunks: Map<string, ChunkView>;
  /** Terrain id → priority (index in the layer's terrain stack). */
  priority: Map<number, number>;
  /** Per priority, 16 textures indexed by mask. */
  textures: Texture[][];
}

/** Visible chunk range, inclusive, already including the 1-chunk margin. */
interface Range {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pixi scene for the map: camera, dual grid chunks, grid, hover, edge overlay. See design/rendering.md. */
export class MapView {
  private world = new Container();
  private layerRoot = new Container();
  private grid = new Graphics();
  private edges = new Graphics();
  private hover = new Graphics();
  private layers = new Map<LayerId, LayerView>();
  private pool: ChunkView[] = [];
  /** 16 textures per library atlas id or `color:<rgb>` placeholder. */
  private atlases = new Map<string, Texture[]>();
  private loading = new Set<string>();
  private range: Range = { x0: 0, y0: 0, x1: -1, y1: -1 };
  private dirty = true;
  private lastSize = "";
  private showEdges = false;
  private edgesDirty = false;
  private edgesLoading = false;
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
  ) {
    this.world.addChild(this.layerRoot, this.grid, this.edges, this.hover);
    app.stage.addChild(this.world);
    this.world.scale.set(ZOOM_START);
    this.world.position.set(app.screen.width / 2, app.screen.height / 2);
    this.hover.visible = false;

    this.unsubscribe = mirror.subscribe({
      cell: (layer, x, y) => this.onCell(layer, x, y),
      structure: () => this.syncLayers(),
      props: (id) => {
        const l = mirror.layer(id);
        const view = this.layers.get(id);
        if (l && view) Object.assign(view.container, { visible: l.visible, alpha: l.opacity });
      },
      applied: () => (this.edgesDirty = true),
    });
    this.syncLayers();
    app.ticker.add(this.tick);
  }

  destroy() {
    this.unsubscribe();
    this.app.ticker.remove(this.tick);
    for (const textures of this.atlases.values()) textures[0].source.destroy();
  }

  // Camera ------------------------------------------------------------------

  screenToTile(sx: number, sy: number): [number, number] {
    const s = this.world.scale.x;
    return [
      Math.floor((sx - this.world.x) / s / TILE_SIZE),
      Math.floor((sy - this.world.y) / s / TILE_SIZE),
    ];
  }

  panBy(dx: number, dy: number) {
    this.world.position.set(this.world.x + dx, this.world.y + dy);
    this.dirty = true;
  }

  /** Zooms keeping the world point under (sx, sy) fixed. */
  zoomAt(sx: number, sy: number, factor: number) {
    const s = this.world.scale.x;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s * factor));
    const wx = (sx - this.world.x) / s;
    const wy = (sy - this.world.y) / s;
    this.world.scale.set(next);
    this.world.position.set(sx - wx * next, sy - wy * next);
    this.dirty = true;
  }

  /** Outlines one cell, or the rectangle from `tile` to `to`. */
  setHover(tile: [number, number] | null, to = tile) {
    this.hover.visible = tile !== null;
    if (!tile || !to) return;
    const [x0, x1] = [Math.min(tile[0], to[0]), Math.max(tile[0], to[0]) + 1];
    const [y0, y1] = [Math.min(tile[1], to[1]), Math.max(tile[1], to[1]) + 1];
    this.hover
      .clear()
      .rect(x0 * TILE_SIZE, y0 * TILE_SIZE, (x1 - x0) * TILE_SIZE, (y1 - y0) * TILE_SIZE)
      .stroke({ color: 0xffffff, alpha: 0.8, pixelLine: true });
  }

  /** Data cells on screen, inclusive. */
  visibleCells() {
    const { width, height } = this.app.screen;
    const [x0, y0] = this.screenToTile(0, 0);
    const [x1, y1] = this.screenToTile(width - 1, height - 1);
    return { x0, y0, x1, y1 };
  }

  /** Debug overlay of blocking edges computed by Rust (red = both, yellow = light only, blue = move only). */
  setShowEdges(on: boolean) {
    this.showEdges = on;
    this.edgesDirty = on;
    if (!on) this.edges.clear();
  }

  // Textures ------------------------------------------------------------------

  /** 16 textures for a terrain: its library atlas once loaded, a color placeholder until then. */
  private texturesFor(t: Terrain): Texture[] {
    const placeholder = `color:${t.color}`;
    if (t.atlas) {
      const ready = this.atlases.get(t.atlas);
      if (ready) return ready;
      if (!this.loading.has(t.atlas)) {
        this.loading.add(t.atlas);
        void this.loadAtlas(t.atlas);
      }
    }
    let textures = this.atlases.get(placeholder);
    if (!textures) this.atlases.set(placeholder, (textures = sliceAtlas(placeholderAtlas(t.color))));
    return textures;
  }

  private async loadAtlas(id: string) {
    try {
      const bitmap = await createImageBitmap(await libraryImage(id));
      this.atlases.set(id, sliceAtlas(Texture.from(bitmap, true)));
      this.syncLayers();
    } catch (err) {
      console.warn(`atlas ${id} unavailable, using its color:`, err); // e.g. built-in art not added yet
    }
  }

  // Layers & chunks -----------------------------------------------------------

  private syncLayers() {
    const ids = new Set(this.mirror.layers.map((l) => l.id));
    for (const [id, view] of this.layers) {
      if (ids.has(id)) continue;
      view.chunks.forEach((c) => this.release(c));
      view.container.destroy();
      this.layers.delete(id);
    }
    this.mirror.layers.forEach((l, i) => {
      let view = this.layers.get(l.id);
      if (!view) {
        view = { container: new Container(), chunks: new Map(), priority: new Map(), textures: [] };
        this.layers.set(l.id, view);
      }
      // Rebuild chunks: terrains, atlases or contents may have changed.
      view.chunks.forEach((c) => this.release(c));
      view.chunks.clear();
      view.priority = new Map(l.terrains.map((t, p) => [t.id, p]));
      view.textures = l.terrains.map((t) => this.texturesFor(t));
      view.container.visible = l.visible;
      view.container.alpha = l.opacity;
      this.layerRoot.addChildAt(view.container, i);
    });
    this.dirty = true;
    this.edgesDirty = true;
  }

  /** Display tile (x, y) of a layer: corner priorities → sprites. */
  private drawTile(layer: LayerMirror, view: LayerView, chunk: ChunkView, x: number, y: number) {
    const corners = CORNERS.map(([dx, dy]) => {
      const t = this.mirror.get(layer, x + dx, y + dy);
      return t === null ? -1 : (view.priority.get(t) ?? -1);
    });
    chunk.setTile(splitTile(x, y).index, tileParts(corners), view.textures);
  }

  private onCell(layerId: LayerId, x: number, y: number) {
    const layer = this.mirror.layer(layerId);
    const view = this.layers.get(layerId);
    if (!layer || !view) return;
    for (const [tx, ty] of tilesTouching(x, y)) {
      const { cx, cy, key } = splitTile(tx, ty);
      const chunk = view.chunks.get(key);
      if (chunk) this.drawTile(layer, view, chunk, tx, ty);
      else if (this.inRange(cx, cy)) this.dirty = true; // a new chunk appeared on screen
    }
    this.edgesDirty = true;
  }

  private inRange(cx: number, cy: number) {
    const r = this.range;
    return cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1;
  }

  private release(chunk: ChunkView) {
    chunk.clear();
    chunk.container.removeFromParent();
    this.pool.push(chunk);
  }

  /** Builds views for visible display chunks, pools the rest. */
  private cull() {
    const { width, height } = this.app.screen;
    const s = this.world.scale.x;
    const left = -this.world.x / s;
    const top = -this.world.y / s;
    this.range = {
      x0: Math.floor(left / CHUNK_PX) - 1,
      y0: Math.floor(top / CHUNK_PX) - 1,
      x1: Math.floor((left + width / s) / CHUNK_PX) + 1,
      y1: Math.floor((top + height / s) / CHUNK_PX) + 1,
    };
    for (const layer of this.mirror.layers) {
      const view = this.layers.get(layer.id)!;
      // A display chunk has content if its data chunk or the one left, above or up-left exists.
      const needed = new Set<string>();
      for (const key of layer.chunks.keys()) {
        const [cx, cy] = parseKey(key);
        for (const [x, y] of tilesTouching(cx, cy)) if (this.inRange(x, y)) needed.add(chunkKey(x, y));
      }
      for (const [key, chunk] of view.chunks) {
        if (needed.has(key)) continue;
        this.release(chunk);
        view.chunks.delete(key);
      }
      for (const key of needed) {
        if (view.chunks.has(key)) continue;
        const [cx, cy] = parseKey(key);
        const chunk = this.pool.pop() ?? new ChunkView();
        chunk.place(cx, cy);
        for (let i = 0; i < CHUNK_SIZE * CHUNK_SIZE; i++) {
          this.drawTile(layer, view, chunk, cx * CHUNK_SIZE + (i % CHUNK_SIZE), cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE));
        }
        view.container.addChild(chunk.container);
        view.chunks.set(key, chunk);
      }
    }
  }

  private drawGrid() {
    const g = this.grid.clear();
    const s = this.world.scale.x;
    if (TILE_SIZE * s < GRID_MIN_PX) return;
    const { width, height } = this.app.screen;
    const x0 = Math.floor(-this.world.x / s / TILE_SIZE) * TILE_SIZE;
    const y0 = Math.floor(-this.world.y / s / TILE_SIZE) * TILE_SIZE;
    const x1 = x0 + width / s + TILE_SIZE;
    const y1 = y0 + height / s + TILE_SIZE;
    for (let x = x0; x <= x1; x += TILE_SIZE) g.moveTo(x, y0).lineTo(x, y1);
    for (let y = y0; y <= y1; y += TILE_SIZE) g.moveTo(x0, y).lineTo(x1, y);
    g.stroke({ color: 0xffffff, alpha: 0.12, pixelLine: true });
  }

  private async drawEdges() {
    this.edgesDirty = false;
    this.edgesLoading = true;
    const { x0, y0, x1, y1 } = this.range;
    try {
      const edges = await api.blockingEdges([x0, y0], [x1, y1]);
      const g = this.edges.clear();
      if (!this.showEdges) return;
      const color = (e: (typeof edges)[number]) => (e.blocks_light && e.blocks_move ? 0xff4040 : e.blocks_light ? 0xffd040 : 0x40a0ff);
      for (const e of edges) {
        g.moveTo(e.a[0] * TILE_SIZE, e.a[1] * TILE_SIZE)
          .lineTo(e.b[0] * TILE_SIZE, e.b[1] * TILE_SIZE)
          .stroke({ color: color(e), width: 2 });
      }
    } finally {
      this.edgesLoading = false;
    }
  }

  private tick = () => {
    const size = `${this.app.screen.width}x${this.app.screen.height}`;
    if (this.dirty || size !== this.lastSize) {
      this.dirty = false;
      this.lastSize = size;
      this.cull();
      this.drawGrid();
      this.edgesDirty = true;
    }
    if (this.showEdges && this.edgesDirty && !this.edgesLoading) void this.drawEdges();
  };
}
