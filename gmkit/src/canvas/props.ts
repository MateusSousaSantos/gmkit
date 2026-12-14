// Prop sprites (design/hierarchy.md): one container per layer above its tiles and walls,
// one sprite per object with a sprite part, in the layer's object order.
import { Container, Sprite, Texture } from "pixi.js";
import { api, libraryImage } from "../map/api";
import type { LibraryEntry, LibraryId, MapObject, ObjectId } from "../map/types";
import { TILE_SIZE } from "./dualgrid";

/** Hidden (GM-only) props are drawn see-through in the editor. */
const HIDDEN_ALPHA = 0.5;

/** Prop images by library id: the image once loaded, a 1-tile square in the prop's color until then. */
export class PropTextures {
  private textures = new Map<string, Texture>();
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
      this.textures.set(id, Texture.from(bitmap, true));
      this.onChange();
    } catch (err) {
      console.warn(`prop ${id} unavailable, using its color:`, err);
    }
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
