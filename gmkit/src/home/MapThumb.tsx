import { Map as MapIcon } from "lucide-react";
import type { MapEntry } from "../map/api";
import { useThumbnail } from "./thumbnail";

/** A map's saved picture, or an icon while it has none. */
export function MapThumb({ map, icon = 32 }: { map: MapEntry; icon?: number }) {
  const url = useThumbnail(map);
  return url ? <img src={url} alt="" draggable={false} /> : <MapIcon size={icon} />;
}
