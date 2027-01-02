import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Frame, LayoutGrid, Map as MapIcon, Paperclip, RotateCcw, StickyNote, User } from "lucide-react";
import { api } from "../map/api";
import type { SessionMap } from "../map/api";
import { objectName } from "../map/mirror";
import type { CharacterId, MapObject, SessionCardOf, SkillType } from "../map/types";
import { useMapKeys } from "../modes/useMapKeys";
import { dragToBoard } from "../prepare/board/drag";
import { useLibrary } from "../tabs/ObjectInspector";
import { AddMapDialog } from "./AddMapDialog";
import { CharactersTab } from "./CharactersTab";
import { bringInBoard, endScene, onBoard } from "./edits";
import { MapsTab } from "./MapsTab";
import { SessionBoard } from "./SessionBoard";
import type { SessionBoardHandle } from "./SessionBoard";
import { SessionHandouts } from "./SessionHandouts";
import { SheetWindow } from "./sheet/SheetWindow";
import { SessionStore } from "./store";
import "../App.css";
import "../prepare/prepare.css";
import "./session.css";

/** The map mode a session opens a map in (modes/modes.ts). */
export type MapModeId = "edit" | "prepare" | "play";

interface Props {
  /** The session's folder. */
  dir: string;
  /** The map selected at first; null = the first one. */
  initial: number | null;
  onHome(): void;
  /** One of the session's maps was loaded into the editor. */
  onOpenMap(id: number, mode: MapModeId): void;
}

/** Reads the session, then shows it. */
export function SessionScreen(props: Props) {
  const { dir, onHome } = props;
  const [store, setStore] = useState<SessionStore | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api
      .openSession(dir)
      .then((data) => alive && setStore(new SessionStore(data)))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [dir]);
  if (store) return <OpenSession {...props} store={store} />;
  return (
    <div className="app">
      <header className="topbar">
        <HomeButton onHome={onHome} />
        <span className="status">{error}</span>
      </header>
    </div>
  );
}

const HomeButton = ({ onHome }: { onHome(): void }) => (
  <button className="icon" onClick={onHome} title="Go back to your sessions">
    <LayoutGrid size={16} />
    <span>Home</span>
  </button>
);

const TABS = [
  ["maps", MapIcon, "Maps", "The session's own copies of maps"],
  ["characters", User, "Characters", "Players and NPCs"],
  ["handouts", Paperclip, "Handouts", "Files to give the players"],
] as const;
type Tab = (typeof TABS)[number][0];

/** What a session's screen looked like, by its folder, for coming back from a map while the app runs. */
const looks = new Map<string, Map<string, unknown>>();
const looksOf = (dir: string) => {
  let look = looks.get(dir);
  if (!look) looks.set(dir, (look = new Map()));
  return look;
};

interface OpenSheet {
  id: CharacterId;
  place: [number, number];
}

