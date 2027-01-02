import type { ReactNode, Ref } from "react";
import { Map as MapIcon } from "lucide-react";
import { areaColors } from "../canvas/areas";
import { MapThumb } from "../home/MapThumb";
import type { SessionMap } from "../map/api";
import { characterName } from "../map/characters";
import type { AreaId, Card, Character, MapObject, SessionCardOf, SessionMapId, Sheet, SkillType } from "../map/types";
import { BoardCanvas, changeCard } from "../prepare/board/BoardCanvas";
import type { CanvasHandle, CardKind, CardState } from "../prepare/board/BoardCanvas";
import { AreaBody, CharacterBody, HandoutBody, NoteBody, PointBody, Ports } from "../prepare/board/cards";
import { AREA_SIZE, CHARACTER_W, HANDOUT_W, NOTE_W, POINT_W } from "../prepare/board/edits";
import { EditText } from "../prepare/EditText";
import { TokenFace } from "../prepare/TokenFace";
import { hex } from "../tabs/LightsTab";
import { FRAME_SIZE, MAP_W, PLAYER_W, drawCommands, handoutLinks, handoutOf, isThere, kindName, rowOf } from "./edits";
import { Boxes } from "./sheet/Boxes";
import { PoolBar } from "./sheet/PoolBar";
import type { SessionStore } from "./store";

export type SessionBoardHandle = CanvasHandle<SessionCardOf>;

interface Props {
  store: SessionStore;
  skills: SkillType[];
  nameOf(o: MapObject): string;
  states: Map<string, unknown>;
  /** A card was picked: the sidebar shows what it stands for. */
  onSelect(of: SessionCardOf | null): void;
  onOpenCharacter(c: Character): void;
  /** Opens a map in Prepare. */
  onOpenMap(map: SessionMapId): void;
  run(p: Promise<unknown>): void;
  ref: Ref<SessionBoardHandle>;
}

const ALL_SIDES = ["left", "right", "top", "bottom"] as const;
const FRAME_COLOR = "#6d7fa6";

