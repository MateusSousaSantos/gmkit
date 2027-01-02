import { Application, Container, Graphics, Rectangle, Sprite, Texture, TextureSource } from "pixi.js";
import { CHUNK_SIZE, MAX_OPEN, parseKey, splitTile, chunkKey } from "../map/types";
import type { AreaId, Character, CharacterId, EdgeCoord, LayerId, Light, MapObject, ObjectId, Opening, OpeningType, Terrain, WallType } from "../map/types";
import { lightOf, objectPoint } from "../map/mirror";
import type { LayerMirror, MapMirror } from "../map/mirror";
import { api, libraryImage } from "../map/api";
import type { LibraryId } from "../map/types";
import { SLOTS_PER_TILE, SLOT_SIDE } from "../map/grass";
import { CORNERS, TILE_SIZE, withWeights, findVariantCells, pickTile, placeholderAtlas, sliceAtlas, tileParts, tilesTouching } from "./dualgrid";
import type { TerrainTextures } from "./dualgrid";
import { VariationFilter } from "./variation";
import { framePlace, leaves, placeholderOpening, sliceOpening } from "./openings";
import type { OpeningTextures } from "./openings";
import { edgeKey, edgeVertices, placeholderWallAtlas, sliceWallAtlas, vertexEdges, vertexParts } from "./walls";
import type { VertexPart, WallTextures } from "./walls";
import { LightPass, openLight } from "./lighting";
import { drawAreaOverlay } from "./areas";
import { PropLayer, PropTextures, placeSprite } from "./props";
import { ParticlePass, TOKENS } from "./particles";
import { WeatherPass } from "./weather";
import { GrassPass } from "./grass";
import { TreePass } from "./trees";
import { Wind } from "./wind";
import { FLAT_NORMAL } from "./normals";
import { BarrierPass } from "./barrier";
import { PointMarkers } from "./points";
import type { PointStyle } from "./points";
import { TokenLayer, tokenObject } from "./tokens";

// 32×32 pixel art: no smoothing when zoomed.
TextureSource.defaultOptions.scaleMode = "nearest";

const CHUNK_PX = TILE_SIZE * CHUNK_SIZE;
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
const ZOOM_START = 2;
/** Light icon radius, screen px. */
const LIGHT_ICON_PX = 7;
/** Effect icon half-size, screen px (design/particles.md). */
const EFFECT_ICON_PX = 6;
/** Selected prop: half-size of its corner (scale) handles, and how far its rotate handle sits past the top edge, screen px. */
const HANDLE_PX = 4;
const ROTATE_PX = 22;
/** Below this on-screen tile size the grid is hidden; it would be noise. */
const GRID_MIN_PX = 8;
/** Home gallery thumbnail: longest side, px (design/home.md). */
const THUMB_PX = 800;
/** Opacity of the roof over the room under the cursor, in the editor (design/areas.md). Open rooms have none. */
const ROOF_FADE = 0.3;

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

  /** Opacity of one priority's sprites (see-through roof cells fade). */
  setGroupAlpha(priority: number, alpha: number) {
    const g = this.groups[priority];
    if (g) g.container.alpha = alpha;
  }

  /** Display tile `i` of this chunk is world tile (x, y); the position seeds variant choice. */
  setTile(i: number, parts: [number, number][], textures: TerrainTextures[], x: number, y: number, seed: number) {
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
        // Centre anchor so a mirrored variant stays in place.
        s = g.sprites[i] = new Sprite({ anchor: 0.5 });
        s.position.set(((i % CHUNK_SIZE) + 0.5) * TILE_SIZE, (Math.floor(i / CHUNK_SIZE) + 0.5) * TILE_SIZE);
        g.container.addChild(s);
      }
      const { texture, flip } = pickTile(textures[priority], mask, x, y, seed);
      s.texture = texture;
      s.scale.x = flip ? -1 : 1;
      s.visible = true;
    });
  }
}

/**
 * Edge wall sprites of one layer: one per vertex and wall type, in one
 * sub-container per wall type priority. Walls are sparse, so sprites are kept
 * per vertex instead of per chunk. Doors and windows are above the walls: frames and
 * sliding leaves first, then hinged leaves.
 */
class WallLayer {
  readonly container = new Container();
  /** A copy of every sprite, drawn by the light pass to find wall pixels (design/lighting.md, Shadows). */
  readonly cover = new Container();
  private groups: Container[] = [];
  /** "x,y" → sprite per priority, and its copy in `cover`. */
  private vertices = new Map<string, (Sprite | undefined)[]>();
  private copies = new Map<Sprite, Sprite>();
  private frames = new Container();
  private hinged = new Container();
  /** Edge key → the sprites of its door or window, copies in `cover` included. */
  private openings = new Map<string, Sprite[]>();

  constructor() {
    this.container.addChild(this.frames, this.hinged);
  }

  clear() {
    for (const g of this.groups) g.destroy({ children: true });
    for (const c of [this.frames, this.hinged]) c.removeChildren().forEach((s) => s.destroy());
    this.openings.clear();
    this.cover.removeChildren().forEach((c) => c.destroy());
    this.groups = [];
    this.vertices.clear();
    this.copies.clear();
  }

  destroy() {
    this.clear();
    this.cover.destroy();
  }

  private group(priority: number) {
    while (this.groups.length <= priority) this.groups.push(this.container.addChildAt(new Container(), this.groups.length));
    return this.groups[priority];
  }

  /** Draws the door or window of an edge, or removes it. */
  setOpening(edge: EdgeCoord, opening: Opening | undefined, type: OpeningType | undefined, textures: OpeningTextures | undefined) {
    const key = edgeKey(edge);
    this.openings.get(key)?.forEach((s) => s.destroy());
    this.openings.delete(key);
    if (!opening || !type || !textures) return;
    const sprites: Sprite[] = [];
    const add = (parent: Container, texture: Texture, [x, y]: [number, number], angle: number, pivot: number) => {
      const s = parent.addChild(new Sprite({ texture, anchor: { x: pivot, y: 0.5 }, rotation: angle }));
      s.position.set(x * TILE_SIZE, y * TILE_SIZE);
      sprites.push(s);
    };
    // Shut, it is lit like the wall it stands in; what an open door leaves is lit like the floor.
    const parents = (c: Container) => (opening.open === 0 ? [c, this.cover] : [c]);
    const { pos, angle } = framePlace(edge);
    for (const p of parents(this.frames)) add(p, textures.frame, pos, angle, 0.5);
    if (textures.leaf)
      for (const l of leaves(edge, opening, type.motion))
        for (const p of parents(type.motion === "slide" ? this.frames : this.hinged)) add(p, textures.leaf(l.hidden), l.hinge, l.angle, 0);
    this.openings.set(key, sprites);
  }

