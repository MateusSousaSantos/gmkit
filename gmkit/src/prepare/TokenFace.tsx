import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawToken } from "../canvas/tokens";
import type { MapMirror } from "../map/mirror";
import { pictureOf } from "../map/pictures";
import type { Character } from "../map/types";

/** A token's loaded picture; null = it has none, or it is on its way. */
export function usePicture(mirror: MapMirror, file: string | null): ImageBitmap | null {
  const [image, setImage] = useState<{ file: string; bitmap: ImageBitmap | null } | null>(null);
  useEffect(() => {
    if (file === null) return;
    let alive = true;
    void pictureOf(mirror, file).then((bitmap) => alive && setImage({ file, bitmap }));
    return () => {
      alive = false;
    };
  }, [mirror, file]);
  return image && image.file === file ? image.bitmap : null;
}

/** A character's token as it looks on the map, `size` px wide. */
export function TokenFace({ mirror, character, size }: { mirror: MapMirror; character: Character; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const image = usePicture(mirror, character.picture?.file ?? null);
  const px = Math.round(size * devicePixelRatio);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    canvas.width = canvas.height = px;
    drawToken(canvas.getContext("2d")!, px, character, image);
  }, [px, character.name, character.color, character.picture, image]);
  return <canvas ref={ref} className="token-face" style={{ width: size, height: size }} aria-hidden />;
}
