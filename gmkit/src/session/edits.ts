// Edits of a session, and what its board shows (design/session.md).
import type { SessionData } from "../map/api";
import type { BoardCommand, Card, Character, End, Handout, Line, SessionCardOf, SessionCommand, SessionMapId } from "../map/types";
import { nextId } from "../prepare/board/BoardCanvas";
import type { Link, Spot } from "../prepare/board/BoardCanvas";
import { AREA_SIZE, CHARACTER_W, HANDOUT_W, NOTE_W, POINT_W, pointHeight, pointRows } from "../prepare/board/edits";
import { around } from "../prepare/board/geometry";
import type { Box, Vec } from "../prepare/board/geometry";
import type { SessionStore } from "./store";

export const PLAYER_W = 320;
export const MAP_W = 262;
export const FRAME_SIZE: Vec = [360, 240];
/** From one player's card to the next, or up from the topmost card; Rust has the same for the players a map brings (session.rs). */
const PLAYER_STEP: Vec = [340, 300];

export const kindName = (of: SessionCardOf) => Object.keys(of)[0] as "Character" | "Map" | "Handout" | "Area" | "Point" | "Note" | "Frame";
const same = (a: SessionCardOf, b: SessionCardOf) => JSON.stringify(a) === JSON.stringify(b);
export const onBoard = (data: SessionData, of: SessionCardOf) => data.board.cards.some((c) => same(c.of, of));
/** A key in the order the cards have it. */
export const handoutCard = (map: SessionMapId | null, file: string): SessionCardOf => ({ Handout: { map, file } });

/** The room a card takes, gap included; the same as in Rust. */
function roomOf({ of, size }: Card<SessionCardOf>): Vec {
  const [w, h] = ({ Character: PLAYER_STEP, Map: [292, 260], Handout: [220, 200], Area: [350, 240], Point: [310, 160], Note: [280, 100], Frame: [380, 260] } as const)[kindName(of)];
  return size ? [size[0] + 20, Math.max(size[1], h - 20) + 20] : [w, h];
}

/** The card a new player gets, beside the other players' and clear of the rest. */
export function cardForNew({ board, characters }: SessionData, c: Character): SessionCommand[] {
  const players = board.cards.filter(({ of }) => "Character" in of && characters.some((k) => k.id === of.Character && k.kind === "Pc"));
  const last = players.reduce<Card<SessionCardOf> | null>((a, b) => (a && a.pos[0] >= b.pos[0] ? a : b), null);
  const top = board.cards.reduce<Card<SessionCardOf> | null>((a, b) => (a && a.pos[1] <= b.pos[1] ? a : b), null);
  const pos: Vec = last ? [last.pos[0] + PLAYER_STEP[0], last.pos[1]] : top ? [top.pos[0], top.pos[1] - PLAYER_STEP[1]] : [0, 0];
  for (;;) {
    const right = board.cards.flatMap((k) => {
      const [w, h] = roomOf(k);
      const over = pos[0] < k.pos[0] + w && k.pos[0] < pos[0] + PLAYER_STEP[0] && pos[1] < k.pos[1] + h && k.pos[1] < pos[1] + PLAYER_STEP[1];
      return over ? [k.pos[0] + w] : [];
    });
    if (!right.length) break;
    pos[0] = Math.max(...right);
  }
  return [{ type: "EditCard", old: null, new: { id: nextId(board.cards), pos, size: null, of: { Character: c.id } } }];
}

/** Empties the boxes of every ability, as the rules do when a scene ends. */
export const endScene = (characters: Character[]): SessionCommand[] =>
  characters.flatMap((old) => {
    if (!old.sheet?.abilities.some((a) => a.counter?.now)) return [];
    const abilities = old.sheet.abilities.map((a) => (a.counter ? { ...a, counter: { ...a.counter, now: 0 } } : a));
    return [{ type: "EditCharacter", old, new: { ...old, sheet: { ...old.sheet, abilities } } } as const];
  });

/** A handout on the board; undefined once its map lost it. */
export function handoutOf(store: SessionStore, map: SessionMapId | null, file: string): Handout | undefined {
  return (map === null ? store.data.handouts : store.plan(map)?.handouts)?.find((h) => h.file === file);
}

const pointOf = (store: SessionStore, { of }: Card<SessionCardOf>) => ("Point" in of ? store.plan(of.Point.map)?.points.find((o) => o.id === of.Point.id)?.point : undefined);

/** Whether what the card stands for is still there: a map can lose an area while the session is not looking. */
export function isThere(store: SessionStore, card: Card<SessionCardOf>): boolean {
  const { of } = card;
  if ("Map" in of) return !!store.map(of.Map);
  if ("Area" in of) return !!store.plan(of.Area.map)?.areas.some((a) => a.id === of.Area.id);
  if ("Point" in of) return !!pointOf(store, card);
  if ("Handout" in of) return !!handoutOf(store, of.Handout.map, of.Handout.file);
  if ("Character" in of) return !!store.character(of.Character);
  return true;
}

/** The row a line's end is attached to. */
export function rowOf(store: SessionStore, { card, clue }: End): string | null {
  if (clue === null || typeof clue === "string") return clue;
  const c = store.data.board.cards.find((k) => k.id === card);
  const point = c && pointOf(store, c);
  return (point && pointRows(point).find((r) => r.id === clue.Row)?.row) ?? null;
}

