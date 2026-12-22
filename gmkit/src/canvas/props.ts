// Prop sprites (design/hierarchy.md): one container per layer above its tiles and walls,
// one sprite per object with a sprite part, in the layer's object order.
import { Container, Sprite, Texture } from "pixi.js";
import { api, libraryImage } from "../map/api";
import type { LibraryEntry, LibraryId, MapObject, ObjectId } from "../map/types";
import { TILE_SIZE } from "./dualgrid";
import { objectPoint } from "../map/mirror";

/** Most corners a prop's outline keeps; rounder props are simplified to this. */
const OUTLINE_POINTS = 16;
/** The placeholder square's outline, as a share of its 1-tile box. */
const PLACEHOLDER_OUTLINE: [number, number][] = [
  [-0.375, -0.375],
  [0.375, -0.375],
  [0.375, 0.375],
  [-0.375, 0.375],
];

/** Hidden (GM-only) props are drawn see-through in the editor. */
const HIDDEN_ALPHA = 0.5;

/** Prop images by library id: the image once loaded, a 1-tile square in the prop's color until then. */
export class PropTextures {
  private textures = new Map<string, Texture>();
  /** Convex hull of each loaded image's opaque pixels, in shares of its box from the center. */
  private outlines = new Map<LibraryId, [number, number][]>();
  private loading = new Set<LibraryId>();
  private entries: Record<LibraryId, LibraryEntry> = {};
  private alive = true;

  /** `onChange`: an image or the library list arrived; sprites should be refreshed. */
  constructor(private onChange: () => void) {
    void api.library().then((entries) => {
      this.entries = entries;
      if (this.alive) onChange();
    });
  }

  entry(id: LibraryId): LibraryEntry | undefined {
    return this.entries[id];
  }

  /** A prop's size on the map in tiles, before its scale: the manifest's `size`, else the image at 32 px per tile. */
  size(id: LibraryId): [number, number] {
    const size = this.entries[id]?.size;
    if (size) return size;
    const t = this.get(id);
    return [t.width / TILE_SIZE, t.height / TILE_SIZE];
  }

  /** A prop's normal map once loaded; null if it has none or it is still loading (design/normal-maps.md). */
  normal(id: LibraryId): Texture | null {
    const n = this.entries[id]?.normal;
    return n ? (this.textures.get(n) ?? (this.get(n), null)) : null;
  }

  /** The loaded image, or null while it loads (starts loading it). */
  ready(id: LibraryId): Texture | null {
    const t = this.textures.get(id);
    if (!t) this.get(id);
    return t ?? null;
  }

  get(id: LibraryId): Texture {
    const loaded = this.textures.get(id);
    if (loaded) return loaded;
    if (!this.loading.has(id)) {
      this.loading.add(id);
      void this.load(id);
    }
    const color = this.entries[id]?.color ?? 0x808080;
    const key = `color:${color}`;
    let placeholder = this.textures.get(key);
    if (!placeholder) this.textures.set(key, (placeholder = placeholderProp(color)));
    return placeholder;
  }

  private async load(id: LibraryId) {
    try {
      const bitmap = await createImageBitmap(await libraryImage(id));
      if (!this.alive) return;
      this.outlines.set(id, opaqueHull(bitmap));
      this.textures.set(id, Texture.from(bitmap, true));
      this.onChange();
    } catch (err) {
      console.warn(`prop ${id} unavailable, using its color:`, err);
    }
  }

  /**
   * A prop's outline in shares of its box, centered (design/hierarchy.md, Prop shadows). The same
   * array until the image loads, so callers can tell when it changed.
   */
  outline(id: LibraryId): [number, number][] {
    this.get(id);
    return this.outlines.get(id) ?? PLACEHOLDER_OUTLINE;
  }

  destroy() {
    this.alive = false;
    for (const t of this.textures.values()) t.source.destroy();
    this.textures.clear();
  }
}

/** A square in the prop's color with a dark rim, while its image is missing. */
function placeholderProp(color: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TILE_SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000000aa";
  ctx.fillRect(4, 4, TILE_SIZE - 8, TILE_SIZE - 8);
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  ctx.fillRect(6, 6, TILE_SIZE - 12, TILE_SIZE - 12);
  return Texture.from(canvas, true);
}

/**
 * Convex hull of the pixels with alpha ≥ 50 %, in shares of the image from its center, at most
 * `OUTLINE_POINTS` corners. Wound so the signed area (x right, y down) is positive.
 */
