import { useEffect, useState } from "react";
import { libraryImage } from "../map/api";
import type { WallType } from "../map/types";

interface Props {
  wall: WallType;
  selected: boolean;
  onSelect(): void;
}

/** Panel button for a wall type: shows its atlas's cross piece (mask 15), or a cross in its color. */
export function WallSwatch({ wall: w, selected, onSelect }: Props) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!w.atlas) return setUrl(undefined);
    let objectUrl: string | undefined;
    libraryImage(w.atlas)
      .then((blob) => setUrl((objectUrl = URL.createObjectURL(blob))))
      .catch(() => setUrl(undefined)); // missing atlas: the color cross stays
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [w.atlas]);

  const color = `#${w.color.toString(16).padStart(6, "0")}`;
  return (
    <button
      className={`swatch wall-swatch ${selected ? "on" : ""}`}
      style={url ? { backgroundImage: `url(${url})` } : ({ "--wall-color": color } as React.CSSProperties)}
      title={`${w.name}\nDrag along grid lines to draw walls, click a corner for a single (W)`}
      onClick={onSelect}
    />
  );
}
