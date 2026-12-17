import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Map as MapIcon, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { MapEntry } from "../map/api";
import { chooseMapsFolder } from "./folder";
import { HomeMenu } from "./HomeMenu";

/** Narrowest card (one grid column) and the gap between cards, px. */
const COLUMN = 160;
const GAP = 20;
/** Columns a card spans by its map's longest painted side, in tiles: small maps 1, medium 2, big 3. */
const SPAN_TILES = [32, 80];
/** Card border, px; used to balance the columns (the name sits on the picture). */
const BORDER = 2;
/** Card picture height / width, clamped so very long maps stay reasonable cards. */
const ASPECT_MIN = 0.5;
const ASPECT_MAX = 2;
const ASPECT_EMPTY = 0.75;

const spanOf = (m: MapEntry) => (m.size ? 1 + SPAN_TILES.filter((t) => Math.max(...m.size!) > t).length : 1);

const aspectOf = (m: MapEntry) => (m.thumb ? Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, m.thumb[1] / m.thumb[0])) : ASPECT_EMPTY);

interface Props {
  mapsDir: string;
  onChangeFolder(dir: string): void;
  /** A map was loaded into the editor (opened or newly created). */
  onOpen(): void;
}

/** The map gallery (design/home.md). */
export function Home({ mapsDir, onChangeFolder, onOpen }: Props) {
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const [error, setError] = useState("");
  const [width, setWidth] = useState(0);
  const gallery = useRef<HTMLDivElement>(null);

  const refresh = useCallback(
    () =>
      api
        .listMaps()
        .then(setMaps)
        .catch((e) => setError(String(e))),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh, mapsDir]);

  useLayoutEffect(() => {
    const el = gallery.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  const run = (p: Promise<unknown>) => p.then(() => setError("")).catch((e) => setError(String(e)));

  // Masonry with spans: each card takes the spot (run of columns) that sits highest, leftmost on ties,
  // so newest maps stay near the top left.
  const count = Math.max(1, Math.floor((width + GAP) / (COLUMN + GAP)));
  const column = (width - GAP * (count - 1)) / count;
  const heights = new Array<number>(count).fill(0);
  const cards: React.ReactNode[] = [];
  const place = (node: React.ReactNode, aspect: number, wanted: number) => {
    const span = Math.min(wanted, count);
    let best = 0;
    let top = Infinity;
    for (let c = 0; c + span <= count; c++) {
      const t = Math.max(...heights.slice(c, c + span));
      if (t < top) [best, top] = [c, t];
    }
    const w = span * column + (span - 1) * GAP;
    const h = w * aspect + BORDER;
    heights.fill(top + h + GAP, best, best + span);
    cards.push(
      <div className="gallery-slot" key={(node as React.ReactElement).key} style={{ left: best * (column + GAP), top, width: w }}>
        {node}
      </div>,
    );
  };
  for (const m of maps ?? []) {
    place(
      <MapCard
        key={m.dir}
        map={m}
        onOpen={() => run(api.load(m.dir).then(onOpen))}
        onRename={(name) => run(api.renameMap(m.dir, name).then(refresh))}
        onDelete={() =>
          run(
            ask(`Move "${m.name}" to the trash?`, { title: "Delete map", kind: "warning", okLabel: "Delete" }).then(
              async (yes) => {
                if (yes) await api.deleteMap(m.dir).then(refresh);
              },
            ),
          )
        }
      />,
      aspectOf(m),
      spanOf(m),
    );
  }

  return (
    <div className="home">
      <HomeMenu
        mapsDir={mapsDir}
        onNewMap={(name) => run(api.newMap(name).then(onOpen))}
        onChangeFolder={() => run(chooseMapsFolder().then((dir) => dir && onChangeFolder(dir)))}
      />
      <main className="home-main">
        <header className="home-header">
          <h1>Maps</h1>
        </header>
        {error && <p className="home-error">{error}</p>}
        {maps?.length === 0 && <p className="home-empty">No maps yet. Make one with New map.</p>}
        <div className="gallery">
          <div className="gallery-board" ref={gallery} style={{ height: Math.max(0, ...heights) - GAP }}>
            {width > 0 && cards}
          </div>
        </div>
      </main>
    </div>
  );
}

interface CardProps {
  map: MapEntry;
  onOpen(): void;
  onRename(name: string): void;
  onDelete(): void;
}

function MapCard({ map, onOpen, onRename, onDelete }: CardProps) {
  const url = useThumbnail(map);
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(map.name);

  // The menu closes on any click elsewhere.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const commit = () => {
    setRenaming(false);
    if (name.trim() && name.trim() !== map.name) onRename(name.trim());
    else setName(map.name);
  };

  return (
    <div className="map-card" onClick={() => !renaming && onOpen()}>
      <div className="map-title-row">
        {renaming ? (
          <input
            autoFocus
            value={name}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setName(map.name);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <span className="map-title" title={map.name}>
            {map.name}
          </span>
        )}
      </div>
      {/* The frame holds the picture plus what floats on it; the menu may hang past its bottom. */}
      <div className="map-frame">
        <div className="map-picture" style={{ aspectRatio: 1 / aspectOf(map) }}>
          {url ? <img src={url} alt="" draggable={false} /> : <MapIcon size={32} />}
          <span className="map-saved">{savedAgo(map.saved)}</span>
        </div>
        <button
          className={`icon map-menu-button ${menu ? "open" : ""}`}
          title="More"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setMenu(!menu);
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        {menu && (
          <div className="map-menu" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => {
                setMenu(false);
                setRenaming(true);
              }}
            >
              <Pencil size={14} />
              <span>Rename</span>
            </button>
            <button
              className="danger"
              onClick={() => {
                setMenu(false);
                onDelete();
              }}
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Object URL of a map's thumbnail, reloaded when the map is saved again. */
function useThumbnail(map: MapEntry) {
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
function savedAgo(ms: number) {
  const seconds = (Date.now() - ms) / 1000;
  for (const [unit, size] of UNITS) if (seconds >= size) return `saved ${relative.format(-Math.floor(seconds / size), unit)}`;
  return "saved just now";
}
