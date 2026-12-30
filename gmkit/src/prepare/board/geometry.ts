// Where cards sit and how lines run between them (design/board.md).

export type Vec = [number, number];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A card as drawn: its size, and its rows from its top left corner; px at zoom 1. */
export interface Measure {
  w: number;
  h: number;
  /** By `data-row`; a point's title row is `head`. */
  rows: Record<string, Box>;
}

/** Where a line can leave a card, and which way. */
interface Anchor {
  at: Vec;
  dir: Vec;
}

export function measureCard(el: HTMLElement): Measure {
  const r = el.getBoundingClientRect();
  const zoom = r.width / el.offsetWidth || 1;
  // Half px: the same at every zoom.
  const px = (v: number) => Math.round((v / zoom) * 2) / 2;
  const rows: Measure["rows"] = {};
  for (const row of el.querySelectorAll<HTMLElement>("[data-row]")) {
    const b = row.getBoundingClientRect();
    rows[row.dataset.row!] = { x: px(b.left - r.left), y: px(b.top - r.top), w: px(b.width), h: px(b.height) };
  }
  return { w: el.offsetWidth, h: el.offsetHeight, rows };
}

export const sameMeasure = (a: Measure | undefined, b: Measure) => JSON.stringify(a) === JSON.stringify(b);

/** Lines leave a row at its ends; a card at the middle of its sides, a tall point beside its title. */
export function anchors(pos: Vec, m: Measure, row: string | null): Anchor[] {
  const part = row === null ? undefined : m.rows[row];
  const side = part ?? m.rows.head ?? { x: 0, y: 0, w: m.w, h: m.h };
  const y = pos[1] + side.y + side.h / 2;
  const ends: Anchor[] = [
    { at: [pos[0] + side.x, y], dir: [-1, 0] },
    { at: [pos[0] + side.x + side.w, y], dir: [1, 0] },
  ];
  if (part) return ends;
  return [...ends, { at: [pos[0] + m.w / 2, pos[1]], dir: [0, -1] }, { at: [pos[0] + m.w / 2, pos[1] + m.h], dir: [0, 1] }];
}

/** Added to a way that starts or ends by turning around, px. */
const TURN = 300;

/** The shortest way between two ends, as the points of a curve. */
export function route(from: Anchor[], to: Anchor[]): [Vec, Vec, Vec, Vec] {
  let best = Infinity;
  let pair = [from[0], to[0]];
  for (const a of from) {
    for (const b of to) {
      const [dx, dy] = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
      const away = (dir: Vec, s: number) => (dir[0] * dx * s + dir[1] * dy * s < 0 ? TURN : 0);
      const cost = Math.hypot(dx, dy) + away(a.dir, 1) + away(b.dir, -1);
      if (cost < best) [best, pair] = [cost, [a, b]];
    }
  }
  const [a, b] = pair;
  const bend = Math.min(200, Math.max(30, Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]) * 0.4));
  const out = (p: Anchor): Vec => [p.at[0] + p.dir[0] * bend, p.at[1] + p.dir[1] * bend];
  return [a.at, out(a), out(b), b.at];
}

export const curve = ([a, b, c, d]: Vec[]) => `M${a}C${b} ${c} ${d}`;
/** The middle of the curve, where its label goes. */
export const middle = ([a, b, c, d]: Vec[]): Vec => [(a[0] + 3 * b[0] + 3 * c[0] + d[0]) / 8, (a[1] + 3 * b[1] + 3 * c[1] + d[1]) / 8];

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const contains = (a: Box, b: Box) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
/** Whether the middle of `b` is in `a`. */
export const holds = (a: Box, b: Box) => contains(a, { x: b.x + b.w / 2, y: b.y + b.h / 2, w: 0, h: 0 });

/** The box around all of them. */
export function around(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}