/** The board the GM runs the game from (design/session.md, Board). */
export function SessionBoard({ store, skills, nameOf, states, onSelect, onOpenCharacter, onOpenMap, run, ref }: Props) {
  const { board } = store.data;
  const cards = board.cards.filter((c) => isThere(store, c));
  const colors = new Map<SessionMapId, Map<AreaId, number>>(
    store.data.plans.map(({ areas }, i) => [store.data.maps[i].id, areaColors({ areas, roomsOf: (id) => areas.filter((a) => a.parent === id) })]),
  );
  const areaColor = ({ map, id }: { map: SessionMapId; id: AreaId }) => hex(colors.get(map)?.get(id) ?? 0x8b8f98);
  const isPlayer = (of: SessionCardOf) => "Character" in of && store.character(of.Character)?.kind === "Pc";

  const kindOf = (of: SessionCardOf): CardKind => {
    const kind = kindName(of);
    switch (kind) {
      case "Character":
        return isPlayer(of) ? { name: "player", width: PLAYER_W, fixed: true } : { name: "character", width: CHARACTER_W };
      case "Map":
        return { name: "map", width: MAP_W };
      case "Handout":
        return { name: "handout", width: HANDOUT_W };
      case "Point":
        return { name: "point", width: POINT_W, fixed: true };
      case "Area":
        return { name: "area", width: AREA_SIZE[0], color: "Area" in of ? areaColor(of.Area) : "" };
      case "Note":
        return { name: "note", width: NOTE_W, written: true };
      case "Frame":
        return { name: "titled", width: FRAME_SIZE[0], color: FRAME_COLOR, written: true };
    }
  };

  const body = (c: Card<SessionCardOf>, { aim, ...writing }: CardState): ReactNode => {
    const { of } = c;
    /** The card may have moved while it was being written. */
    const write = (next: SessionCardOf) => {
      const now = store.data.board.cards.find((k) => k.id === c.id);
      if (now) run(store.apply([changeCard(now, { of: next })]));
    };
    if ("Character" in of) {
      const character = store.character(of.Character)!;
      const perfil = isPlayer(of) ? `perfil ${character.sheet?.profile ?? ""}` : undefined;
      return (
        <div className={perfil} onDoubleClick={(e) => !(e.target as Element).closest("[data-control]") && onOpenCharacter(character)}>
          {character.sheet && character.kind === "Pc" ? <PlayerBody store={store} character={character} sheet={character.sheet} run={run} /> : <CharacterBody cast={store} character={character} />}
        </div>
      );
    }
    if ("Map" in of) return <MapBody map={store.map(of.Map)!} onOpen={() => onOpenMap(of.Map)} />;
    if ("Handout" in of) {
      const { map, file } = of.Handout;
      return <HandoutBody name={handoutOf(store, map, file)!.name} file={file} from={store.handoutFiles(map)} run={run} />;
    }
    if ("Area" in of) {
      const area = store.plan(of.Area.map)!.areas.find((a) => a.id === of.Area.id)!;
      return <AreaBody area={area} color={areaColor(of.Area)} aim={aim} onOpen={() => onOpenMap(of.Area.map)} />;
    }
    if ("Point" in of) {
      const object = store.plan(of.Point.map)!.points.find((o) => o.id === of.Point.id)!;
      return <PointBody object={object} name={nameOf(object)} skills={skills} aim={aim} onOpen={() => onOpenMap(of.Point.map)} />;
    }
    if ("Note" in of) return <NoteBody text={of.Note} {...writing} onCommit={(Note) => write({ Note })} />;
    return (
      <>
        <div className="head" onDoubleClick={writing.onEdit} onBlur={writing.onDone}>
          {writing.editing ? <EditText autoFocus label="Title" placeholder="Title" value={of.Frame} onCommit={(Frame) => write({ Frame })} /> : <b>{of.Frame || <span className="empty">Double-click to name it</span>}</b>}
        </div>
        <Ports sides={[...ALL_SIDES]} />
      </>
    );
  };

  return (
    <BoardCanvas<SessionCardOf>
      ref={ref}
      board={{ ...board, cards }}
      apply={(commands) => run(store.apply(commands))}
      kindOf={kindOf}
      body={body}
      newNote={{ Note: "" }}
      sizeOf={(of) => ("Frame" in of ? FRAME_SIZE : "Area" in of ? AREA_SIZE : null)}
      links={handoutLinks(store, cards)}
      rowOf={(end) => rowOf(store, end)}
      onDraw={(from, to) => {
        const { commands, line } = drawCommands(store, from, to);
        run(store.apply(commands));
        return line;
      }}
      onSelect={onSelect}
      states={states}
      empty="Drag maps, characters, handouts, notes and frames here from the sidebar"
    />
  );
}

/** PV, PD and the boxes of a player's abilities, all changed right here. */
function PlayerBody({ store, character, sheet, run }: { store: SessionStore; character: Character; sheet: Sheet; run(p: Promise<unknown>): void }) {
  const edit = (change: Partial<Sheet>) => {
    const old = store.character(character.id);
    if (old?.sheet) run(store.saveCharacter(old, { ...old, sheet: { ...old.sheet, ...change } }));
  };
  const role = [sheet.profile, sheet.vocation].filter(Boolean).join(", ") || character.role || sheet.player;
  return (
    <>
      <div className="head">
        <TokenFace cast={store} character={character} size={64} />
        <div>
          <b>{characterName(character)}</b>
          {role && <p>{role}</p>}
        </div>
      </div>
      <div className="pools">
        <PoolBar name="PV" pool={sheet.pv} size="small" onChange={(pv) => edit({ pv })} />
        <PoolBar name="PD" pool={sheet.pd} size="small" onChange={(pd) => edit({ pd })} />
      </div>
      {sheet.abilities.map(
        (a, i) =>
          a.counter && (
            <div key={i} className="counter">
              <span>{a.name}</span>
              <Boxes {...a.counter} label={a.name} onChange={(now) => edit({ abilities: sheet.abilities.map((b, j) => (j === i ? { ...b, counter: { ...a.counter!, now } } : b)) })} />
            </div>
          ),
      )}
      <Ports sides={[...ALL_SIDES]} />
    </>
  );
}

function MapBody({ map, onOpen }: { map: SessionMap; onOpen(): void }) {
  return (
    <div onDoubleClick={onOpen} title="Double-click to open it in Prepare">
      <div className="map-picture">
        <MapThumb map={map} />
      </div>
      <div className="caption">
        <MapIcon size={14} />
        <span>{map.name}</span>
      </div>
      <Ports sides={[...ALL_SIDES]} />
    </div>
  );
}