  setVertex(x: number, y: number, parts: VertexPart[], textures: WallTextures[]) {
    const key = `${x},${y}`;
    const sprites = this.vertices.get(key) ?? [];
    sprites.forEach((s) => s && (s.visible = false));
    for (const [p, mask, cut] of parts) {
      let s = sprites[p];
      if (!s) {
        s = sprites[p] = this.group(p).addChild(new Sprite({ anchor: 0.5 }));
        s.position.set(x * TILE_SIZE, y * TILE_SIZE);
        const copy = this.cover.addChild(new Sprite({ anchor: 0.5 }));
        copy.position.copyFrom(s.position);
        this.copies.set(s, copy);
      }
      s.texture = textures[p](mask, cut);
      s.visible = true;
    }
    for (const s of sprites) {
      const copy = s && this.copies.get(s);
      if (!copy) continue;
      copy.texture = s!.texture;
      copy.visible = s!.visible;
    }
    if (parts.length) this.vertices.set(key, sprites);
    else if (sprites.length) {
      sprites.forEach((s) => {
        if (!s) return;
        this.copies.get(s)?.destroy();
        this.copies.delete(s);
        s.destroy();
      });
      this.vertices.delete(key);
    }
  }
}

interface LayerView {
  container: Container;
  /** The ground: terrain chunks, then grass (design/grass.md); the noise tint applies here only. */
  tiles: Container;
  /** Terrain chunks, inside `tiles`. */
  terrain: Container;
  walls: WallLayer;
  /** Prop sprites, above tiles and walls (design/hierarchy.md). */
  props: PropLayer;
  /** Lit particle effects, above the props (design/particles.md). */
  fx: Container;
  /** Wall type id → priority (index in the layer's wall types). */
  wallPriority: Map<number, number>;
  /** Per priority, the wall type's sprites. */
  wallTextures: WallTextures[];
  /** Per door or window type id, its sprites. */
  openingTextures: Map<number, OpeningTextures>;
  chunks: Map<string, ChunkView>;
  /** Terrain id → priority (index in the layer's terrain stack). */
  priority: Map<number, number>;
  /** Per priority, the terrain's sprites. */
  textures: TerrainTextures[];
  /** Noise tint (design/tile-variety.md); attached only while it has an effect. */
  variation: VariationFilter;
}

/** Visible chunk range, inclusive, already including the 1-chunk margin. */
interface Range {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where the view looks: the world point at its center (tiles) and the zoom. */
export interface Camera {
  center: [number, number];
  zoom: number;
}

/** The whole map as a picture, and the box of tiles it shows. */
export interface MapPicture {
  png: Blob | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pixi scene for the map: camera, dual grid chunks, grid, hover, edge overlay. See design/rendering.md. */
export class MapView {
  private world = new Container();
  /** Exact camera position; `world` sits on the nearest whole screen pixel (`moveCamera`). */
  private camera: [number, number] = [0, 0];
  private layerRoot = new Container();
  private grid = new Graphics();
  private edges = new Graphics();
  private hover = new Graphics();
  private lightPass: LightPass;
  private particles: ParticlePass;
  private weather: WeatherPass;
  private barrier: BarrierPass;
  private grass: GrassPass;
  private grassDirty = true;
  private trees: TreePass;
  private treesDirty = true;
  /** What grass and trees move with. */
  private wind = new Wind();
  /** Editor-only light icons, radius rings and the selected prop's outline (design/lighting.md). */
  private gizmos = new Graphics();
  private gizmosDirty = true;
  private selectedObject: ObjectId | null = null;
  private propTextures: PropTextures;
  /** Points of interest, in screen px over the whole map (design/prepare.md). */
  private points = new PointMarkers();
  /** PCs and NPCs (design/tokens.md). */
  private tokens: TokenLayer;
  private tokensShown = false;
  private selectedTokens: CharacterId[] = [];
  private tokenGhost: Character | null = null;
  /** The camera last set, and where it put the world. */
  private placed: { camera: Camera; x: number; y: number } | null = null;
  /** A prop being dragged in from the Props tab. */
  private ghostSprite = new Sprite({ anchor: 0.5, alpha: 0.7, visible: false });
  private ghost: MapObject | null = null;
  /** Roofs over areas, above the light pass (design/areas.md). Not pooled: some of their groups fade. */
  private roofRoot = new Container();
  private roofChunks = new Map<string, ChunkView>();
  /** Roofed building id → its index; its groups are 2i (see-through) and 2i + 1 (closed). */
  private roofPriority = new Map<AreaId, number>();
  private roofTextures: TerrainTextures[] = [];
  private roofsOn = false;
  private roofsDirty = true;
  /** The area (room or building) under the pointer; the roof over it fades. */
  private hoverArea: AreaId | null = null;
  /** Editor overlay: every area in its color. */
  private areaOverlay = new Graphics();
  private showAreas = false;
  private selectedArea: AreaId | null = null;
  private areasFilled = true;
  private overlayDirty = true;
  private overlayVersion = -1;
  /** Visible chunk range and zoom at the last redraw. */
  private lastView = "";
  private layers = new Map<LayerId, LayerView>();
  private pool: ChunkView[] = [];
  /** Sprites per library atlas id or `color:<rgb>` placeholder. */
  private atlases = new Map<string, TerrainTextures>();
  /** Wall sprites per library atlas id or `color:<rgb>` placeholder. */
  private wallAtlases = new Map<string, WallTextures>();
  /** Door and window sprites per library id or `color:<rgb>:<motion>` placeholder. */
  private openingAtlases = new Map<string, OpeningTextures>();
  /** Code-only switch for the noise tint on every layer (no UI yet). */
  private variationEnabled = true;
  private loading = new Set<string>();
  /** Atlases still on their way: until then the map shows plain colors. */
  private pending = 0;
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
    this.propTextures = new PropTextures(() => this.syncProps());
    this.tokens = new TokenLayer(mirror, () => this.syncTokens());
    this.trees = new TreePass(mirror, this.wind, FLAT_NORMAL, () => (this.treesDirty = true));
    this.lightPass = new LightPass(app, mirror, this.propTextures, this.trees);
    this.particles = new ParticlePass(mirror, this.propTextures);
    this.weather = new WeatherPass(app, mirror);
    this.barrier = new BarrierPass(app, mirror);
    this.grass = new GrassPass(app, mirror, this.wind, () => (this.grassDirty = true));
    // Glow particles are unlit, under roofs; weather and then the fog barrier are over everything but the editor's overlays.
    this.world.addChild(this.layerRoot, this.ghostSprite, this.lightPass.sprite, this.particles.glow, this.roofRoot, this.weather.sprite, this.barrier.sprite, this.grid, this.edges, this.areaOverlay, this.tokens.container, this.gizmos, this.hover);
    app.stage.addChild(this.world, this.tokens.labels, this.points.container);
    this.world.scale.set(ZOOM_START);
    this.moveCamera(app.screen.width / 2, app.screen.height / 2);
    this.hover.visible = false;

    this.unsubscribe = mirror.subscribe({
      cell: (layer, x, y) => this.onCell(layer, x, y),
      edge: (layer, edge) => this.onEdge(layer, edge),
      grass: (layer, key) => {
        this.grass.touch(layer, key);
        this.grassDirty = true;
      },
      tree: (layer) => {
        this.trees.touch(layer);
        this.treesDirty = true;
      },
      structure: () => {
        this.syncLayers();
        this.gizmosDirty = true;
      },
      props: (id) => {
        this.gizmosDirty = true;
        const l = mirror.layer(id);
        const view = this.layers.get(id);
        if (l && view) this.applyProps(l, view);
      },
      visible: () => {
        this.edgesDirty = true;
        this.placeTokenEffects();
      },
      settings: (prev) => {
        // The seed changes which sprites are picked; noise strength is just a uniform.
        if (mirror.settings.seed !== prev.seed) this.syncLayers();
        else this.applyAllProps();
      },
      applied: () => (this.edgesDirty = true),
      object: () => this.syncProps(),
      character: () => this.syncTokens(),
      area: () => {
        this.roofsDirty = true;
        this.overlayDirty = true;
      },
      areaCell: () => {
        this.roofsDirty = true;
        this.overlayDirty = true;
      },
    });
    this.syncLayers();
    this.syncTokens();
    app.ticker.add(this.tick);
  }

