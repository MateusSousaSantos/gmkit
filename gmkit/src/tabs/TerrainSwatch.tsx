import { useEffect, useState } from "react";
import { libraryImage } from "../map/api";
import type { Terrain } from "../map/types";

interface Props {
  terrain: Terrain;
  selected: boolean;
  onSelect(): void;
  onImport(): void;
}

/** Toolbar button for a terrain: shows its atlas's full tile (mask 15) or its color. Right-click sets the atlas. */
export function TerrainSwatch({ terrain: t, selected, onSelect, onImport }: Props) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!t.atlas) return setUrl(undefined);
    let objectUrl: string | undefined;
    libraryImage(t.atlas)
      .then((blob) => setUrl((objectUrl = URL.createObjectURL(blob))))
      .catch(() => setUrl(undefined)); // missing atlas: the color stays
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [t.atlas]);

  const blocks = [t.blocks_light && "light", t.blocks_move && "movement"].filter(Boolean).join(" and ");
  return (
    <button
      className={`swatch ${selected ? "on" : ""} ${blocks ? "wall" : ""}`}
      style={{
        backgroundColor: `#${t.color.toString(16).padStart(6, "0")}`,
        backgroundImage: url && `url(${url})`,
      }}
      title={`${t.name}${blocks ? ` (blocks ${blocks})` : ""}\nRight-click to set a 128×128 atlas`}
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        onImport();
      }}
    />
  );
}
