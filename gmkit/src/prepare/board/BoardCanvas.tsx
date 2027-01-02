import { useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { PointerEvent, ReactNode, Ref } from "react";
import type { BoardCommand, Board as BoardData, Card, End, Line } from "../../map/types";
import { isTyping } from "../../modes/useMapKeys";
import { EditText } from "../EditText";
import { DRAG_PX } from "./drag";
import { anchors, around, contains, curve, holds, measureCard, middle, overlaps, route, sameMeasure } from "./geometry";
import type { Box, Measure, Vec } from "./geometry";
import "./board.css";

/** A card, or a row of it by its `data-row`. */
export interface Spot {
  card: number;
  row: string | null;
}

/** A dashed line, not drawn by the GM: a handout and where it is linked. */
export interface Link {
  key: string;
  from: Spot;
  to: Spot;
}

/** What the sidebar asks of the board. */
export interface CanvasHandle<Of> {
  /** Places something where it was dropped on the screen; what is there already is shown instead. */
  place(of: Of, x: number, y: number): void;
  /** Picks its card and brings it to the middle. */
  show(of: Of): void;
  /** Where the cards are. */
  boxes(): Box[];
  /** Brings every card into view. */
  showAll(): void;
}

/** How a card is drawn and behaves. */
export interface CardKind {
  /** CSS class `of-<name>`. */
  name: string;
  /** Its own width when nothing else was dragged. */
  width: number;
  /** Set for a frame: it lies under the others, has a height, and takes what is inside along. */
  color?: string;
  /** Its text is written on the board, starting when it is placed. */
  written?: boolean;
  /** Its size is fixed. */
  fixed?: boolean;
}

/** What a card's body needs to know of the board. */
export interface CardState {
  /** The row a line being drawn points at. */
  aim: string | null;
  /** Its text is being written. */
  editing: boolean;
  onEdit(): void;
  onDone(): void;
}

interface Props<Of> {
  board: BoardData<Of>;
  /** Shows edits at once and sends them to Rust as one step. */
  apply(commands: BoardCommand<Of>[]): void;
  kindOf(of: Of): CardKind;
  body(card: Card<Of>, state: CardState): ReactNode;
  newNote: Of;
  /** Its size when it is placed; null = its own. */
  sizeOf(of: Of): Vec | null;
  links: Link[];
  rowOf(end: End): string | null;
  /** Draws a line from one spot to another, or to a new note. */
  onDraw(from: Spot, to: Spot | Card<Of>): number;
  /** A card was picked. Null = nothing is picked. */
  onSelect(of: Of | null): void;
  /** Outlives the canvas, under `board`: where it was looking. */
  states: Map<string, unknown>;
  /** Shown while there are no cards. */
  empty: string;
  ref: Ref<CanvasHandle<Of>>;
}

/** Screen px of the board's (0, 0), and the zoom. */
interface View {
  x: number;
  y: number;
  zoom: number;
}

const ZOOM: Vec = [0.1, 3];
/** Between the dots of the background, px at zoom 1. */
const DOTS = 24;
const MIN_SIZE: Vec = [120, 80];

type Gesture<Of> =
  | { type: "pan"; from: Vec; view: View }
  /** Not a drag until it has travelled. */
  | { type: "move"; from: Vec; by: Vec; ids: number[]; moved: boolean; clicked: number }
  | { type: "resize"; from: Vec; card: Card<Of>; size: Vec }
  | { type: "draw"; spot: Spot; to: Vec; over: Spot | null }
  | { type: "pick"; from: Vec; to: Vec; moved: boolean; keep: number[] };

interface Picked {
  cards: number[];
  lines: number[];
}
const NONE: Picked = { cards: [], lines: [] };

const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((i) => i !== id) : [...list, id]);

/** The one with an id one above the rest. */
export const nextId = (list: { id: number }[]) => list.reduce((n, t) => Math.max(n, t.id), 0) + 1;