  /** Painted bounds in tiles (cells of every layer, plus grass, trees and objects), or null for an empty map. */
  private contentBounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x: number, y: number) => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
    };
    for (const layer of this.mirror.layers) {
      if (!layer.visible) continue;
      for (const [key, cells] of layer.chunks) {
        const [cx, cy] = parseKey(key);
        cells.forEach((t, i) => t !== null && add(cx * CHUNK_SIZE + (i % CHUNK_SIZE), cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE)));
      }
      for (const [key, slots] of layer.grassChunks) {
        const [cx, cy] = parseKey(key);
        slots.forEach((t, i) => t && add(cx * CHUNK_SIZE + Math.floor((i % SLOT_SIDE) / SLOTS_PER_TILE), cy * CHUNK_SIZE + Math.floor(i / SLOT_SIDE / SLOTS_PER_TILE)));
      }
      for (const [key, trees] of layer.treeChunks) {
        const [cx, cy] = parseKey(key);
        trees.forEach((t, i) => t && add(cx * CHUNK_SIZE + (i % CHUNK_SIZE), cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE)));
      }
      for (const o of layer.objects) if (o.sprite) add(Math.floor(o.pos[0]), Math.floor(o.pos[1]));
    }
    return x0 === Infinity ? null : { x0, y0, x1, y1 };
  }

  /** The whole map, unlit and without editor overlays, as a PNG at most THUMB_PX on its long side;
   * null for an empty map. Fits the camera to the map for one render, then puts it back. */
  async thumbnail(): Promise<MapPicture | null> {
    const b = this.contentBounds();
    if (!b) return null;
    const { width, height } = this.app.screen;
    const pad = 0.5;
    const bw = (b.x1 - b.x0 + 2 * pad) * TILE_SIZE;
    const bh = (b.y1 - b.y0 + 2 * pad) * TILE_SIZE;
    const s = Math.min(width / bw, height / bh);
    const frame = new Rectangle(Math.floor((width - bw * s) / 2), Math.floor((height - bh * s) / 2), Math.ceil(bw * s), Math.ceil(bh * s));
    const camera = { x: this.world.x, y: this.world.y, scale: this.world.scale.x };
    const overlays = [this.lightPass.sprite, this.particles.glow, this.weather.sprite, this.barrier.sprite, this.roofRoot, this.grid, this.edges, this.areaOverlay, this.gizmos, this.hover, this.ghostSprite, this.points.container, this.tokens.container, this.tokens.fx, this.tokens.labels];
    const shown = overlays.map((c) => c.visible);
    let canvas;
    try {
      overlays.forEach((c) => (c.visible = false));
      this.world.scale.set(s);
      this.world.position.set(frame.x - (b.x0 - pad) * TILE_SIZE * s, frame.y - (b.y0 - pad) * TILE_SIZE * s);
      this.cull();
      this.syncGrass();
      this.syncTrees();
      for (const view of this.layers.values()) view.variation.setCamera(this.world, this.app.renderer.resolution);
      canvas = this.app.renderer.extract.canvas({ target: this.app.stage, frame }) as HTMLCanvasElement;
    } finally {
      overlays.forEach((c, i) => (c.visible = shown[i]));
      this.world.scale.set(camera.scale);
      this.world.position.set(camera.x, camera.y);
      this.dirty = true;
    }
    // Downscale onto the canvas background (extract is transparent where nothing is painted).
    const k = Math.min(1, THUMB_PX / Math.max(canvas.width, canvas.height));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(canvas.width * k));
    out.height = Math.max(1, Math.round(canvas.height * k));
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#1b1d22";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    const png = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
    return { png, x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
  }

  destroy() {
    this.unsubscribe();
    this.app.ticker.remove(this.tick);
    for (const textures of this.atlases.values()) {
      textures.tiles[0].source.destroy();
      textures.variants[0]?.source.destroy();
    }
    for (const textures of this.wallAtlases.values()) textures(0).source.destroy();
    for (const textures of this.openingAtlases.values()) textures.frame.source.destroy();
    for (const chunk of this.roofChunks.values()) chunk.container.destroy({ children: true });
    for (const view of this.layers.values()) view.variation.destroy();
    this.lightPass.destroy();
    this.particles.destroy();
    this.weather.destroy();
    this.barrier.destroy();
    this.grass.destroy();
    this.trees.destroy();
    this.propTextures.destroy();
    this.points.destroy();
    this.tokens.destroy();
  }

  // Camera ------------------------------------------------------------------

  screenToTile(sx: number, sy: number): [number, number] {
    const s = this.world.scale.x;
    return [
      Math.floor((sx - this.world.x) / s / TILE_SIZE),
      Math.floor((sy - this.world.y) / s / TILE_SIZE),
    ];
  }

  /** Screen point → world position in tile units (fractional). */
  screenToWorld(sx: number, sy: number): [number, number] {
    const s = this.world.scale.x;
    return [(sx - this.world.x) / s / TILE_SIZE, (sy - this.world.y) / s / TILE_SIZE];
  }

  /**
   * Whole screen pixels only: sprites are rounded to them, so the light's masks must land on the same
   * ones or bright lines show along walls and props.
   */
  private moveCamera(x: number, y: number) {
    this.camera = [x, y];
    const r = this.app.renderer.resolution;
    this.world.position.set(Math.round(x * r) / r, Math.round(y * r) / r);
  }

  getCamera(): Camera {
    const { x, y, scale } = this.world;
    // Not moved since it was set: rounding would shift it a little on every switch of modes.
    if (this.placed && this.placed.x === x && this.placed.y === y && this.placed.camera.zoom === scale.x) return this.placed.camera;
    const { width, height } = this.app.screen;
    return { center: this.screenToWorld(width / 2, height / 2), zoom: scale.x };
  }

  setCamera(camera: Camera) {
    const { center: [x, y], zoom } = camera;
    const { width, height } = this.app.screen;
    this.world.scale.set(zoom);
    this.moveCamera(width / 2 - x * TILE_SIZE * zoom, height / 2 - y * TILE_SIZE * zoom);
    this.placed = { camera, x: this.world.x, y: this.world.y };
    this.dirty = true;
  }

  /** Brings a world point (tiles) to the middle, at the same zoom. */
  centerOn(center: [number, number]) {
    this.setCamera({ center, zoom: this.world.scale.x });
  }

  panBy(dx: number, dy: number) {
    this.moveCamera(this.camera[0] + dx, this.camera[1] + dy);
    this.dirty = true;
  }

  /** Zooms keeping the world point under (sx, sy) fixed. */
  zoomAt(sx: number, sy: number, factor: number) {
    const s = this.world.scale.x;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s * factor));
    const wx = (sx - this.camera[0]) / s;
    const wy = (sy - this.camera[1]) / s;
    this.world.scale.set(next);
    this.moveCamera(sx - wx * next, sy - wy * next);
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

  /** Outlines the grass or tree brush: a circle of `radius` around `center`, in tiles. */
  setHoverBrush(center: [number, number], radius: number) {
    this.hover.visible = true;
    this.hover
      .clear()
      .circle(center[0] * TILE_SIZE, center[1] * TILE_SIZE, radius * TILE_SIZE)
      .stroke({ color: 0xffffff, alpha: 0.8, pixelLine: true });
  }

  /** Highlights grid edges and corners (the wall tool's target or rectangle). */
  setHoverEdges(edges: EdgeCoord[]) {
    this.hover.visible = edges.length > 0;
    const g = this.hover.clear();
    for (const e of edges) {
      const [[ax, ay], [bx, by]] = edgeVertices(e);
      if (e.side === "Corner") g.rect(ax * TILE_SIZE - 4, ay * TILE_SIZE - 4, 8, 8);
      else g.moveTo(ax * TILE_SIZE, ay * TILE_SIZE).lineTo(bx * TILE_SIZE, by * TILE_SIZE);
    }
    g.stroke({ color: 0xffffff, alpha: 0.8, width: 3 });
  }

  /** Outlines a door or window: its edge, its leaves, and for a hinged one the way they swing, from the hinges (design/openings.md). */
  setHoverOpening(edge: EdgeCoord, opening: Opening, motion: OpeningType["motion"]) {
    this.setHoverEdges([edge]);
    const px = 1 / this.world.scale.x;
    const g = this.hover;
    const at = ([x, y]: [number, number]): [number, number] => [x * TILE_SIZE, y * TILE_SIZE];
    const now = leaves(edge, opening, motion);
    if (motion === "swing" || motion === "double") {
      const shut = leaves(edge, { ...opening, open: 0 }, motion);
      const wide = leaves(edge, { ...opening, open: MAX_OPEN }, motion);
      shut.forEach((s, i) => {
        const [hx, hy] = at(s.hinge);
        const r = Math.hypot(s.tip[0] - s.hinge[0], s.tip[1] - s.hinge[1]) * TILE_SIZE;
        // The short way round from shut to open.
        const turn = Math.atan2(Math.sin(wide[i].angle - s.angle), Math.cos(wide[i].angle - s.angle));
        g.moveTo(...at(s.tip)).arc(hx, hy, r, s.angle, s.angle + turn, turn < 0);
      });
      g.stroke({ color: 0xffffff, alpha: 0.6, width: 1.5 * px });
    }
    for (const l of now) g.moveTo(...at(l.hinge)).lineTo(...at(l.tip));
    g.stroke({ color: 0xffd040, alpha: 0.9, width: 2 * px });
    if (motion !== "slide") for (const l of now) g.circle(...at(l.hinge), 4 * px).fill({ color: 0xffd040 }).stroke({ color: 0x000000, width: px });
  }

  /** Data cells on screen, inclusive. */
  visibleCells() {
    const { width, height } = this.app.screen;
    const [x0, y0] = this.screenToTile(0, 0);
    const [x1, y1] = this.screenToTile(width - 1, height - 1);
    return { x0, y0, x1, y1 };
  }

  /** Turns the noise tint on or off for all layers. Code-only; the UI sets the map's strength. */
  setVariationEnabled(on: boolean) {
    this.variationEnabled = on;
    this.applyAllProps();
  }

  private applyAllProps() {
    for (const l of this.mirror.layers) {
      const view = this.layers.get(l.id);
      if (view) this.applyProps(l, view);
    }
  }

  /** Grid lines over the map (top bar Grid, Shift+G). */
  setShowGrid(on: boolean) {
    this.grid.visible = on;
  }

  /** Debug overlay of blocking edges computed by Rust (red = both, yellow = light only, blue = move only). */
  setShowEdges(on: boolean) {
    this.showEdges = on;
    this.edgesDirty = on;
    if (!on) this.edges.clear();
  }

  // Lights --------------------------------------------------------------------

  /** Lighting preview: the light pass over the layers. */
  setLighting(on: boolean) {
    this.lightPass.setEnabled(on);
  }

  /** Effects toggle (top bar, Shift+F): particles and weather move, or are hidden (design/particles.md); grass
   * and trees sway or stand still. */
  setEffects(on: boolean) {
    this.particles.setEnabled(on);
    this.weather.setEnabled(on);
    this.wind.setMoving(on);
    this.barrier.setMoving(on);
  }

  /** Fog outside the playable area (design/fog-barrier.md): shown or hidden (Shift+M), see-through and outlined while it is painted. */
  setBarrier(on: boolean, painting: boolean) {
    this.barrier.setShown(on, painting);
  }

  /** Tree crowns (Shift+T): hidden, the ground under them can be worked on (design/trees.md, Rendering). */
  setCrowns(on: boolean) {
    this.trees.setCrowns(on);
  }

  /** Room each of a layer's tree types keeps, tiles. */
  treeRooms(layer: LayerMirror) {
    return this.trees.rooms(layer);
  }

  /** Radius rings and the outline are shown for the selected object only. */
  setSelectedObject(selected: ObjectId | null) {
    this.selectedObject = selected;
    this.points.selected = selected;
    this.gizmosDirty = true;
  }

  // Tokens --------------------------------------------------------------------

  /** PCs and NPCs are only drawn in modes that work with them. */
  setTokens(on: boolean) {
    this.tokensShown = on;
    this.syncTokens();
  }

  setSelectedTokens(ids: CharacterId[]) {
    this.selectedTokens = ids;
    this.syncTokens();
  }

  /** Shows a character being dragged in from the list, in place of its token on the map; null ends it. */
  setTokenGhost(character: Character | null) {
    if (!character && !this.tokenGhost) return;
    this.tokenGhost = character;
    this.syncTokens();
  }

  /** Redraws the tokens and what they carry. A hidden one's light and effect are off, as players will see it. */
  private syncTokens() {
    const ghost = this.tokenGhost;
    // The selected ones are on top, so they can be dragged out from under another.
    const selected = (c: Character) => Number(this.selectedTokens.includes(c.id));
    const placed = this.mirror.characters.filter((c) => c.at && c.id !== ghost?.id).sort((a, b) => selected(a) - selected(b));
    const shown = !this.tokensShown ? [] : ghost ? [...placed, ghost] : placed;
    this.tokens.sync(shown, ghost?.id ?? null);
    const carried = shown.filter((c) => !c.hidden).map(tokenObject);
    this.lightPass.tokens = carried.flatMap((o) => lightOf(o) ?? []);
    this.particles.tokens = carried.filter((o) => o.particles);
    this.gizmosDirty = true;
  }

  /** Puts the tokens' lit effects over everything on the top visible layer but its tree crowns. */
  private placeTokenEffects() {
    const top = [...this.mirror.layers].reverse().find((l) => l.visible);
    const parent = (top && this.layers.get(top.id)?.container) ?? this.layerRoot;
    this.tokens.fx.removeFromParent();
    // The crowns are a layer's last child.
    parent.addChildAt(this.tokens.fx, Math.max(0, parent.children.length - (top ? 1 : 0)));
  }

  /** The topmost token under the screen point; point badges are over them. */
  tokenAt(sx: number, sy: number): Character | null {
    if (!this.tokensShown || this.points.at(sx, sy) !== null) return null;
    return this.tokens.at(...this.screenToWorld(sx, sy));
  }

  setPointStyle(style: PointStyle) {
    this.points.style = style;
    this.gizmosDirty = true;
  }

  /** Shows the badge of a point being dragged in: on `object`, at its corner if it has a sprite. */
  setPointGhost(object: MapObject | null) {
    this.points.ghost = object && { ...object, id: -1 };
    this.gizmosDirty = true;
  }

  /** Where an object's point badge goes, screen px. */
  private pointAnchor(o: MapObject) {
    const s = this.world.scale.x * TILE_SIZE;
    const corners = this.handles(o)?.corners ?? [o.pos];
    return { x: Math.max(...corners.map((c) => c[0])) * s + this.world.x, y: Math.min(...corners.map((c) => c[1])) * s + this.world.y, corner: !!o.sprite };
  }

  /** An object's image size in tiles, before its scale; null without a sprite. */
  objectSize(o: MapObject): [number, number] | null {
    return o.sprite ? this.propTextures.size(o.sprite) : null;
  }

  /** The topmost object under the screen point: point badges first (also of hidden layers), then light icons
   * and sprites of visible layers. */
  objectAt(sx: number, sy: number): { layer: LayerMirror; object: MapObject; icon: boolean } | null {
    const point = this.points.at(sx, sy);
    const [layer, object] = point === null ? [] : [this.mirror.objectLayer(point), this.mirror.object(point)];
    if (layer && object) return { layer, object, icon: true };
    const s = this.world.scale.x * TILE_SIZE;
    const [wx, wy] = this.screenToWorld(sx, sy);
    const top = [...this.mirror.layers].reverse().filter((l) => l.visible);
    for (const layer of top)
      for (const object of [...layer.objects].reverse()) {
        const l = lightOf(object);
        if (l && Math.hypot(l.pos[0] - wx, l.pos[1] - wy) * s <= LIGHT_ICON_PX + 3) return { layer, object, icon: true };
        const fx = object.particles && objectPoint(object, object.particles.offset);
        if (fx && Math.abs(fx[0] - wx) * s + Math.abs(fx[1] - wy) * s <= EFFECT_ICON_PX + 4) return { layer, object, icon: true };
      }
    for (const layer of top)
      for (const object of [...layer.objects].reverse()) {
        const size = this.objectSize(object);
        if (!size) continue;
        // Into the sprite's own frame: undo position, rotation and scale.
        const a = (-object.rotation * Math.PI) / 180;
        const [dx, dy] = [(wx - object.pos[0]) / object.scale, (wy - object.pos[1]) / object.scale];
        const [lx, ly] = [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
        if (Math.abs(lx) <= size[0] / 2 && Math.abs(ly) <= size[1] / 2) return { layer, object, icon: false };
      }
    return null;
  }

  /** Shows an object being dragged in from a tab (sprite, light icon, rings and its light), or hides it. */
  setGhost(object: MapObject | null) {
    this.ghost = object;
    this.lightPass.ghost = object && lightOf({ ...object, id: -1 });
    this.particles.ghost = object;
    this.ghostSprite.visible = !!object?.sprite;
    if (object?.sprite) placeSprite(this.ghostSprite, object, this.propTextures);
    this.gizmosDirty = true;
  }

  /** Lights of visible layers, bottom layer first. */
  private visibleLights() {
    return this.mirror
      .allLights()
      .filter(({ layer }) => layer.visible)
      .map(({ light }) => light);
  }

  /** Refreshes every layer's prop sprites and the gizmos. */
  private syncProps() {
    for (const l of this.mirror.layers) this.layers.get(l.id)?.props.sync(l.objects, this.propTextures);
    if (this.ghost?.sprite) placeSprite(this.ghostSprite, this.ghost, this.propTextures);
    this.gizmosDirty = true;
  }

  /** World points of a prop's transform handles: four corners (scale) and the rotate knob above its top edge. */
  private handles(o: MapObject) {
    const size = this.objectSize(o);
    if (!size) return null;
    const [w, h] = [size[0] / 2, size[1] / 2];
    const corners = ([[-w, -h], [w, -h], [w, h], [-w, h]] as [number, number][]).map((c) => objectPoint(o, c));
    const top = objectPoint(o, [0, -h]);
    // The knob stays a fixed screen distance out, whatever the zoom and scale.
    const a = (o.rotation * Math.PI) / 180;
    const out = ROTATE_PX / (this.world.scale.x * TILE_SIZE);
    const knob: [number, number] = [top[0] + Math.sin(a) * out, top[1] - Math.cos(a) * out];
    return { corners, top, knob };
  }

  /** Screen box around an object with its handles (a bare light or effect: its icon), or null if it is gone. */
  objectBox(id: ObjectId): { x0: number; y0: number; x1: number; y1: number } | null {
    const o = this.mirror.object(id);
    if (!o) return null;
    const hs = this.handles(o);
    const part = o.light ?? o.particles;
    const points = hs ? [...hs.corners, hs.knob] : [part ? objectPoint(o, part.offset) : o.pos];
    const pad = hs ? HANDLE_PX : Math.max(LIGHT_ICON_PX, EFFECT_ICON_PX);
    const s = this.world.scale.x * TILE_SIZE;
    const xs = points.map((p) => p[0] * s + this.world.x);
    const ys = points.map((p) => p[1] * s + this.world.y);
    return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
  }

  /** Which transform handle of the selected prop `o` is under the screen point, with the cursor it shows. */
  handleAt(sx: number, sy: number, o: MapObject): { part: "rotate" | "scale"; cursor: string } | null {
    const hs = this.handles(o);
    if (!hs) return null;
    const s = this.world.scale.x * TILE_SIZE;
    const [wx, wy] = this.screenToWorld(sx, sy);
    const near = ([x, y]: [number, number], r: number) => Math.hypot(x - wx, y - wy) * s <= r;
    if (near(hs.knob, HANDLE_PX + 4)) return { part: "rotate", cursor: "grab" };
    const c = hs.corners.find((p) => near(p, HANDLE_PX + 3));
    if (!c) return null;
    // Resize arrows along the corner's diagonal as it looks on screen.
    const diag = (c[0] - o.pos[0]) * (c[1] - o.pos[1]) > 0 ? "nwse-resize" : "nesw-resize";
    return { part: "scale", cursor: diag };
  }

  /** Whether the selected effect's radius ring is under the screen point. */
  effectRingAt(sx: number, sy: number, o: MapObject): boolean {
    const p = o.particles;
    if (!p || p.radius <= 0) return false;
    const s = this.world.scale.x * TILE_SIZE;
    const [wx, wy] = this.screenToWorld(sx, sy);
    const [cx, cy] = objectPoint(o, p.offset);
    return Math.abs(Math.hypot(cx - wx, cy - wy) - p.radius) * s <= 6;
  }

  /** Which radius ring of `light` is under the screen point, if any. */
  ringAt(sx: number, sy: number, light: Light): "bright" | "dim" | null {
    const s = this.world.scale.x * TILE_SIZE;
    const [wx, wy] = this.screenToWorld(sx, sy);
    const d = Math.hypot(light.pos[0] - wx, light.pos[1] - wy);
    // Dim first: when the rings coincide, dragging outwards should grow the light.
    if (Math.abs(d - light.dim) * s <= 6) return "dim";
    if (Math.abs(d - light.bright) * s <= 6) return "bright";
    return null;
  }

  private drawGizmos() {
    this.gizmosDirty = false;
    this.points.update(this.mirror.allObjects().map(({ object }) => object), (o) => this.pointAnchor(o));
    this.tokens.placeLabels(this.world);
    const g = this.gizmos.clear();
    const px = 1 / this.world.scale.x; // one screen pixel in world units
    // A ring around each selected token; one alone also shows those of its light and effect.
    for (const id of this.tokensShown && !this.tokenGhost ? this.selectedTokens : []) {
      const token = this.mirror.character(id);
      if (!token?.at) continue;
      const o = tokenObject(token);
      const [x, y] = [token.at[0] * TILE_SIZE, token.at[1] * TILE_SIZE];
      const r = (token.size * TILE_SIZE) / 2 + 3 * px;
      g.circle(x, y, r).stroke({ color: 0x000000, width: 4 * px }).circle(x, y, r).stroke({ color: 0xffffff, width: 2 * px });
      if (token.hidden || this.selectedTokens.length > 1) continue;
      const l = lightOf(o);
      if (l) {
        g.circle(x, y, l.dim * TILE_SIZE).stroke({ color: l.color, alpha: 0.9, width: px });
        if (l.bright > 0) g.circle(x, y, l.bright * TILE_SIZE).stroke({ color: l.color, alpha: 0.9, width: 2 * px });
      }
      const p = token.particles;
      // A smaller one is under the token, where it can't be dragged.
      if (p && p.radius > token.size / 2) g.circle(x, y, p.radius * TILE_SIZE).stroke({ color: this.propTextures.entry(p.effect)?.color ?? 0xffffff, alpha: 0.9, width: px });
    }
    const ghost = this.lightPass.ghost;
    // The selected prop's outline, following its rotation and scale.
    const sel = this.selectedObject === null ? undefined : this.mirror.object(this.selectedObject);
    const hs = sel && this.handles(sel);
    if (hs) {
      const W = (p: [number, number]): [number, number] => [p[0] * TILE_SIZE, p[1] * TILE_SIZE];
      const outline = hs.corners.flatMap(W);
      g.poly(outline).stroke({ color: 0x000000, width: 3 * px }).poly(outline).stroke({ color: 0xffffff, width: px });
      // Rotate knob on a stem from the top edge; square scale handles on the corners.
      const [tx, ty] = W(hs.top);
      const [kx, ky] = W(hs.knob);
      g.moveTo(tx, ty).lineTo(kx, ky).stroke({ color: 0xffffff, width: px });
      g.circle(kx, ky, HANDLE_PX * px).fill({ color: 0xffffff }).stroke({ color: 0x000000, width: px });
      const k = HANDLE_PX * px;
      for (const c of hs.corners) {
        const [x, y] = W(c);
        g.rect(x - k, y - k, 2 * k, 2 * k).fill({ color: 0xffffff }).stroke({ color: 0x000000, width: px });
      }
    }
    // Effect icons: a diamond in the effect's color at the emitter, its radius ring when selected.
    const fxObjects = this.mirror.layers.filter((l) => l.visible).flatMap((l) => l.objects.filter((o) => o.particles));
    if (this.ghost?.particles) fxObjects.push({ ...this.ghost, id: -1 });
    for (const o of fxObjects) {
      const p = o.particles!;
      const [x, y] = objectPoint(o, p.offset).map((v) => v * TILE_SIZE);
      const selected = o.id === this.selectedObject || o.id === -1;
      const color = p.on ? (this.propTextures.entry(p.effect)?.color ?? 0xffffff) : 0x777777;
      if (selected && p.radius > 0) g.circle(x, y, p.radius * TILE_SIZE).stroke({ color, alpha: 0.9, width: px });
      const r = EFFECT_ICON_PX * px;
      g.poly([x, y - r, x + r, y, x, y + r, x - r, y]);
      if (!o.hidden) g.fill({ color });
      g.stroke({ color: selected ? 0xffffff : 0x000000, width: (selected ? 3 : 2) * px });
      if (o.hidden) g.poly([x, y - r, x + r, y, x, y + r, x - r, y]).stroke({ color, width: px, alignment: 1 });
    }
    for (const l of [...this.visibleLights(), ...(ghost ? [ghost] : [])]) {
      const x = l.pos[0] * TILE_SIZE;
      const y = l.pos[1] * TILE_SIZE;
      const selected = l.id === this.selectedObject || l === ghost;
      if (selected) {
        const alpha = 0.9;
        g.circle(x, y, l.dim * TILE_SIZE).stroke({ color: l.color, alpha, width: px });
        if (l.bright > 0) g.circle(x, y, l.bright * TILE_SIZE).stroke({ color: l.color, alpha, width: 2 * px });
      }
      // Icon: a filled dot (gray when off), hollow when hidden from players; white ring when selected.
      const r = LIGHT_ICON_PX * px;
      g.circle(x, y, r);
      if (!l.hidden) g.fill({ color: l.on ? l.color : 0x777777 });
      g.stroke({ color: selected ? 0xffffff : 0x000000, width: (selected ? 3 : 2) * px });
      if (l.hidden) g.circle(x, y, r).stroke({ color: l.on ? l.color : 0x777777, width: px, alignment: 1 });
    }
  }

  // Areas and roofs ------------------------------------------------------------

  /** Editor overlay of areas in their colors, or only their outlines; the selected one is outlined in white. */
  setAreaOverlay(on: boolean, selected: AreaId | null, filled: boolean) {
    this.areasFilled = filled;
    this.showAreas = on;
    this.selectedArea = selected;
    this.areaOverlay.visible = on;
    this.overlayDirty = true;
  }

  /** Roofs are drawn only while on (the editor's roof toggle). */
  setRoofs(on: boolean) {
    this.roofsOn = on;
    this.roofsDirty = true;
  }

  /** The cell under the pointer, or null; the roof over its room (or area) fades so its inside shows. */
  setPointerTile(tile: [number, number] | null) {
    const area = tile ? this.mirror.areaAt(tile[0], tile[1]) : null;
    if (area === this.hoverArea) return;
    this.hoverArea = area;
    if (this.roofsOn) this.roofsDirty = true;
  }

  /**
   * One dual-grid tiling per roofed building, over its own and its rooms' cells, in two groups:
   * the room under the pointer faded below, the closed roof on top so its edge wraps around it.
   * Open rooms get no roof at all; the closed roof's edge wraps around them too (design/areas.md, Rooms).
   */
  private drawRoofs() {
    this.roofsDirty = false;
    for (const chunk of this.roofChunks.values()) chunk.container.destroy({ children: true });
    this.roofChunks.clear();
    if (!this.roofsOn) return;
    const roofed = this.mirror.areas.filter((a) => a.parent === null && a.roof);
    this.roofPriority = new Map(roofed.map((a, i) => [a.id, i]));
    this.roofTextures = roofed.flatMap((a) => {
      const t = this.texturesFor({ atlas: a.roof, color: a.color });
      return [t, t];
    });
    if (!roofed.length) return;
    // Area (room or building) → priority of its cells, or -1 for no roof.
    const priority = new Map<AreaId, number>();
    for (const a of this.mirror.areas) {
      const i = this.roofPriority.get(a.parent ?? a.id);
      const hovered = a.id === this.hoverArea;
      priority.set(a.id, i === undefined || this.mirror.isOpen(a.id) ? -1 : 2 * i + (hovered ? 0 : 1));
    }
    const needed = new Set<string>();
    for (const key of this.mirror.areaChunks.keys()) {
      const [cx, cy] = parseKey(key);
      for (const [x, y] of tilesTouching(cx, cy)) if (this.inRange(x, y)) needed.add(chunkKey(x, y));
    }
    const seed = this.mirror.settings.seed;
    for (const key of needed) {
      const [cx, cy] = parseKey(key);
      const chunk = new ChunkView();
      chunk.place(cx, cy);
      for (let i = 0; i < CHUNK_SIZE * CHUNK_SIZE; i++) {
        const x = cx * CHUNK_SIZE + (i % CHUNK_SIZE);
        const y = cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
        const corners = CORNERS.map(([dx, dy]) => {
          const a = this.mirror.areaAt(x + dx, y + dy);
          return a === null ? -1 : (priority.get(a) ?? -1);
        });
        if (corners.some((c) => c >= 0)) chunk.setTile(i, tileParts(corners), this.roofTextures, x, y, seed);
      }
      for (let p = 0; p < this.roofTextures.length; p += 2) chunk.setGroupAlpha(p, ROOF_FADE);
      this.roofRoot.addChild(chunk.container);
      this.roofChunks.set(key, chunk);
    }
  }

  /** Roofs are outside: lit by sky + sun only (no shadows on them), while the lighting preview is on. */
  private tintRoofs() {
    this.roofRoot.tint = this.lightPass.isEnabled ? openLight(this.mirror.settings) : 0xffffff;
  }

  // Textures ------------------------------------------------------------------

  /** A terrain's sprites: its library atlas once loaded, a color placeholder until then. */
  private texturesFor(t: Pick<Terrain, "atlas" | "color">): TerrainTextures {
    const placeholder = `color:${t.color}`;
    if (t.atlas) {
      const ready = this.atlases.get(t.atlas);
      if (ready) return ready;
      if (!this.loading.has(t.atlas)) {
        this.loading.add(t.atlas);
        void this.track(this.loadAtlas(t.atlas));
      }
    }
    let textures = this.atlases.get(placeholder);
    if (!textures) this.atlases.set(placeholder, (textures = sliceAtlas(placeholderAtlas(t.color))));
    return textures;
  }

  private async track(load: Promise<void>) {
    this.pending++;
    await load;
    this.pending--;
  }

  /** Every tile, wall and door is drawn with its art. */
  get ready() {
    return this.pending === 0;
  }

  private async loadAtlas(id: string) {
    try {
      const [bitmap, library] = await Promise.all([libraryImage(id).then(createImageBitmap), api.library()]);
      const entry = library[id];
      const variants = entry?.variants ? await this.loadVariants(entry.variants) : undefined;
      const opts = { weights: entry?.variant_weights, flip: entry?.flip };
      this.atlases.set(id, sliceAtlas(Texture.from(bitmap, true), variants, opts));
      this.syncLayers();
    } catch (err) {
      console.warn(`atlas ${id} unavailable, using its color:`, err); // e.g. built-in art not added yet
    }
  }

  /** A `_variants` sheet; a missing or broken one just means no variants. */
  private async loadVariants(id: LibraryId) {
    try {
      const bitmap = await createImageBitmap(await libraryImage(id));
      return { sheet: Texture.from(bitmap, true), cells: findVariantCells(bitmap) };
    } catch (err) {
      console.warn(`variants ${id} unavailable:`, err);
      return undefined;
    }
  }

  /** A wall type's sprites: its library atlas once loaded, a color placeholder until then. */
  private wallTexturesFor(w: WallType): WallTextures {
    if (w.atlas) {
      const ready = this.wallAtlases.get(w.atlas);
      if (ready) return ready;
      if (!this.loading.has(w.atlas)) {
        this.loading.add(w.atlas);
        void this.track(this.loadWallAtlas(w.atlas));
      }
    }
    const placeholder = `color:${w.color}`;
    let textures = this.wallAtlases.get(placeholder);
    if (!textures) this.wallAtlases.set(placeholder, (textures = sliceWallAtlas(placeholderWallAtlas(w.color))));
    return textures;
  }

  private async loadWallAtlas(id: string) {
    try {
      const bitmap = await createImageBitmap(await libraryImage(id));
      this.wallAtlases.set(id, sliceWallAtlas(Texture.from(bitmap, true)));
      this.syncLayers();
    } catch (err) {
      console.warn(`wall atlas ${id} unavailable, using its color:`, err);
    }
  }

  /** A door or window type's sprites: its row of the sheet once loaded, a color placeholder until then. */
  private openingTexturesFor(o: OpeningType): OpeningTextures {
    if (o.atlas) {
      const ready = this.openingAtlases.get(o.atlas);
      if (ready) return ready;
      if (!this.loading.has(o.atlas)) {
        this.loading.add(o.atlas);
        void this.track(this.loadOpening(o.atlas));
      }
    }
    const placeholder = `color:${o.color}:${o.motion}`;
    let textures = this.openingAtlases.get(placeholder);
    if (!textures) this.openingAtlases.set(placeholder, (textures = sliceOpening(placeholderOpening(o.color, o.motion), 0)));
    return textures;
  }

  private async loadOpening(id: LibraryId) {
    try {
      const [bitmap, library] = await Promise.all([libraryImage(id).then(createImageBitmap), api.library()]);
      this.openingAtlases.set(id, sliceOpening(Texture.from(bitmap, true), library[id]?.row ?? 0));
      this.syncLayers();
    } catch (err) {
      console.warn(`door or window ${id} unavailable, using its color:`, err);
    }
  }

  // Layers & chunks -----------------------------------------------------------

  private syncLayers() {
    const ids = new Set(this.mirror.layers.map((l) => l.id));
    for (const [id, view] of this.layers) {
      if (ids.has(id)) continue;
      view.chunks.forEach((c) => this.release(c));
      view.container.destroy();
      view.walls.destroy();
      this.grass.removeLayer(id);
      this.trees.removeLayer(id);
      view.variation.destroy();
      this.layers.delete(id);
    }
    this.mirror.layers.forEach((l, i) => {
      let view = this.layers.get(l.id);
      if (!view) {
        const variation = new VariationFilter(this.mirror.settings.seed);
        const tiles = new Container();
        const terrain = tiles.addChild(new Container());
        tiles.addChild(this.grass.container(l.id));
        const walls = new WallLayer();
        const props = new PropLayer();
        const fx = new Container();
        const container = new Container();
        const { trunks, crowns } = this.trees.containers(l.id);
        // Crowns are over everything on the layer (design/trees.md, Rendering).
        container.addChild(tiles, trunks, walls.container, props.container, fx, crowns);
        view = { container, tiles, terrain, walls, props, fx, wallPriority: new Map(), wallTextures: [], openingTextures: new Map(), chunks: new Map(), priority: new Map(), textures: [], variation };
        this.layers.set(l.id, view);
      }
      // Rebuild chunks: terrains, atlases or contents may have changed.
      view.chunks.forEach((c) => this.release(c));
      view.chunks.clear();
      view.priority = new Map(l.terrains.map((t, p) => [t.id, p]));
      view.textures = l.terrains.map((t) => withWeights(this.texturesFor(t), t.variant_weights));
      view.wallPriority = new Map(l.wall_types.map((w, p) => [w.id, p]));
      view.wallTextures = l.wall_types.map((w) => this.wallTexturesFor(w));
      view.openingTextures = new Map(l.opening_types.map((o) => [o.id, this.openingTexturesFor(o)]));
      this.drawWalls(l, view);
      this.grass.touchAll(l.id);
      this.trees.touch(l.id);
      view.props.sync(l.objects, this.propTextures);
      view.variation.seed = this.mirror.settings.seed;
      view.variation.setCamera(this.world, this.app.renderer.resolution);
      this.applyProps(l, view);
      this.layerRoot.addChildAt(view.container, i);
      this.lightPass.walls.addChildAt(view.walls.cover, i);
    });
    this.placeTokenEffects();
    this.dirty = true;
    this.edgesDirty = true;
    this.roofsDirty = true;
    this.grassDirty = true;
    this.treesDirty = true;
  }

  /** Visibility and opacity from the layer's props; noise tint from the map settings. */
  private applyProps(l: LayerMirror, view: LayerView) {
    const { variation } = this.mirror.settings;
    view.container.visible = view.walls.cover.visible = l.visible;
    this.trees.setVisible(l.id, l.visible);
    view.container.alpha = l.opacity;
    view.variation.strength = variation;
    // Skip the extra render pass when the tint would do nothing.
    const on = this.variationEnabled && variation > 0;
    view.tiles.filters = on ? [view.variation] : [];
  }

  /** Display tile (x, y) of a layer: corner priorities → sprites. */
  private drawTile(layer: LayerMirror, view: LayerView, chunk: ChunkView, x: number, y: number) {
    const corners = CORNERS.map(([dx, dy]) => {
      const t = this.mirror.get(layer, x + dx, y + dy);
      return t === null ? -1 : (view.priority.get(t) ?? -1);
    });
    chunk.setTile(splitTile(x, y).index, tileParts(corners), view.textures, x, y, this.mirror.settings.seed);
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

  /** Redraws every edge wall of a layer. */
  private drawWalls(layer: LayerMirror, view: LayerView) {
    view.walls.clear();
    const vertices = new Map<string, [number, number]>();
    for (const [key, chunk] of layer.wallChunks) {
      const [cx, cy] = parseKey(key);
      chunk.forEach((w, i) => {
        if (!w) return;
        const cell = i % (CHUNK_SIZE * CHUNK_SIZE);
        const edge: EdgeCoord = {
          cell: [cx * CHUNK_SIZE + (cell % CHUNK_SIZE), cy * CHUNK_SIZE + Math.floor(cell / CHUNK_SIZE)],
          side: (["Top", "Left", "Corner"] as const)[Math.floor(i / (CHUNK_SIZE * CHUNK_SIZE))],
        };
        for (const v of edgeVertices(edge)) vertices.set(`${v[0]},${v[1]}`, v);
        if (w.opening) this.drawOpening(layer, view, edge);
      });
    }
    for (const [x, y] of vertices.values()) this.drawVertex(layer, view, x, y);
  }

  private drawOpening(layer: LayerMirror, view: LayerView, edge: EdgeCoord) {
    const wall = this.mirror.getWall(layer, edge);
    const type = this.mirror.openingType(layer, wall);
    view.walls.setOpening(edge, wall?.opening, type, type && view.openingTextures.get(type.id));
  }

  private drawVertex(layer: LayerMirror, view: LayerView, x: number, y: number) {
    const walls = vertexEdges(x, y).map((e) => this.mirror.getWall(layer, e));
    const doors = walls.map((w) => (this.mirror.openingType(layer, w)?.motion ?? "fixed") !== "fixed");
    const corner = this.mirror.getWall(layer, { cell: [x, y], side: "Corner" });
    view.walls.setVertex(x, y, vertexParts(walls, doors, corner, view.wallPriority), view.wallTextures);
  }

  private onEdge(layerId: LayerId, edge: EdgeCoord) {
    const layer = this.mirror.layer(layerId);
    const view = this.layers.get(layerId);
    if (!layer || !view) return;
    for (const [x, y] of edgeVertices(edge)) this.drawVertex(layer, view, x, y);
    this.drawOpening(layer, view, edge);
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
        view.terrain.addChild(chunk.container);
        view.chunks.set(key, chunk);
      }
    }
  }

  private syncGrass() {
    this.grassDirty = false;
    this.grass.sync((cx, cy) => this.inRange(cx, cy), this.world.scale.x);
  }

  private syncTrees() {
    this.treesDirty = false;
    this.trees.sync(this.range);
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
      this.grassDirty = this.treesDirty = true;
      for (const view of this.layers.values()) view.variation.setCamera(this.world, this.app.renderer.resolution);
      this.edgesDirty = true;
      this.gizmosDirty = true;
      // Roofs follow the visible chunks; the overlay's line width follows the zoom.
      const view = `${this.range.x0},${this.range.y0},${this.range.x1},${this.range.y1}|${this.world.scale.x}`;
      if (view !== this.lastView) {
        if (view.split("|")[0] !== this.lastView.split("|")[0]) this.roofsDirty = true;
        this.overlayDirty = true;
        this.lastView = view;
      }
    }
    if (this.grassDirty) this.syncGrass();
    if (this.treesDirty) this.syncTrees();
    if (this.roofsDirty) this.drawRoofs();
    this.tintRoofs();
    // Painting thick walls moves area outlines too.
    if (this.showAreas && (this.overlayDirty || this.overlayVersion !== this.mirror.shapeVersion)) {
      this.overlayDirty = false;
      this.overlayVersion = this.mirror.shapeVersion;
      drawAreaOverlay(this.areaOverlay, this.mirror, this.selectedArea, 1 / this.world.scale.x, this.areasFilled);
    }
    const time = performance.now() / 1000;
    const dt = this.app.ticker.deltaMS / 1000;
    this.wind.update(this.mirror.settings, dt);
    this.particles.update(dt, this.visibleCells(), (id) => {
      if (id === TOKENS) return this.tokens.fx;
      const view = this.layers.get(id);
      return view && this.mirror.layer(id)?.visible ? view.fx : null;
    });
    this.lightPass.update(this.world, time, this.weather.active, this.roofsOn);
    this.lightPass.flash = this.weather.update(this.world, dt, time, this.roofsOn, this.lightPass.weatherLight);
    this.barrier.update(this.world, dt);
    if (this.gizmosDirty) this.drawGizmos();
    if (this.showEdges && this.edgesDirty && !this.edgesLoading) void this.drawEdges();
  };
}
