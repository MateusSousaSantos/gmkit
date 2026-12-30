// Edits of the board; a gesture is one undo step (design/board.md).
import { api } from "../../map/api";
import type { MapMirror } from "../../map/mirror";
import type { Area, Card, CardOf, Clue, Command, End, Line, MapObject, Point } from "../../map/types";
import { pointArea } from "../edits";
import { handoutList, kindOf } from "../handouts";
import { around } from "./geometry";
import type { Box, Vec } from "./geometry";

export const POINT_W = 290;
export const HANDOUT_W = 200;
export const CHARACTER_W = 210;
export const NOTE_W = 260;
export const MAP_W = 350;
export const AREA_SIZE: Vec = [330, 220];

/** Its own width when nothing else was dragged. */
export const widthOf = (of: CardOf) => (of === "Map" ? MAP_W : "Area" in of ? AREA_SIZE[0] : "Point" in of ? POINT_W : "Handout" in of ? HANDOUT_W : "Character" in of ? CHARACTER_W : NOTE_W);

const nextId = (list: { id: number }[]) => list.reduce((n, t) => Math.max(n, t.id), 0) + 1;

/** The card that stands for something; notes are never the same. */
export const findCard = (mirror: MapMirror, of: CardOf) => (typeof of === "object" && "Note" in of ? undefined : mirror.board.cards.find((c) => JSON.stringify(c.of) === JSON.stringify(of)));

/** Shows the edits at once, and puts them back if Rust refuses. */
export function applyBoard(mirror: MapMirror, commands: Command[]): Promise<unknown> {
  if (!commands.length) return Promise.resolve();
  const show = (c: Command, undo: boolean) => {
    if (c.type !== "EditCard" && c.type !== "EditLine" && c.type !== "EditObject") return;
    const [from, to] = undo ? [c.new, c.old] : [c.old, c.new];
    const id = (to ?? from)!.id;
    if (c.type === "EditCard") mirror.setCard(id, to as Card | null);
    else if (c.type === "EditLine") mirror.setLine(id, to as Line | null);
    else mirror.setObject(c.layer, id, to as MapObject | null);
  };
  commands.forEach((c) => show(c, false));
  return api.apply(commands.length === 1 ? commands[0] : { type: "Batch", commands }).catch((e) => {
    [...commands].reverse().forEach((c) => show(c, true));
    throw e;
  });
}

export const changeCard = (old: Card, next: Partial<Card>): Command => ({ type: "EditCard", old, new: { ...old, ...next } });
export const changeLine = (old: Line, next: Partial<Line>): Command => ({ type: "EditLine", old, new: { ...old, ...next } });

export const newCard = (mirror: MapMirror, of: CardOf, pos: Vec, size: Vec | null = null): Card => ({
  id: nextId(mirror.board.cards),
  pos: [Math.round(pos[0]), Math.round(pos[1])],
  size: size ?? (typeof of === "object" && "Area" in of ? AREA_SIZE : null),
  of,
});

/** Takes cards and lines off the board; what the cards stand for stays. Rust takes the cards' other lines too. */
export const removeCommands = (mirror: MapMirror, cards: number[], lines: number[]): Command[] => [
  ...mirror.board.lines.filter((l) => lines.includes(l.id)).map((old): Command => ({ type: "EditLine", old, new: null })),
  ...mirror.board.cards.filter((c) => cards.includes(c.id)).map((old): Command => ({ type: "EditCard", old, new: null })),
];

/** A card, or a row of it by its `data-row`. */
export interface Spot {
  card: number;
  row: string | null;
}

/** Rows of a point, in the order they are shown, with the id a line knows them by. */
const pointRows = (p: Point) => [...p.skills.flatMap((s, i) => s.checks.map((c, j) => ({ row: `c${i}-${j}`, id: c.id }))), ...p.tools.map((t, i) => ({ row: `t${i}`, id: t.id }))];

const pointOf = (mirror: MapMirror, card: Card | undefined) => (card && typeof card.of === "object" && "Point" in card.of ? mirror.object(card.of.Point) : undefined);

/** The row a line's end is attached to. */
export function rowOf(mirror: MapMirror, end: End): string | null {
  if (end.clue === null) return null;
  if (typeof end.clue === "string") return end.clue;
  const { Row } = end.clue;
  const point = pointOf(
    mirror,
    mirror.board.cards.find((c) => c.id === end.card),
  )?.point;
  return (point && pointRows(point).find((r) => r.id === Row)?.row) ?? null;
}