/** A session's own screen (design/session.md): the board in the middle, and what the session holds in the sidebar. */
function OpenSession({ store, dir, initial, onHome, onOpenMap }: Props & { store: SessionStore }) {
  const look = looksOf(dir);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe({ changed: refresh }), [store]);
  const [tab, setTab] = useState<Tab>((look.get("tab") as Tab | undefined) ?? "maps");
  useEffect(() => void look.set("tab", tab), [look, tab]);
  const [mapId, setMapId] = useState(initial);
  const [characterId, setCharacterId] = useState<CharacterId | null>(null);
  /** The last one is in front. */
  const [sheets, setSheets] = useState<OpenSheet[]>([]);
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState("");
  const board = useRef<SessionBoardHandle>(null);
  const library = useLibrary();
  const [skills, setSkills] = useState<SkillType[]>([]);

  const run = useCallback((p: Promise<unknown>) => void p.then(() => setStatus("")).catch((e) => setStatus(String(e))), []);
  useEffect(() => run(api.skills().then(setSkills)), [run]);
  // Everything is saved as it changes: Ctrl+S has nothing to do.
  useMapKeys(() => {}, run, store);

  const { maps, characters, name } = store.data;
  const map = maps.find((m) => m.id === mapId) ?? maps[0];
  const nameOf = (o: MapObject) => objectName(o, o.sprite ? library[o.sprite]?.name : undefined, o.particles ? library[o.particles.effect]?.name : undefined);

  const openMap = (m: SessionMap, mode: MapModeId) => {
    // A field still being typed in commits when it loses focus.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    run(
      store
        .settled()
        .then(() => api.load(m.dir))
        .then(() => onOpenMap(m.id, mode)),
    );
  };
  const openSheet = (id: CharacterId) =>
    setSheets((open) => {
      const there = open.find((s) => s.id === id);
      const step = 28 * (open.length % 6);
      return [...open.filter((s) => s.id !== id), there ?? { id, place: [Math.max(10, (innerWidth - 440 - 1060) / 2) + step, 56 + step] }];
    });
  const press = (e: PointerEvent, of: SessionCardOf, label: string) => dragToBoard(e, of, label, (o, x, y) => board.current?.place(o, x, y));
  const select = (of: SessionCardOf | null) => {
    if (!of) return setCharacterId(null);
    if ("Character" in of) {
      setCharacterId(of.Character);
      setTab("characters");
    } else if ("Map" in of) {
      setMapId(of.Map);
      setTab("maps");
    } else if ("Handout" in of) setTab("handouts");
  };
  const scene = endScene(characters);

  return (
    <div className="app session">
      <header className="topbar">
        <HomeButton onHome={onHome} />
        <span className="map-name">{name}</span>
        <span className="status">{status}</span>
        <button
          className="icon end-scene"
          disabled={!scene.length}
          title={scene.length ? "Empties the boxes of every ability on every ficha (Ímpeto, Análise, once per scene)" : "No ability has boxes filled"}
          onClick={() => run(store.apply(scene.map((e) => ({ type: "EditCharacter", ...e }))))}
        >
          <RotateCcw size={16} />
          <span>End scene</span>
        </button>
      </header>
      <SessionBoard
        ref={board}
        store={store}
        skills={skills}
        nameOf={nameOf}
        states={look}
        onSelect={select}
        onOpenCharacter={(c) => {
          select({ Character: c.id });
          if (c.kind === "Pc") openSheet(c.id);
        }}
        onOpenMap={(id) => openMap(store.map(id)!, "prepare")}
        run={run}
      />
      <aside className="sidebar panels">
        <nav className="tabs" role="tablist">
          {TABS.map(([t, Icon, label, title]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} title={title}>
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-scroll">
          <div className="tab">
            {tab === "maps" ? (
              <MapsTab
                maps={maps}
                selected={map?.id ?? null}
                onSelect={(id) => {
                  setMapId(id);
                  board.current?.show({ Map: id });
                }}
                onAdd={() => setAdding(true)}
                onOpen={openMap}
                onPress={(e, m) => press(e, { Map: m.id }, m.name)}
                onBoard={(m) => onBoard(store.data, { Map: m.id })}
                hasBoard={(m) => !!store.plan(m.id)?.board.cards.length}
                onBringBoard={(m) => {
                  const commands = bringInBoard(store, m.id, board.current?.boxes() ?? []);
                  if (!commands.length) return setStatus(`Everything on the board of ${m.name} is here already`);
                  run(store.apply(commands));
                  requestAnimationFrame(() => board.current?.showAll());
                }}
                onRename={(m, next) => run(
                    store
                      .settled()
                      .then(() => api.renameMap(m.dir, next))
                      .then(() => store.reload()),
                  )}
                onRemove={(m) =>
                  run(
                    ask(`Move this session's copy of "${m.name}" to the trash? The map in the gallery stays.`, {
                      title: "Remove map",
                      kind: "warning",
                      okLabel: "Remove",
                    }).then(async (yes) => {
                      if (!yes) return;
                      await store.settled();
                      await api.removeSessionMap(dir, m.id);
                      await store.reload();
                    }),
                  )
                }
              />
            ) : tab === "characters" ? (
              <CharactersTab store={store} selected={characterId} onSelect={setCharacterId} onOpenSheet={openSheet} onPress={press} run={run} />
            ) : (
              <SessionHandouts store={store} onPress={press} run={run} />
            )}
          </div>
        </div>
        <section className="session-adds">
          <h2>On the board</h2>
          <div className="board-adds">
            <div className="light-card" title="Drag onto the board to write a note" onPointerDown={(e) => press(e, { Note: "" }, "Note")}>
              <StickyNote size={14} /> Note
            </div>
            <div className="light-card" title="Drag onto the board to group cards under a title" onPointerDown={(e) => press(e, { Frame: "" }, "Frame")}>
              <Frame size={14} /> Frame
            </div>
          </div>
        </section>
      </aside>
      {sheets.map(({ id, place }) => {
        const c = store.character(id);
        return (
          c?.sheet && (
            <SheetWindow
              key={id}
              cast={store}
              character={c}
              skills={skills}
              place={place}
              onPlace={(to) => setSheets((open) => open.map((s) => (s.id === id ? { id, place: to } : s)))}
              onFront={() => setSheets((open) => (open[open.length - 1]?.id === id ? open : [...open.filter((s) => s.id !== id), ...open.filter((s) => s.id === id)]))}
              onClose={() => setSheets((open) => open.filter((s) => s.id !== id))}
              run={run}
            />
          )
        );
      })}
      {adding && (
        <AddMapDialog
          onClose={() => setAdding(false)}
          onPick={(m) => {
            setAdding(false);
            run(
              store.settled().then(async () => {
                const id = await api.addSessionMap(dir, m.dir);
                await store.reload();
                setMapId(id);
              }),
            );
          }}
        />
      )}
    </div>
  );
}
