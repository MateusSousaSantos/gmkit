// Tokens of PCs and NPCs (design/tokens.md): a round picture, with a colored ring if wanted, or a placeholder letter, over
// the whole map and its light, weather and effects, so it is always easy to see. Drawn with canvas 2D: the map renderer has no antialiasing.
import { CanvasSource, Container, Sprite, Texture } from "pixi.js";
import { characterName } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import { cropOf, pictureOf } from "../map/pictures";
import type { Character, CharacterId, MapObject } from "../map/types";
import { TILE_SIZE } from "./dualgrid";

/** Texture px across a token, small and large ones. */
const TEXTURE_PX = [256, 512];
/** Share of its cells a token covers. */
const FILL = 0.94;
const HIDDEN_ALPHA = 0.5;
const GHOST_ALPHA = 0.7;
/** Names are left out on tokens smaller than this on screen, px. */
const LABEL_MIN_PX = 24;

/** What a character carries, as an object at its token. Its id can't be an object's (or the ghost's, -1). */
export const tokenObject = (c: Character): MapObject => ({
  id: -1 - c.id,
  name: c.name,
  pos: c.at ?? [0, 0],
  rotation: 0,
  scale: 1,
  hidden: c.hidden,
  sprite: null,
  light: c.light,
  particles: c.particles,
  point: null,
  blocks_light: false,
});

