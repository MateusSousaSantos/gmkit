import { Application, Container, Graphics, Sprite, Texture } from "pixi.js";
import { CHUNK_SIZE } from "../map/types";
import type { LayerId, Tile } from "../map/types";
import type { MapMirror } from "../map/mirror";

export const TILE_SIZE = 64;
const CHUNK_PX = TILE_SIZE * CHUNK_SIZE;
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
/** Below this on-screen tile size the grid is hidden; it would be noise. */
const GRID_MIN_PX = 8;

/** Placeholder tiles until there is a tileset; id = index. */
export const PLACEHOLDER_TILES = [
  { name: "Grass", color: 0x4f9a48 },
  { name: "Stone", color: 0x8a8d91 },
  { name: "Water", color: 0x2f6fb5 },
  { name: "Sand", color: 0xd8c07a },
  { name: "Wood", color: 0x8a5a33 },
  { name: "Lava", color: 0xd8501c },
];

/** Display objects for one 32×32 chunk. Sprites are created lazily and reused via the pool. */
class ChunkView {
  readonly container = new Container();
  private sprites: (Sprite | undefined)[] = [];

  show(cx: number, cy: number, tiles: Tile[]) {
    this.container.position.set(cx * CHUNK_PX, cy * CHUNK_PX);
    for (let i = 0; i < tiles.length; i++) this.setCell(i, tiles[i]);
  }

  clear() {
    for (const s of this.sprites) if (s) s.visible = false;
  }

  setCell(i: number, tile: Tile) {
    let s = this.sprites[i];
    if (tile === null) {
      if (s) s.visible = false;
      return;
    }
    if (!s) {
      s = this.sprites[i] = new Sprite(Texture.WHITE);
      s.setSize(TILE_SIZE);
      s.position.set((i % CHUNK_SIZE) * TILE_SIZE, Math.floor(i / CHUNK_SIZE) * TILE_SIZE);
      this.container.addChild(s);
    }
    s.tint = PLACEHOLDER_TILES[tile]?.color ?? 0xff00ff;
    s.visible = true;
  }
}

interface LayerView {
  container: Container;
  chunks: Map<string, ChunkView>;
}

/** Visible chunk range, inclusive, already including the 1-chunk margin. */
interface Range {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pixi scene for the map: camera, chunk culling, grid, hover. See design/rendering.md. */
export class MapView {
  private world = new Container();
  private layerRoot = new Container();
  private grid = new Graphics();
  private hover = new Graphics();
  private layers = new Map<LayerId, LayerView>();
  private pool: ChunkView[] = [];
  private range: Range = { x0: 0, y0: 0, x1: -1, y1: -1 };
  private dirty = true;
  private lastSize = "";
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
  ) {
    this.world.addChild(this.layerRoot, this.grid, this.hover);
    app.stage.addChild(this.world);
    this.world.position.set(app.screen.width / 2, app.screen.height / 2);
    this.hover.rect(0, 0, TILE_SIZE, TILE_SIZE).stroke({ width: 2, color: 0xffffff, alpha: 0.8 });
    this.hover.visible = false;

    this.unsubscribe = mirror.subscribe({
      cell: (layer, key, index, tile) => this.onCell(layer, key, index, tile),
      structure: () => this.syncLayers(),
    });
    this.syncLayers();
    app.ticker.add(this.tick);
  }

  destroy() {
    this.unsubscribe();
    this.app.ticker.remove(this.tick);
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

  setHover(tile: [number, number] | null) {
    this.hover.visible = tile !== null;
    if (tile) this.hover.position.set(tile[0] * TILE_SIZE, tile[1] * TILE_SIZE);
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
    // Rebuild chunks too: a snapshot or re-added layer may carry new contents.
    for (const view of this.layers.values()) {
      view.chunks.forEach((c) => this.release(c));
      view.chunks.clear();
    }
    this.mirror.layers.forEach((l, i) => {
      let view = this.layers.get(l.id);
      if (!view) {
        view = { container: new Container(), chunks: new Map() };
        this.layers.set(l.id, view);
      }
      view.container.visible = l.visible;
      view.container.alpha = l.opacity;
      this.layerRoot.addChildAt(view.container, i);
    });
    this.dirty = true;
  }

  private onCell(layer: LayerId, key: string, index: number, tile: Tile) {
    const view = this.layers.get(layer);
    if (!view) return;
    const chunk = view.chunks.get(key);
    if (chunk) return chunk.setCell(index, tile);
    const [cx, cy] = key.split(",").map(Number);
    if (this.inRange(cx, cy)) this.dirty = true; // a new chunk appeared on screen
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

  /** Builds views for visible chunks, pools the rest. */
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
      for (const [key, chunk] of view.chunks) {
        const [cx, cy] = key.split(",").map(Number);
        if (!this.inRange(cx, cy) || !layer.chunks.has(key)) {
          this.release(chunk);
          view.chunks.delete(key);
        }
      }
      for (const [key, tiles] of layer.chunks) {
        if (view.chunks.has(key)) continue;
        const [cx, cy] = key.split(",").map(Number);
        if (!this.inRange(cx, cy)) continue;
        const chunk = this.pool.pop() ?? new ChunkView();
        chunk.show(cx, cy, tiles);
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

  private tick = () => {
    const size = `${this.app.screen.width}x${this.app.screen.height}`;
    if (!this.dirty && size === this.lastSize) return;
    this.dirty = false;
    this.lastSize = size;
    this.cull();
    this.drawGrid();
  };
}