/** An end for a line; a check or tool gets its id with its first line. */
function endAt(mirror: MapMirror, { card, row }: Spot): { end: End; before: Command[] } {
  const at = (clue: Clue | null, before: Command[] = []) => ({ end: { card, clue }, before });
  if (row === null) return at(null);
  if (row === "Recap" || row === "Share") return at(row);
  const old = pointOf(
    mirror,
    mirror.board.cards.find((c) => c.id === card),
  );
  if (!old?.point) return at(null);
  const rows = pointRows(old.point);
  const have = rows.find((r) => r.row === row)?.id;
  if (have === undefined) return at(null);
  if (have) return at({ Row: have });
  const id = nextId(rows);
  const point: Point = {
    ...old.point,
    skills: old.point.skills.map((s, i) => ({ ...s, checks: s.checks.map((c, j) => (row === `c${i}-${j}` ? { ...c, id } : c)) })),
    tools: old.point.tools.map((t, i) => (row === `t${i}` ? { ...t, id } : t)),
  };
  return at({ Row: id }, [{ type: "EditObject", layer: mirror.objectLayer(old.id)!.id, index: 0, old, new: { ...old, point } }]);
}

/** Draws a line from one spot to another, or to a new note. */
export function drawCommands(mirror: MapMirror, from: Spot, to: Spot | Card): { commands: Command[]; line: number } {
  const a = endAt(mirror, from);
  const b = "of" in to ? { end: { card: to.id, clue: null }, before: [{ type: "EditCard", old: null, new: to } as Command] } : endAt(mirror, to);
  const same = mirror.board.lines.find((l) => JSON.stringify([l.from, l.to]) === JSON.stringify([a.end, b.end]));
  if (same) return { commands: [], line: same.id };
  const line: Line = { id: nextId(mirror.board.lines), from: a.end, to: b.end, label: "" };
  return { commands: [...a.before, ...b.before, { type: "EditLine", old: null, new: line }], line: line.id };
}

/** A dashed line: a handout and where it is linked. */
export interface Link {
  key: string;
  from: Spot;
  to: Spot;
}

/** The handout links between things on the board. */
export function handoutLinks(mirror: MapMirror): Link[] {
  return handoutList(mirror).flatMap(({ handout, links }) => {
    const to = findCard(mirror, { Handout: handout.file })?.id;
    if (to === undefined) return [];
    return links.flatMap((l): Link[] => {
      const card = findCard(mirror, "area" in l ? { Area: l.area.id } : { Point: l.object.id })?.id;
      if (card === undefined) return [];
      const row = "area" in l || l.tool === null ? null : `t${l.tool}`;
      return [{ key: `${card}/${row}/${to}`, from: { card, row }, to: { card: to, row: null } }];
    });
  });
}

/** Everything that can be on the board and isn't. */
export function missing(mirror: MapMirror): CardOf[] {
  const all: CardOf[] = [
    ...mirror.areas.map((a) => ({ Area: a.id })),
    ...mirror
      .allObjects()
      .filter(({ object }) => object.point)
      .map(({ object }) => ({ Point: object.id })),
    ...handoutList(mirror)
      .filter(({ handout }) => mirror.handouts.some((h) => h.file === handout.file))
      .map(({ handout }) => ({ Handout: handout.file })),
    ...mirror.characters.map((c) => ({ Character: c.id })),
    "Map",
  ];
  return all.filter((of) => !findCard(mirror, of));
}

const lines = (text: string, perLine: number) => text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
/** Room for a point's card, before it is drawn: a little more than it needs. */
const pointHeight = (p: Point) =>
  40 + (p.summary ? lines(p.summary, 40) * 17 : 0) + [...p.skills.flatMap((s) => s.checks), ...p.tools].reduce((h, r) => h + Math.max(34, lines(r.info, 22) * 17 + 12), 0);

/** Height of a handout's card, from its picture. */
async function handoutHeight(file: string): Promise<number> {
  if (kindOf(file) !== "image") return 30;
  try {
    const bitmap = await createImageBitmap(await api.readHandout(file));
    const h = (bitmap.height / bitmap.width) * HANDOUT_W + 30;
    bitmap.close();
    return h;
  } catch {
    return 30; // missing or broken: the card shows its name alone
  }
}

/** A character's card with a role of one line. */
const CHARACTER_H = 58;
const GAP = 24;
const COLUMN_GAP = 90;
/** Inside an area, around its points. */
const PAD = 20;
const TITLE = 40;