function opaqueHull(bitmap: ImageBitmap): [number, number][] {
  const { width: w, height: h } = bitmap;
  const ctx = new OffscreenCanvas(w, h).getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  // Per row, the outer corners of its first and last opaque pixel: enough for the hull.
  const pts: [number, number][] = [];
  for (let y = 0; y < h; y++) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 128) continue;
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0) continue;
    pts.push([first, y], [first, y + 1], [last + 1, y], [last + 1, y + 1]);
  }
  if (pts.length === 0) return PLACEHOLDER_OUTLINE;
  const hull = simplify(convexHull(pts), OUTLINE_POINTS);
  return hull.map(([x, y]) => [x / w - 0.5, y / h - 0.5]);
}

/** Monotone chain; positive signed area with x right, y down. */
export function convexHull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Drops the corner adding the least area until `max` are left (Visvalingam). */
function simplify(hull: [number, number][], max: number) {
  const h = [...hull];
  const area = (i: number) => {
    const [a, b, c] = [h[(i + h.length - 1) % h.length], h[i], h[(i + 1) % h.length]];
    return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  };
  while (h.length > max) {
    let best = 0;
    for (let i = 1; i < h.length; i++) if (area(i) < area(best)) best = i;
    h.splice(best, 1);
  }
  return h;
}

/** A light-blocking prop's outline on the map, tile units (design/hierarchy.md, Prop shadows). */
export function propOutline(o: MapObject, textures: PropTextures): [number, number][] {
  const [w, h] = textures.size(o.sprite!);
  return textures.outline(o.sprite!).map(([u, v]) => objectPoint(o, [u * w, v * h]));
}

/** A prop that blocks light (design/hierarchy.md, Prop shadows): its center and convex outline, tiles. */
export interface PropOccluder {
  pos: [number, number];
  points: [number, number][];
}

/** Whether (x, y) is inside a convex outline. */
export function inside(points: [number, number][], x: number, y: number) {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const c = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (c === 0) continue;
    if (sign !== 0 && c !== sign) return false;
    sign = c;
  }
  return true;
}

/**
 * Whether another prop stands on the line from `o`'s center to (x, y), so `o` is in its shadow as a
 * whole. Props standing on one another (a center inside the other's outline) don't shade each other.
 */
export function propShaded(o: PropOccluder, others: PropOccluder[], x: number, y: number) {
  const [px, py] = o.pos;
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  return others.some((c) => {
    if (c === o || inside(c.points, px, py) || inside(o.points, ...c.pos)) return false;
    return c.points.some(([ax, ay], i) => {
      const [bx, by] = c.points[(i + 1) % c.points.length];
      // `>` on both corners, so a line right through a corner still crosses one of its two edges.
      return side(px, py, x, y, ax, ay) > 0 !== side(px, py, x, y, bx, by) > 0 && side(ax, ay, bx, by, px, py) * side(ax, ay, bx, by, x, y) < 0;
    });
  });
}

/** Places a sprite for an object: centered on its position, rotated and scaled. */
export function placeSprite(s: Sprite, o: MapObject, textures: PropTextures) {
  const t = (s.texture = textures.get(o.sprite!));
  const [w, h] = textures.size(o.sprite!);
  s.position.set(o.pos[0] * TILE_SIZE, o.pos[1] * TILE_SIZE);
  s.angle = o.rotation;
  s.scale.set((o.scale * w * TILE_SIZE) / t.width, (o.scale * h * TILE_SIZE) / t.height);
  s.alpha = o.hidden ? HIDDEN_ALPHA : 1;
}

/** The sprites of one layer's props. */
export class PropLayer {
  readonly container = new Container();
  private sprites = new Map<ObjectId, Sprite>();

  sync(objects: MapObject[], textures: PropTextures) {
    const props = objects.filter((o) => o.sprite);
    const ids = new Set(props.map((o) => o.id));
    for (const [id, s] of this.sprites) {
      if (ids.has(id)) continue;
      s.destroy();
      this.sprites.delete(id);
    }
    props.forEach((o, i) => {
      let s = this.sprites.get(o.id);
      if (!s) this.sprites.set(o.id, (s = new Sprite({ anchor: 0.5 })));
      placeSprite(s, o, textures);
      // Children follow the list order: index 0 is drawn first (bottom).
      const children = this.container.children;
      if (s.parent !== this.container) this.container.addChildAt(s, Math.min(i, children.length));
      else if (children[i] !== s) this.container.setChildIndex(s, Math.min(i, children.length - 1));
    });
  }
}
