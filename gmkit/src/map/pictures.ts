// Pictures of tokens, read once per open map (design/tokens.md).
import { api } from "./api";
import type { MapMirror } from "./mirror";
import type { Picture } from "./types";

/** By open map: two maps can each have a `bruno.png`. */
const loaded = new WeakMap<MapMirror, Map<string, Promise<ImageBitmap | null>>>();

/** A picture of the open map; null if it is missing or broken. */
export function pictureOf(mirror: MapMirror, file: string): Promise<ImageBitmap | null> {
  let files = loaded.get(mirror);
  if (!files) loaded.set(mirror, (files = new Map()));
  let image = files.get(file);
  if (!image) {
    image = api
      .readCharacterPicture(file)
      .then(createImageBitmap)
      .catch((err) => {
        console.warn(`token picture ${file} unavailable:`, err);
        return null;
      });
    files.set(file, image);
  }
  return image;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** The square of a `w` × `h` image that fills the token, px; never past the image's edges. */
export function cropOf({ center, zoom }: Pick<Picture, "center" | "zoom">, w: number, h: number) {
  const side = Math.min(w, h) / zoom;
  return { x: clamp(center[0] * w - side / 2, 0, w - side), y: clamp(center[1] * h - side / 2, 0, h - side), side };
}
