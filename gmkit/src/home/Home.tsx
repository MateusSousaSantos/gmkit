import { useCallback, useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Users } from "lucide-react";
import { api } from "../map/api";
import type { MapEntry, SessionEntry } from "../map/api";
import { chooseMapsFolder } from "./folder";
import { Gallery, GalleryCard } from "./Gallery";
import type { GalleryItem } from "./Gallery";
import { HomeMenu } from "./HomeMenu";
import { MapThumb } from "./MapThumb";
import { savedAgo } from "./thumbnail";

/** Columns a card spans by its map's longest painted side, in tiles: small maps 1, medium 2, big 3. */
const SPAN_TILES = [32, 80];
/** Card picture height / width, clamped so very long maps stay reasonable cards. */
const ASPECT_MIN = 0.5;
const ASPECT_MAX = 2;
const ASPECT_EMPTY = 0.75;
/** A session's card: up to this many of its maps, side by side. */
const SESSION_PICTURES = 3;
const SESSION_ASPECT = 0.45;

const spanOf = (m: MapEntry) => (m.size ? 1 + SPAN_TILES.filter((t) => Math.max(...m.size!) > t).length : 1);

const aspectOf = (m: MapEntry) => (m.thumb ? Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, m.thumb[1] / m.thumb[0])) : ASPECT_EMPTY);

/** Which gallery Home shows. */
export type HomeView = "maps" | "sessions";

interface Props {
  mapsDir: string;
  view: HomeView;
  onView(view: HomeView): void;
  onChangeFolder(dir: string): void;
  /** A map was loaded into the editor (opened or newly created). */
  onOpenMap(): void;
  onOpenSession(dir: string): void;
}

/** The first screen: the galleries of maps and of sessions (design/home.md). */
export function Home({ mapsDir, view, onView, onChangeFolder, onOpenMap, onOpenSession }: Props) {
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const [sessions, setSessions] = useState<SessionEntry[] | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      if (view === "maps") setMaps(await api.listMaps());
      else setSessions(await api.listSessions());
    } catch (e) {
      setError(String(e));
    }
  }, [view]);
  useEffect(() => {
    void refresh();
  }, [refresh, mapsDir]);

  const run = (p: Promise<unknown>) => p.then(() => setError("")).catch((e) => setError(String(e)));

  /** Asks, then moves a map or session to the trash. */
  const remove = (question: string, title: string, act: () => Promise<void>) =>
    run(
      ask(question, { title, kind: "warning", okLabel: "Delete" }).then(async (yes) => {
        if (yes) await act().then(refresh);
      }),
    );

  const mapItem = (m: MapEntry): GalleryItem => ({
    key: m.dir,
    aspect: aspectOf(m),
    span: spanOf(m),
    card: (
      <GalleryCard
        name={m.name}
        aspect={aspectOf(m)}
        note={savedAgo(m.saved)}
        onOpen={() => run(api.load(m.dir).then(onOpenMap))}
        onRename={(name) => run(api.renameMap(m.dir, name).then(refresh))}
        onDelete={() => remove(`Move "${m.name}" to the trash?`, "Delete map", () => api.deleteMap(m.dir))}
      >
        <MapThumb map={m} />
      </GalleryCard>
    ),
  });

  const sessionItem = (s: SessionEntry): GalleryItem => ({
    key: s.dir,
    aspect: SESSION_ASPECT,
    span: 3,
    card: (
      <GalleryCard
        name={s.name}
        aspect={SESSION_ASPECT}
        note={`${s.maps.length === 1 ? "1 map" : `${s.maps.length} maps`}, ${savedAgo(s.saved)}`}
        onOpen={() => onOpenSession(s.dir)}
        onRename={(name) => run(api.renameSession(s.dir, name).then(refresh))}
        onDelete={() =>
          remove(`Move "${s.name}" and its copies of maps to the trash? The maps in the gallery stay.`, "Delete session", () =>
            api.deleteSession(s.dir),
          )
        }
      >
        {s.maps.length > 0 ? (
          <div className="session-pictures">
            {s.maps.slice(0, SESSION_PICTURES).map((m) => (
              <div key={m.id}>
                <MapThumb map={m} />
              </div>
            ))}
          </div>
        ) : (
          <Users size={32} />
        )}
      </GalleryCard>
    ),
  });

  const items = view === "maps" ? maps?.map(mapItem) : sessions?.map(sessionItem);

  return (
    <div className="home">
      <HomeMenu
        mapsDir={mapsDir}
        view={view}
        onView={(v) => {
          setError("");
          onView(v);
        }}
        onNewMap={(name) => run(api.newMap(name).then(onOpenMap))}
        onNewSession={(name) => run(api.newSession(name).then(onOpenSession))}
        onChangeFolder={() => run(chooseMapsFolder().then((dir) => dir && onChangeFolder(dir)))}
      />
      <main className="home-main">
        <header className="home-header">
          <h1>{view === "maps" ? "Maps" : "Sessions"}</h1>
        </header>
        {error && <p className="home-error">{error}</p>}
        {items?.length === 0 && (
          <p className="home-empty">
            {view === "maps" ? "No maps yet. Make one with New map." : "No sessions yet. Make one with New session, then add your maps to it."}
          </p>
        )}
        <Gallery key={view} items={items ?? []} />
      </main>
    </div>
  );
}