/** An endless board of cards joined by lines (design/board.md). What the cards stand for is up to whoever shows it. */
export function BoardCanvas<Of>({ board, apply, kindOf, body, newNote, sizeOf, links, rowOf, onDraw, onSelect, states, empty, ref }: Props<Of>) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(() => (states.get("board") as View | undefined) ?? { x: 0, y: 0, zoom: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [picked, setPicked] = useState(NONE);
  /** The note or line whose text is being written. */
  const [editing, setEditing] = useState<{ card?: number; line?: number }>({});
  const gesture = useRef<Gesture<Of> | null>(null);
  const space = useRef(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const sizes = useRef(new Map<number, Measure>());

  const { cards, lines } = board;
  const isFrame = (c: Card<Of>) => kindOf(c.of).color !== undefined;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const g = gesture.current;

  const posOf = (c: Card<Of>): Vec => (g?.type === "move" && g.moved && g.ids.includes(c.id) ? [c.pos[0] + g.by[0], c.pos[1] + g.by[1]] : c.pos);
  const shownSize = (c: Card<Of>) => (g?.type === "resize" && g.card.id === c.id ? g.size : c.size);
  const measureOf = (c: Card<Of>): Measure => sizes.current.get(c.id) ?? { w: kindOf(c.of).width, h: 40, rows: {} };
  const boxOf = (c: Card<Of>): Box => {
    const { w, h } = measureOf(c);
    return { x: c.pos[0], y: c.pos[1], w, h };
  };
  const onMeasure = (id: number, m: Measure | null) => {
    if (!m) return void sizes.current.delete(id);
    if (sameMeasure(sizes.current.get(id), m)) return;
    sizes.current.set(id, m);
    redraw();
  };

  /** Screen to board. */
  const toBoard = (x: number, y: number): Vec => {
    const r = root.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(x - r.left - v.x) / v.zoom, (y - r.top - v.y) / v.zoom];
  };
  const showBox = (b: Box, zoom: number) => {
    const { clientWidth: w, clientHeight: h } = root.current!;
    setView({ zoom, x: w / 2 - (b.x + b.w / 2) * zoom, y: h / 2 - (b.y + b.h / 2) * zoom });
  };
  const showAll = (boxes: Box[]) => {
    const b = around(boxes);
    const { clientWidth: w, clientHeight: h } = root.current!;
    if (b) showBox(b, Math.max(ZOOM[0], Math.min(1, (w - 80) / b.w, (h - 80) / b.h)));
  };

  // The first time, everything is in view; after that the board comes back as it was left.
  useLayoutEffect(() => {
    if (!states.has("board")) showAll(cards.map(boxOf));
  }, []);
  useEffect(() => void states.set("board", view), [states, view]);

  // What is gone can't stay picked.
  useEffect(() => {
    const cardIds = new Set(cards.map((c) => c.id));
    const lineIds = new Set(lines.map((l) => l.id));
    setPicked((p) => {
      const next = { cards: p.cards.filter((i) => cardIds.has(i)), lines: p.lines.filter((i) => lineIds.has(i)) };
      return next.cards.length === p.cards.length && next.lines.length === p.lines.length ? p : next;
    });
  }, [cards, lines]);

  const pickCard = (card: Card<Of>) => {
    setPicked({ cards: [card.id], lines: [] });
    onSelect(card.of);
  };
  const newCard = (of: Of, pos: Vec): Card<Of> => ({ id: nextId(cards), pos: [Math.round(pos[0]), Math.round(pos[1])], size: sizeOf(of), of });
  const add = (card: Card<Of>) => {
    apply([{ type: "EditCard", old: null, new: card }]);
    if (kindOf(card.of).written) setEditing({ card: card.id });
    pickCard(card);
  };

  /** The card that stands for something; what is written on the board is never the same. */
  const find = (of: Of) => (kindOf(of).written ? undefined : cards.find((c) => JSON.stringify(c.of) === JSON.stringify(of)));
  const show = (of: Of) => {
    const card = find(of);
    if (!card) return;
    setPicked({ cards: [card.id], lines: [] });
    showBox(boxOf(card), viewRef.current.zoom);
  };
  useImperativeHandle(ref, () => ({
    show,
    place(of, x, y) {
      if (find(of)) return show(of);
      const [bx, by] = toBoard(x, y);
      add(newCard(of, [bx - (sizeOf(of)?.[0] ?? kindOf(of).width) / 2, by - 16]));
    },
    boxes: () => cards.map(boxOf),
    showAll: () => root.current && showAll(cards.map(boxOf)),
  }));

  const remove = () => {
    apply([
      ...lines.filter((l) => picked.lines.includes(l.id)).map((old) => ({ type: "EditLine", old, new: null }) as const),
      ...cards.filter((c) => picked.cards.includes(c.id)).map((old) => ({ type: "EditCard", old, new: null }) as const),
    ]);
    setPicked(NONE);
  };

  /** Picked cards, and the cards inside picked frames. */
  const carried = (ids: number[]) => {
    const frames = cards.filter((c) => ids.includes(c.id) && isFrame(c)).map(boxOf);
    return cards.filter((c) => ids.includes(c.id) || frames.some((f) => holds(f, boxOf(c)))).map((c) => c.id);
  };

  const spotAt = (x: number, y: number): Spot | null => {
    const el = document.elementFromPoint(x, y);
    const card = root.current!.contains(el) ? el!.closest<HTMLElement>("[data-card]") : null;
    if (!card) return null;
    const row = el!.closest<HTMLElement>("[data-row]")?.dataset.row;
    return { card: Number(card.dataset.card), row: !row || row === "head" ? null : row };
  };

  const onPointerDown = (e: PointerEvent) => {
    const el = e.target as HTMLElement;
    // Dialogs opened by a card are elsewhere on the page.
    if (!root.current!.contains(el) || gesture.current) return;
    const from: Vec = [e.clientX, e.clientY];
    if (e.button === 1 || (e.button === 0 && space.current)) {
      e.preventDefault(); // no autoscroll
      gesture.current = { type: "pan", from, view: viewRef.current };
      root.current!.setPointerCapture(e.pointerId);
      return redraw();
    }
    if (e.button !== 0 || el.closest("textarea, button, input, [data-control]")) return;
    const more = e.shiftKey;
    const card = byId.get(Number(el.closest<HTMLElement>("[data-card]")?.dataset.card));
    const port = el.closest<HTMLElement>("[data-port]");
    const line = el.closest<SVGElement>("[data-line]")?.dataset.line;
    if (card && port) {
      gesture.current = { type: "draw", spot: { card: card.id, row: port.dataset.port || null }, to: toBoard(...from), over: null };
    } else if (card && el.closest("[data-resize]")) {
      const { w, h } = measureOf(card);
      gesture.current = { type: "resize", from, card, size: [w, h] };
    } else if (card && more) {
      setPicked((p) => ({ ...p, cards: toggle(p.cards, card.id) }));
    } else if (card) {
      const together = picked.cards.includes(card.id) && picked.cards.length + picked.lines.length > 1;
      if (!together) pickCard(card);
      gesture.current = { type: "move", from, by: [0, 0], ids: carried(together ? picked.cards : [card.id]), moved: false, clicked: card.id };
    } else if (line) {
      const id = Number(line);
      setPicked((p) => (more ? { ...p, lines: toggle(p.lines, id) } : { cards: [], lines: [id] }));
    } else {
      gesture.current = { type: "pick", from, to: from, moved: false, keep: more ? picked.cards : [] };
    }
    redraw();
  };

  const onPointerMove = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const at: Vec = [e.clientX, e.clientY];
    const far = "from" in g && Math.hypot(at[0] - g.from[0], at[1] - g.from[1]) >= DRAG_PX;
    // Capture only once it is a drag, so clicks and double clicks still reach the card.
    if ((far || g.type === "draw") && !root.current!.hasPointerCapture(e.pointerId)) root.current!.setPointerCapture(e.pointerId);
    const by = (from: Vec): Vec => [Math.round((at[0] - from[0]) / viewRef.current.zoom), Math.round((at[1] - from[1]) / viewRef.current.zoom)];
    if (g.type === "pan") return setView({ ...g.view, x: g.view.x + at[0] - g.from[0], y: g.view.y + at[1] - g.from[1] });
    if (g.type === "move") {
      g.moved ||= far;
      g.by = by(g.from);
    } else if (g.type === "resize") {
      const { w, h } = measureOf(g.card);
      const [dx, dy] = by(g.from);
      const start = g.card.size ?? [w, h];
      g.size = [Math.max(MIN_SIZE[0], start[0] + dx), Math.max(MIN_SIZE[1], start[1] + dy)];
    } else if (g.type === "draw") {
      g.to = toBoard(...at);
      const over = spotAt(...at);
      g.over = over?.card === g.spot.card ? null : over;
    } else {
      g.moved ||= far;
      g.to = at;
      if (g.moved) {
        const [a, b] = [toBoard(...g.from), toBoard(...at)];
        const box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
        // A frame is picked whole: otherwise what is inside could not be picked without it.
        const hit = cards.filter((c) => (isFrame(c) ? contains(box, boxOf(c)) : overlaps(box, boxOf(c)))).map((c) => c.id);
        setPicked({ cards: [...new Set([...g.keep, ...hit])], lines: [] });
      }
    }
    redraw();
  };

  const onPointerUp = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    if (g.type === "move") {
      const clicked = byId.get(g.clicked);
      if (!g.moved) {
        if (clicked && picked.cards.length > 1) pickCard(clicked);
      } else if (g.by[0] || g.by[1]) {
        const moved = cards.filter((c) => g.ids.includes(c.id));
        apply(moved.map((c) => changeCard(c, { pos: [c.pos[0] + g.by[0], c.pos[1] + g.by[1]] })));
      }
    } else if (g.type === "resize") {
      const card = byId.get(g.card.id);
      const { w, h } = measureOf(g.card);
      if (card && (g.size[0] !== w || g.size[1] !== h)) apply([changeCard(card, { size: g.size })]);
    } else if (g.type === "draw") {
      finishLine(g, e);
    } else if (g.type === "pick" && !g.moved && !g.keep.length) {
      setPicked(NONE);
      onSelect(null);
    }
    redraw();
  };

  const finishLine = (g: Extract<Gesture<Of>, { type: "draw" }>, e: PointerEvent) => {
    const over = spotAt(e.clientX, e.clientY);
    const inside = root.current!.contains(document.elementFromPoint(e.clientX, e.clientY));
    if (!byId.has(g.spot.card) || !inside || over?.card === g.spot.card) return;
    let to: Spot | Card<Of> | null = over;
    if (!to) {
      const from = byId.get(g.spot.card)!;
      const [x, y] = toBoard(e.clientX, e.clientY);
      const leftward = x < from.pos[0] + measureOf(from).w / 2;
      to = newCard(newNote, [leftward ? x - kindOf(newNote).width : x, y - 16]);
    }
    const line = onDraw(g.spot, to);
    if ("of" in to) {
      setPicked({ cards: [to.id], lines: [] });
      setEditing({ card: to.id });
    } else setPicked({ cards: [], lines: [line] });
  };

  const cancel = () => {
    if (!gesture.current) return;
    gesture.current = null;
    redraw();
  };

  // Keys, and the wheel (React's own listener can't stop the page from scrolling).
  const keys = useRef({ remove, picked });
  keys.current = { remove, picked };
  useEffect(() => {
    const el = root.current!;
    const onWheel = (e: WheelEvent) => {
      if (!el.contains(e.target as Node)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const [x, y] = [e.clientX - r.left, e.clientY - r.top];
      if (gesture.current?.type === "pan") return;
      setView((v) => {
        const zoom = Math.min(ZOOM[1], Math.max(ZOOM[0], v.zoom * Math.exp(-e.deltaY * 0.0015)));
        const k = zoom / v.zoom;
        return { zoom, x: x - (x - v.x) * k, y: y - (y - v.y) * k };
      });
    };
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.code === "Space") {
        space.current = e.type === "keydown";
        redraw();
      } else if (e.type !== "keydown" || e.ctrlKey || e.altKey || e.repeat) return;
      else if (e.key === "Escape") {
        if (gesture.current) cancel();
        else setPicked(NONE);
      } else if (e.key === "Delete" || e.key === "Backspace") keys.current.remove();
      else return;
      e.preventDefault();
    };
    const onBlur = () => {
      space.current = false;
      cancel();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const box = (c: Card<Of>) => {
    const kind = kindOf(c.of);
    const content = body(c, {
      aim: g?.type === "draw" && g.over?.card === c.id ? g.over.row : null,
      editing: editing.card === c.id,
      onEdit: () => setEditing({ card: c.id }),
      onDone: () => setEditing({}),
    });
    if (!content) return null;
    const aimed = g?.type === "draw" && g.over?.card === c.id && g.over.row === null;
    return (
      <CardBox
        key={c.id}
        id={c.id}
        kind={kind.color === undefined ? kind.name : `${kind.name} frame`}
        on={picked.cards.includes(c.id) || aimed}
        pos={posOf(c)}
        width={shownSize(c)?.[0] ?? kind.width}
        height={kind.color === undefined ? undefined : shownSize(c)?.[1]}
        color={kind.color}
        onMeasure={onMeasure}
      >
        {content}
        {!kind.fixed && <span className="resize" data-resize title="Drag to resize" />}
      </CardBox>
    );
  };

  const endsOf = (s: Spot) => {
    const c = byId.get(s.card);
    return c && anchors(posOf(c), measureOf(c), s.row);
  };
  const way = (from: Spot, to: Spot) => {
    const [a, b] = [endsOf(from), endsOf(to)];
    return a && b && route(a, b);
  };
  const drawn = lines.flatMap((line) => {
    const path = way({ card: line.from.card, row: rowOf(line.from) }, { card: line.to.card, row: rowOf(line.to) });
    return path ? [{ line, path }] : [];
  });
  const relabel = (line: Line, label: string) => apply([{ type: "EditLine", old: line, new: { ...line, label } }]);
  const start = g?.type === "draw" ? endsOf(g.spot) : undefined;
  const target = g?.type === "draw" ? ((g.over && endsOf(g.over)) ?? [{ at: g.to, dir: [0, 0] as Vec }]) : null;
  const band = g?.type === "pick" && g.moved ? [toBoard(...g.from), toBoard(...g.to)] : null;

  // Fewer dots when zoomed out, so they never crowd.
  let dots = DOTS * view.zoom;
  while (dots < 14) dots *= 2;

  return (
    <div
      ref={root}
      className={`board${g?.type === "pan" ? " panning" : space.current ? " can-pan" : ""}${g?.type === "draw" ? " drawing" : ""}`}
      style={{ backgroundSize: `${dots}px ${dots}px`, backgroundPosition: `${view.x - dots / 2}px ${view.y - dots / 2}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
    >
      <div className="world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {cards.filter(isFrame).map(box)}
        <svg className="lines">
          <defs>
            {["", "on"].map((on) => (
              <marker key={on} id={`arrow${on}`} className={on} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">
                <path d="M0 0 10 5 0 10z" />
              </marker>
            ))}
          </defs>
          {links.map(({ key, from, to }) => {
            const path = way(from, to);
            return path && <path key={key} className="link" d={curve(path)} />;
          })}
          {drawn.map(({ line, path }) => {
            const on = picked.lines.includes(line.id);
            return (
              <g key={line.id} data-line={line.id} className={on ? "on" : ""} onDoubleClick={() => setEditing({ line: line.id })}>
                <path className="hit" d={curve(path)} />
                <path className="line" d={curve(path)} markerEnd={`url(#arrow${on ? "on" : ""})`} />
              </g>
            );
          })}
        </svg>
        {cards.filter((c) => !isFrame(c)).map(box)}
        {drawn.map(({ line, path }) => {
          const write = editing.line === line.id;
          if (!write && !line.label) return null;
          const [x, y] = middle(path);
          return (
            <div
              key={line.id}
              className={`line-label${write ? " writing" : ""}`}
              data-line={line.id}
              style={{ left: x, top: y }}
              onDoubleClick={() => setEditing({ line: line.id })}
              onBlur={() => setEditing({})}
            >
              {write ? <EditText autoFocus label="What the line means" placeholder="Label" value={line.label} onCommit={(label) => relabel(line, label)} /> : line.label}
            </div>
          );
        })}
        {start && target && (
          <svg className="lines">
            <path className="line drawing" d={curve(route(start, target))} markerEnd="url(#arrowon)" />
          </svg>
        )}
        {band && (
          <div
            className="band"
            style={{ left: Math.min(band[0][0], band[1][0]), top: Math.min(band[0][1], band[1][1]), width: Math.abs(band[0][0] - band[1][0]), height: Math.abs(band[0][1] - band[1][1]) }}
          />
        )}
      </div>
      <div className="canvas-hint">
        {!cards.length
          ? empty
          : picked.lines.length === 1 && !picked.cards.length
            ? "Double-click the line to label it. Delete removes it"
            : "Drag from a clue or a card's edge to draw a line"}
      </div>
    </div>
  );
}

