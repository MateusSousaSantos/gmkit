import { useEffect, useState } from "react";
import { libraryImage } from "../map/api";
import type { PlantType } from "../map/types";

interface Props {
  type: PlantType;
  /** In the brush's mix. */
  picked: boolean;
  /** Plants are what Paint paints. */
  painting: boolean;
  /** `add`: Ctrl was held, so it joins or leaves the mix. */
  onPick(add: boolean): void;
}

/** Panel button for a grass or tree type: shows its first drawing, or its color. */
export function PlantSwatch({ type: t, picked, painting, onPick }: Props) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!t.atlas) return setUrl(undefined);
    let objectUrl: string | undefined;
    libraryImage(t.atlas)
      .then((blob) => setUrl((objectUrl = URL.createObjectURL(blob))))
      .catch(() => setUrl(undefined)); // missing sheet: the color stays
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [t.atlas]);

  return (
    <button
      className={`swatch plant-swatch ${picked ? (painting ? "on" : "picked") : ""}`}
      style={url ? { backgroundImage: `url(${url})` } : { backgroundColor: `#${t.color.toString(16).padStart(6, "0")}` }}
      title={`${t.name}\nClick to paint only this, Ctrl + click to mix it in or out (T)`}
      aria-pressed={picked}
      onClick={(e) => onPick(e.ctrlKey || e.metaKey)}
    />
  );
}
