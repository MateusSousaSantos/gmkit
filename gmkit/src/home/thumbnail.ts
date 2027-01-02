import { useEffect, useState } from "react";
import { api } from "../map/api";
import type { MapEntry } from "../map/api";

/** Object URL of a map's thumbnail, reloaded when the map is saved again. */
export function useThumbnail(map: MapEntry) {
  const [url, setUrl] = useState<string | null>(null);
  const has = map.thumb !== null;
  useEffect(() => {
    if (!has) return setUrl(null);
    let made: string | null = null;
    let live = true;
    api
      .readThumbnail(map.dir)
      .then((blob) => {
        if (!live) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => setUrl(null));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [map.dir, map.saved, has]);
  return url;
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** "saved 2 days ago"; under a minute is "saved just now". */
export function savedAgo(ms: number) {
  const seconds = (Date.now() - ms) / 1000;
  for (const [unit, size] of UNITS) if (seconds >= size) return `saved ${relative.format(-Math.floor(seconds / size), unit)}`;
  return "saved just now";
}
