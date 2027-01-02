// Pictures of characters, read once per open map or session (design/tokens.md).
import type { Cast } from "./cast";
import type { Picture } from "./types";

/** By what holds them: two maps can each have a `bruno.png`. */
const loaded = new WeakMap<Cast, Map<string, Promise<ImageBitmap | null>>>();

/** A character's picture; null if it is missing or broken. */
export function pictureOf(cast: Cast, file: string): Promise<ImageBitmap | null> {
  let files = loaded.get(cast);
  if (!files) loaded.set(cast, (files = new Map()));
  let image = files.get(file);
  if (!image) {
    image = cast
      .readPicture(file)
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
