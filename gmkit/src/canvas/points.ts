// Markers of points of interest (design/prepare.md): a numbered badge per point, the same size at every zoom,
// above everything on the map. A bare point's badge is centered on it, a prop's sits at its top right corner.
// Badges are drawn with canvas 2D: the map renderer has no antialiasing (pixel art), so its curves come out jagged.
import { CanvasSource, Container, Sprite, Texture } from "pixi.js";
import type { MapObject, ObjectId } from "../map/types";

/** `full` in modes that work on points; `small` (just the number) where they are only there to be seen. */
export type PointStyle = "full" | "small";

interface Badge {
  root: Sprite;
  /** What it was drawn as. */
  look: string;
  size: [number, number];
}

const HEIGHT = { full: 24, small: 18 };
const FONT = { full: 14, small: 11 };
/** From a prop's corner, past its scale handle, px. */
const OFF_CORNER = 6;

export class PointMarkers {
  readonly container = new Container();
  /** A point being dragged in; its object has id -1. */
  ghost: MapObject | null = null;
  style: PointStyle = "small";
  selected: ObjectId | null = null;
  private badges = new Map<ObjectId, Badge>();
  /** Device pixels per screen px, as the renderer was made with: badges are drawn and placed on whole ones. */
  private readonly dpr = devicePixelRatio;

  /** `anchor`: where an object's badge goes, screen px, and whether that is a corner or its center. */
  update(objects: MapObject[], anchor: (o: MapObject) => { x: number; y: number; corner: boolean }) {
    const shown = objects.filter((o) => o.point);
    if (this.ghost?.point) shown.push(this.ghost);
    const ids = new Set(shown.map((o) => o.id));
    for (const [id, b] of this.badges) {
      if (ids.has(id)) continue;
      b.root.destroy({ texture: true, textureSource: true });
      this.badges.delete(id);
    }
    for (const o of shown) {
      const b = this.badge(o);
      const { x, y, corner } = anchor(o);
      const [w, h] = b.size;
      const snap = (v: number) => Math.round(v * this.dpr) / this.dpr;
      b.root.position.set(snap(corner ? x + OFF_CORNER : x - w / 2), snap(corner ? y - OFF_CORNER - h : y - h / 2));
    }
  }

  /** The topmost badge under a screen point. */
  at(sx: number, sy: number): ObjectId | null {
    for (const [id, b] of [...this.badges].reverse()) {
      const [x, y] = [sx - b.root.x, sy - b.root.y];
      if (id !== -1 && x >= 0 && y >= 0 && x <= b.size[0] && y <= b.size[1]) return id;
    }
    return null;
  }

  private badge(o: MapObject): Badge {
    let b = this.badges.get(o.id);
    if (!b) {
      const root = new Sprite();
      this.container.addChild(root);
      this.badges.set(o.id, (b = { root, look: "", size: [0, 0] }));
    }
    const on = o.id === this.selected || o.id === -1;
    // A new point has no number until Rust gives it one.
    const label = o.point!.number ? String(o.point!.number) : "+";
    const look = `${label}|${on}|${this.style}`;
    if (b.look === look) return b;
    b.look = look;
    const [texture, size] = drawBadge(label, on, this.style, this.dpr);
    if (b.root.texture !== Texture.EMPTY) b.root.texture.destroy(true);
    b.root.texture = texture;
    b.size = size;
    return b;
  }

  destroy() {
    this.container.destroy({ children: true, texture: true, textureSource: true });
    this.badges.clear();
  }
}

/** A badge as a texture with smooth edges, and its size in screen px. */
function drawBadge(label: string, on: boolean, style: PointStyle, dpr: number): [Texture, [number, number]] {
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d")!;
  const full = style === "full";
  const font = `700 ${FONT[style]}px Inter, system-ui, sans-serif`;
  c.font = font;
  const h = HEIGHT[style];
  const textWidth = c.measureText(label).width;
  const left = full ? 25 : 6;
  const w = Math.max(h, Math.ceil(left + textWidth + (full ? 9 : 6)));
  canvas.width = Math.ceil(w * dpr);
  canvas.height = Math.ceil(h * dpr);
  c.scale(dpr, dpr);
  c.font = font; // resizing the canvas reset it

  const line = full ? 2 : 1.5;
  c.beginPath();
  c.roundRect(line / 2, line / 2, w - line, h - line, (h - line) / 2);
  c.fillStyle = on ? "#24406f" : "#000";
  c.fill();
  c.strokeStyle = on ? "#8ab4ff" : "#fff";
  c.lineWidth = line;
  c.stroke();
  if (full) {
    // The magnifying glass.
    c.beginPath();
    c.arc(14, h / 2 - 1, 4.5, 0, Math.PI * 2);
    c.moveTo(17.3, h / 2 + 2.3);
    c.lineTo(20.5, h / 2 + 5.5);
    c.strokeStyle = "#fff";
    c.lineWidth = 1.75;
    c.lineCap = "round";
    c.stroke();
  }
  // Centered on the digits' own height, not on the font's line.
  const m = c.measureText(label);
  c.fillStyle = "#fff";
  c.fillText(label, full ? left : (w - textWidth) / 2, (h + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  return [new Texture({ source: new CanvasSource({ resource: canvas, resolution: dpr, scaleMode: "linear" }) }), [w, h]];
}
