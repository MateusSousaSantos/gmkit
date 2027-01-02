import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawToken } from "../canvas/tokens";
import type { Cast } from "../map/cast";
import { pictureOf } from "../map/pictures";
import type { Character } from "../map/types";

/** A token's loaded picture; null = it has none, or it is on its way. */
export function usePicture(cast: Cast, file: string | null): ImageBitmap | null {
  const [image, setImage] = useState<{ file: string; bitmap: ImageBitmap | null } | null>(null);
  useEffect(() => {
    if (file === null) return;
    let alive = true;
    void pictureOf(cast, file).then((bitmap) => alive && setImage({ file, bitmap }));
    return () => {
      alive = false;
    };
  }, [cast, file]);
  return image && image.file === file ? image.bitmap : null;
}

/** A character's token as it looks on the map, `size` px wide. */
export function TokenFace({ cast, character, size }: { cast: Cast; character: Character; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const image = usePicture(cast, character.picture?.file ?? null);
  const px = Math.round(size * devicePixelRatio);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    canvas.width = canvas.height = px;
    drawToken(canvas.getContext("2d")!, px, character, image);
  }, [px, character.name, character.color, character.picture, image]);
  return <canvas ref={ref} className="token-face" style={{ width: size, height: size }} aria-hidden />;
}

/** A character's whole picture, for an `img`; null while there is none. */
export function usePictureUrl(cast: Cast, file: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) return setUrl(null);
    let made: string | null = null;
    let alive = true;
    cast
      .readPicture(file)
      .then((blob) => alive && setUrl((made = URL.createObjectURL(blob))))
      .catch(() => alive && setUrl(null)); // the token's face says so too
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [cast, file]);
  return url;
}