const css = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** Draws a token `px` wide: the picture once it is there, else the name's first letter. Without a border the picture is all there is, so a cutout stands on the floor. */
export function drawToken(c: CanvasRenderingContext2D, px: number, character: Pick<Character, "name" | "color" | "picture">, image: ImageBitmap | null) {
  const line = Math.max(1.5, px * 0.055);
  const bare = !!image && character.picture?.border === false;
  const [mid, r] = [px / 2, bare ? px / 2 : px / 2 - line / 2];
  c.clearRect(0, 0, px, px);
  c.beginPath();
  c.arc(mid, mid, r, 0, Math.PI * 2);
  c.fillStyle = "#22262e";
  if (!bare) c.fill();
  if (image && character.picture) {
    const { x, y, side } = cropOf(character.picture, image.width, image.height);
    c.save();
    c.clip();
    c.imageSmoothingQuality = "high";
    c.drawImage(image, x, y, side, side, 0, 0, px, px);
    c.restore();
  } else {
    c.fillStyle = css(character.color);
    c.font = `700 ${px * 0.42}px Inter, system-ui, sans-serif`;
    c.textAlign = "center";
    const letter = (Array.from(character.name)[0] ?? "?").toUpperCase();
    // Centered on the letter's own height, not on the font's line.
    const m = c.measureText(letter);
    c.fillText(letter, mid, mid + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  }
  if (bare) return;
  c.strokeStyle = css(character.color);
  c.lineWidth = line;
  c.stroke();
}

interface Item {
  sprite: Sprite;
  label: Sprite;
  /** What they were drawn as. */
  look: string;
  text: string;
  /** Label size, screen px. */
  size: [number, number];
}

export class TokenLayer {
  /** The tokens, unlit. */
  readonly container = new Container();
  /** Their lit effects, which belong under the light pass. */
  readonly fx = new Container();
  /** Names, in screen px. */
  readonly labels = new Container();
  private items = new Map<CharacterId, Item>();
  private shown: Character[] = [];
  private images = new Map<string, ImageBitmap | null>();
  private destroyed = false;
  private readonly dpr = devicePixelRatio;

  constructor(
    private mirror: MapMirror,
    /** A picture came. */
    private onLoaded: () => void,
  ) {}

  destroy() {
    this.destroyed = true;
    this.container.destroy({ children: true, texture: true, textureSource: true });
    this.labels.destroy({ children: true, texture: true, textureSource: true });
    this.fx.destroy();
    this.items.clear();
  }

  /** Shows these characters, last on top. `ghost`: the one being dragged in. */
  sync(characters: Character[], ghost: CharacterId | null) {
    this.shown = characters;
    const ids = new Set(characters.map((c) => c.id));
    for (const [id, t] of this.items) {
      if (ids.has(id)) continue;
      for (const s of [t.sprite, t.label]) drop(s);
      this.items.delete(id);
    }
    characters.forEach((c, i) => {
      const t = this.item(c);
      t.sprite.position.set(c.at![0] * TILE_SIZE, c.at![1] * TILE_SIZE);
      t.sprite.setSize(c.size * TILE_SIZE * FILL);
      t.sprite.alpha = t.label.alpha = c.hidden ? HIDDEN_ALPHA : c.id === ghost ? GHOST_ALPHA : 1;
      this.container.addChildAt(t.sprite, i);
      this.labels.addChildAt(t.label, i);
    });
  }

  /** Puts the names under their tokens, for the camera in `world`. */
  placeLabels(world: Container) {
    const s = world.scale.x * TILE_SIZE;
    const snap = (v: number) => Math.round(v * this.dpr) / this.dpr;
    for (const c of this.shown) {
      const { label, size } = this.items.get(c.id)!;
      label.visible = c.name !== "" && c.size * s >= LABEL_MIN_PX;
      label.position.set(snap(c.at![0] * s + world.x - size[0] / 2), snap((c.at![1] + c.size / 2) * s + world.y + 4));
    }
  }

  /** The topmost token at a world point, tiles. */
  at(x: number, y: number): Character | null {
    return [...this.shown].reverse().find((c) => Math.hypot(c.at![0] - x, c.at![1] - y) <= c.size / 2) ?? null;
  }

  /** The loaded picture; null while it is on its way, or if it can't be read. */
  private image(file: string): ImageBitmap | null {
    if (!this.images.has(file)) {
      this.images.set(file, null);
      void pictureOf(this.mirror, file).then((image) => {
        if (this.destroyed || !image) return;
        this.images.set(file, image);
        this.onLoaded();
      });
    }
    return this.images.get(file)!;
  }

  private item(c: Character): Item {
    let t = this.items.get(c.id);
    if (!t) {
      t = { sprite: new Sprite({ anchor: 0.5 }), label: this.labels.addChild(new Sprite()), look: "", text: "", size: [0, 0] };
      this.items.set(c.id, t);
    }
    const image = c.picture && this.image(c.picture.file);
    const px = TEXTURE_PX[c.size > 1 ? 1 : 0];
    const look = JSON.stringify([px, c.color, image ? c.picture : Array.from(c.name)[0]]);
    if (look !== t.look) {
      t.look = look;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = px;
      drawToken(canvas.getContext("2d")!, px, c, image);
      swapTexture(t.sprite, new Texture({ source: new CanvasSource({ resource: canvas, scaleMode: "linear", autoGenerateMipmaps: true }) }));
    }
    if (c.name !== t.text) {
      t.text = c.name;
      const [texture, size] = drawLabel(characterName(c), this.dpr);
      swapTexture(t.label, texture);
      t.size = size;
    }
    return t;
  }
}

function swapTexture(s: Sprite, texture: Texture) {
  const old = s.texture;
  s.texture = texture;
  if (old !== Texture.EMPTY) old.destroy(true);
}

const drop = (s: Sprite) => (s.texture === Texture.EMPTY ? s.destroy() : s.destroy({ texture: true, textureSource: true }));

/** A name on a dark plate, and its size in screen px. */
function drawLabel(text: string, dpr: number): [Texture, [number, number]] {
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d")!;
  const font = "600 12px Inter, system-ui, sans-serif";
  c.font = font;
  const [w, h] = [Math.ceil(c.measureText(text).width) + 12, 18];
  canvas.width = Math.ceil(w * dpr);
  canvas.height = Math.ceil(h * dpr);
  c.scale(dpr, dpr);
  c.font = font; // resizing the canvas reset it
  c.beginPath();
  c.roundRect(0, 0, w, h, 3);
  c.fillStyle = "#14161ad9";
  c.fill();
  c.fillStyle = "#fff";
  c.fillText(text, 6, 13);
  return [new Texture({ source: new CanvasSource({ resource: canvas, resolution: dpr, scaleMode: "linear" }) }), [w, h]];
}
