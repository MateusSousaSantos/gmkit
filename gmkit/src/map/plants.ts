// The plant brush (design/plants.md): one stroke paints or erases grass slots and trees together.
import { SLOTS_PER_TILE, brushSlots, dabs, tileSlots, tuftType } from "./grass";
import type { LayerMirror, MapMirror } from "./mirror";
import { plantTrees, treeX, treeY, trunksIn } from "./trees";
import type { Command, LayerId, Plant, PlantChange, PlantTypeId, SlotCoord, TileCoord } from "./types";

export interface PlantBrush {
  /** The types mixed, never empty. Erasing removes the kinds among them: grass, trees or both. */
  mix: Plant[];
  /** Radius, tiles. */
  size: number;
  /** 0–1: the share of grass slots filled, and how close trees stand. */
  density: number;
}

export const samePlant = (a: Plant, b: Plant) => a.kind === b.kind && a.id === b.id;

/** Plants changed on one layer: shown at once, sent to Rust as one command, or put back if it refuses. */
export class PlantEdits {
  private grass = new Map<string, PlantChange<SlotCoord>>();
  private trees = new Map<string, PlantChange<TileCoord>>();

  constructor(
    private mirror: MapMirror,
    readonly layer: LayerId,
  ) {}

  setGrass(slot: SlotCoord, type: PlantTypeId) {
    if (record(this.grass, slot, this.mirror.getGrass(this.layer, slot), type)) this.mirror.setGrass(this.layer, slot, type);
  }

  setTree(cell: TileCoord, type: PlantTypeId) {
    if (record(this.trees, cell, this.mirror.getTree(this.layer, cell), type)) this.mirror.setTree(this.layer, cell, type);
  }

  clearTile(x: number, y: number) {
    for (const slot of tileSlots(x, y)) this.setGrass(slot, 0);
    this.setTree([x, y], 0);
  }

  /** Null when nothing changed. */
  command(): Command | null {
    if (!this.grass.size && !this.trees.size) return null;
    return { type: "PaintPlants", layer: this.layer, grass: [...this.grass.values()], trees: [...this.trees.values()] };
  }

  restore() {
    for (const c of this.grass.values()) this.mirror.setGrass(this.layer, c.pos, c.old);
    for (const c of this.trees.values()) this.mirror.setTree(this.layer, c.pos, c.old);
  }
}

/** Notes a change, keeping the first old type of each place; false if nothing changes. */
function record<P extends [number, number]>(changes: Map<string, PlantChange<P>>, pos: P, old: PlantTypeId, type: PlantTypeId) {
  if (old === type) return false;
  const key = `${pos[0]},${pos[1]}`;
  const change = changes.get(key);
  if (change) change.new = type;
  else changes.set(key, { pos, old, new: type });
  return true;
}

/** One press of the brush, from pointer down to up. `rooms`: the space each of the layer's tree types keeps. */
export class PlantStroke {
  readonly edits: PlantEdits;
  private grass: PlantTypeId[];
  private trees: PlantTypeId[];
  /** Cells already decided (map/trees.ts). */
  private tried = new Set<string>();
  private last: [number, number] | null = null;

  constructor(
    private mirror: MapMirror,
    private layer: LayerMirror,
    private brush: PlantBrush,
    private erase: boolean,
    private rooms: Map<PlantTypeId, number>,
  ) {
    this.edits = new PlantEdits(mirror, layer.id);
    const known = (kind: Plant["kind"], types: { id: PlantTypeId }[]) => brush.mix.filter((p) => p.kind === kind && types.some((t) => t.id === p.id)).map((p) => p.id);
    this.grass = known("grass", layer.grass_types);
    this.trees = known("tree", layer.tree_types);
  }

  get size() {
    return this.brush.size;
  }

  /** Brushes from the last point to this one. */
  moveTo(at: [number, number]) {
    for (const p of this.last ? dabs(this.last, at, this.size) : [at]) this.dab(p);
    this.last = at;
  }

  private dab(p: [number, number]) {
    const { edits, grass, trees, erase } = this;
    const { size, density } = this.brush;
    if (grass.length) for (const [i, j] of brushSlots(p, size, erase ? null : density)) edits.setGrass([i, j], erase ? 0 : tuftType(i, j, grass));
    if (!trees.length) return;
    if (erase) for (const cell of trunksIn(p, size)) edits.setTree(cell, 0);
    else plantTrees(p, size, density, trees, this.tried, this.rooms, (cell) => this.mirror.getTree(this.layer.id, cell), (cell, t) => edits.setTree(cell, t));
  }
}

/** The plant at a point (tiles): the nearest tree whose room covers it, else the nearest tuft within half a tile. */
export function plantAt(mirror: MapMirror, layer: LayerMirror, [px, py]: [number, number], rooms: Map<PlantTypeId, number>): Plant | null {
  const away = ([x, y]: TileCoord) => Math.hypot(treeX(x, y) / 32 - px, treeY(x, y) / 32 - py);
  const trees = trunksIn([px, py], Math.max(0, ...rooms.values()))
    .map((cell) => ({ id: mirror.getTree(layer, cell), d: away(cell) }))
    .filter((t) => t.id && t.d <= (rooms.get(t.id) ?? 0));
  if (trees.length) return { kind: "tree", id: trees.reduce((a, b) => (b.d < a.d ? b : a)).id };
  const [i, j] = [Math.floor(px * SLOTS_PER_TILE), Math.floor(py * SLOTS_PER_TILE)];
  let best: { id: PlantTypeId; d: number } | null = null;
  for (let y = -2; y <= 2; y++)
    for (let x = -2; x <= 2; x++) {
      const id = mirror.getGrass(layer, [i + x, j + y]);
      const d = Math.hypot(x, y);
      if (id && (!best || d < best.d)) best = { id, d };
    }
  return best && { kind: "grass", id: best.id };
}
