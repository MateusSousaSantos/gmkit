import { useEffect, useState } from "react";
import { libraryImage } from "../map/api";
import type { GrassType } from "../map/types";

interface Props {
  grass: GrassType;
  selected: boolean;
  onSelect(): void;
}

/** Panel button for a grass type: shows its first drawing, or its color. */
export function GrassSwatch({ grass: g, selected, onSelect }: Props) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!g.atlas) return setUrl(undefined);
    let objectUrl: string | undefined;
    libraryImage(g.atlas)
      .then((blob) => setUrl((objectUrl = URL.createObjectURL(blob))))
      .catch(() => setUrl(undefined)); // missing sheet: the color stays
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [g.atlas]);

  return (
    <button
      className={`swatch grass-swatch ${selected ? "on" : ""}`}
      style={url ? { backgroundImage: `url(${url})` } : { backgroundColor: `#${g.color.toString(16).padStart(6, "0")}` }}
      title={`${g.name}\nDrag to paint, right-drag to erase (T)`}
      onClick={onSelect}
    />
  );
}