/** An edit of a card, as it is now. */
export const changeCard = <Of,>(old: Card<Of>, next: Partial<Card<Of>>): BoardCommand<Of> => ({ type: "EditCard", old, new: { ...old, ...next } });

interface BoxProps {
  id: number;
  kind: string;
  on: boolean;
  pos: Vec;
  width: number;
  height?: number;
  color?: string;
  onMeasure(id: number, m: Measure | null): void;
  children: ReactNode;
}

/** A card in its place; tells the board how big it came out, for its lines. */
function CardBox({ id, kind, on, pos, width, height, color, onMeasure, children }: BoxProps) {
  const el = useRef<HTMLDivElement>(null);
  const report = useRef(onMeasure);
  report.current = onMeasure;
  useLayoutEffect(() => report.current(id, measureCard(el.current!)));
  // Pictures load later.
  useEffect(() => {
    const watch = new ResizeObserver(() => el.current && report.current(id, measureCard(el.current)));
    watch.observe(el.current!);
    return () => {
      watch.disconnect();
      report.current(id, null);
    };
  }, [id]);
  return (
    <div ref={el} className={`board-card of-${kind}${on ? " on" : ""}`} data-card={id} style={{ left: pos[0], top: pos[1], width, height, ["--area-color" as string]: color }}>
      {children}
    </div>
  );
}