/** Cards placed together, from their own top left corner. */
interface Group {
  w: number;
  h: number;
  cards: { of: CardOf; at: Vec; size: Vec | null }[];
}

/**
 * Places everything that is missing, right of what is there: each area with its points inside and the handouts
 * linked there beside it; then points without an area on the board, handouts without a link, the characters, and the map.
 */
export async function placeMissing(mirror: MapMirror, there: Box[]): Promise<Command[]> {
  const heights = new Map(await Promise.all(mirror.handouts.map(async (h) => [h.file, await handoutHeight(h.file)] as const)));
  const todo = missing(mirror);
  const is = (of: CardOf) => todo.some((t) => JSON.stringify(t) === JSON.stringify(of));

  const points = mirror
    .allObjects()
    .map(({ object }) => object)
    .filter((o) => o.point && is({ Point: o.id }))
    .sort((a, b) => a.point!.number - b.point!.number)
    .map((o) => ({ area: pointArea(mirror, o), of: { Point: o.id }, h: pointHeight(o.point!) }));
  const files = handoutList(mirror)
    .filter(({ handout }) => is({ Handout: handout.file }))
    .map(({ handout, links }) => {
      const [first] = links;
      const area = !first ? null : "area" in first ? first.area.id : pointArea(mirror, first.object);
      return { area, of: { Handout: handout.file }, h: heights.get(handout.file) ?? 30 };
    });

  /** Things under each other. */
  const stack = (items: { of: CardOf; h: number }[], [x, y]: Vec, w: number): Group => {
    const cards: Group["cards"] = [];
    let bottom = y;
    for (const { of, h } of items) {
      cards.push({ of, at: [x, bottom], size: null });
      bottom += h + GAP;
    }
    return { w: x + w, h: bottom, cards };
  };
  const areaGroup = (a: Area): Group => {
    const clues = [a.scene.recap, a.scene.share].filter(Boolean).reduce((h, text) => h + Math.max(26, lines(text, 26) * 17 + 10), 0);
    const inside = stack(
      points.filter((p) => p.area === a.id),
      [PAD, TITLE + (clues ? clues + PAD : 0)],
      POINT_W,
    );
    const size: Vec = [AREA_SIZE[0], Math.max(AREA_SIZE[1], inside.h)];
    const linked = files.filter((f) => f.area === a.id);
    const beside = stack(linked, [size[0] + COLUMN_GAP, 0], HANDOUT_W);
    return { w: linked.length ? beside.w : size[0], h: Math.max(size[1], beside.h), cards: [{ of: { Area: a.id }, at: [0, 0], size }, ...inside.cards, ...beside.cards] };
  };

  // Buildings with their rooms after them.
  const areas = mirror.areas.filter((a) => a.parent === null).flatMap((a) => [a, ...mirror.roomsOf(a.id)]);
  const framed = areas.filter((a) => is({ Area: a.id }));
  const loose = (t: { area: number | null }) => !framed.some((a) => a.id === t.area);
  const groups = [
    ...framed.map(areaGroup),
    stack(points.filter(loose), [0, 0], POINT_W),
    stack(files.filter(loose), [0, 0], HANDOUT_W),
    stack(
      mirror.characters.map((c) => ({ of: { Character: c.id }, h: CHARACTER_H })).filter(({ of }) => is(of)),
      [0, 0],
      CHARACTER_W,
    ),
    stack(is("Map") ? [{ of: "Map", h: MAP_W }] : [], [0, 0], MAP_W),
  ].filter((g) => g.cards.length);

  // In rows, about as wide as a screen shows.
  const edge = around(there);
  const left = edge ? edge.x + edge.w + COLUMN_GAP : 0;
  const width = Math.max(1100, Math.sqrt(groups.reduce((n, g) => n + (g.w + COLUMN_GAP) * (g.h + COLUMN_GAP), 0) * 1.5));
  let [x, y, tall] = [left, edge?.y ?? 0, 0];
  let id = nextId(mirror.board.cards);
  const commands: Command[] = [];
  for (const g of groups) {
    if (x > left && x + g.w > left + width) [x, y, tall] = [left, y + tall + COLUMN_GAP, 0];
    for (const { of, at, size } of g.cards) commands.push({ type: "EditCard", old: null, new: { ...newCard(mirror, of, [x + at[0], y + at[1]], size), id: id++ } });
    x += g.w + COLUMN_GAP;
    tall = Math.max(tall, g.h);
  }
  return commands;
}