/** An end for a line. A check or tool that no line of its map has used yet has no id: the line then holds on to the card. */
function endAt(store: SessionStore, { card, row }: Spot): End {
  if (row === "Recap" || row === "Share") return { card, clue: row };
  const c = store.data.board.cards.find((k) => k.id === card);
  const point = row === null ? undefined : c && pointOf(store, c);
  const id = point && pointRows(point).find((r) => r.row === row)?.id;
  return { card, clue: id ? { Row: id } : null };
}

/** Draws a line from one spot to another, or to a new note. */
export function drawCommands(store: SessionStore, from: Spot, to: Spot | Card<SessionCardOf>): { commands: BoardCommand<SessionCardOf>[]; line: number } {
  const { lines } = store.data.board;
  const a = endAt(store, from);
  const b = "of" in to ? { card: to.id, clue: null } : endAt(store, to);
  const there = lines.find((l) => JSON.stringify([l.from, l.to]) === JSON.stringify([a, b]));
  if (there) return { commands: [], line: there.id };
  const line: Line = { id: nextId(lines), from: a, to: b, label: "" };
  return { commands: [...("of" in to ? [{ type: "EditCard", old: null, new: to } as const] : []), { type: "EditLine", old: null, new: line }], line: line.id };
}

/** Dashed lines from a map's handout to the areas and points that give it, or to its map while none of them is on the board. */
export function handoutLinks(store: SessionStore, cards: Card<SessionCardOf>[]): Link[] {
  return cards.flatMap((card) => {
    const { of } = card;
    if (!("Handout" in of) || of.Handout.map === null) return [];
    const { map, file } = of.Handout;
    const plan = store.plan(map)!;
    const gives = (c: Card<SessionCardOf>) => {
      if ("Area" in c.of && c.of.Area.map === map) return plan.areas.find((a) => a.id === (c.of as { Area: { id: number } }).Area.id)?.scene.handouts.includes(file);
      const point = "Point" in c.of && c.of.Point.map === map ? pointOf(store, c) : undefined;
      return point && (point.handouts.includes(file) || point.tools.some((t) => t.files.includes(file)));
    };
    const from = cards.filter(gives);
    const ends = from.length ? from : cards.filter((c) => "Map" in c.of && c.of.Map === map);
    return ends.map((c) => ({ key: `${c.id}/${card.id}`, from: { card: c.id, row: null }, to: { card: card.id, row: null } }));
  });
}

/** Around the cards in a frame, and its title. */
const PAD = 24;
const TITLE = 44;
/** Handouts are as tall as their picture, which is not known before they are drawn. */
const HANDOUT_H = 180;

/** Copies a map's board into a frame with the map's name, under what is there. What is on the session's board already stays where it is. */
export function bringInBoard(store: SessionStore, map: SessionMapId, there: Box[]): SessionCommand[] {
  const { board } = store.data;
  const plan = store.plan(map);
  if (!plan) return [];
  const translate = (of: Card["of"]): SessionCardOf =>
    of === "Map"
      ? { Map: map }
      : "Area" in of
        ? { Area: { map, id: of.Area } }
        : "Point" in of
          ? { Point: { map, id: of.Point } }
          : "Handout" in of
            ? handoutCard(map, of.Handout)
            : of;
  const boxOf = ({ pos: [x, y], size, of }: Card): Box => {
    const [w, h]: Vec =
      of === "Map"
        ? [350, 240]
        : "Area" in of
          ? AREA_SIZE
          : "Point" in of
            ? [POINT_W, pointHeight(plan.points.find((o) => o.id === of.Point)!.point!)]
            : "Handout" in of
              ? [HANDOUT_W, HANDOUT_H]
              : "Character" in of
                ? [CHARACTER_W, 60]
                : [NOTE_W, 80];
    return { x, y, w: size?.[0] ?? w, h: typeof of === "object" && "Area" in of ? (size?.[1] ?? h) : h };
  };

  /** Their ids on the session's board, by the ones they have on the map's. */
  const ids = new Map<number, number>();
  const fresh: Card[] = [];
  const frame = nextId(board.cards);
  for (const c of plan.board.cards) {
    const of = translate(c.of);
    const known = kindName(of) === "Note" ? undefined : board.cards.find((k) => same(k.of, of));
    if (!known && !isThere(store, { ...c, of })) continue;
    ids.set(c.id, known?.id ?? frame + 1 + fresh.length);
    if (!known) fresh.push(c);
  }
  const box = around(fresh.map(boxOf));
  if (!box) return [];
  const all = around(there);
  const at: Vec = all ? [all.x, all.y + all.h + 60] : [0, 0];
  const move = ([x, y]: Vec): Vec => [Math.round(at[0] + PAD + x - box.x), Math.round(at[1] + TITLE + y - box.y)];
  const card = (c: Card<SessionCardOf>) => ({ type: "EditCard", old: null, new: c }) as const;
  let line = nextId(board.lines);
  return [
    // The lowest id, so it lies under the areas.
    card({ id: frame, pos: at, size: [box.w + 2 * PAD, box.h + TITLE + PAD], of: { Frame: store.map(map)!.name } }),
    ...fresh.map((c) => card({ ...c, id: ids.get(c.id)!, pos: move(c.pos), of: translate(c.of) })),
    ...plan.board.lines
      .filter((l) => ids.has(l.from.card) && ids.has(l.to.card))
      .map((l) => ({ type: "EditLine", old: null, new: { ...l, id: line++, from: { ...l.from, card: ids.get(l.from.card)! }, to: { ...l.to, card: ids.get(l.to.card)! } } }) as const),
  ];
}
