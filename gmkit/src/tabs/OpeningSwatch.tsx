import { useEffect, useRef } from "react";
import { api, libraryImage } from "../map/api";
import type { OpeningType } from "../map/types";
import { TILE_SIZE } from "../canvas/dualgrid";
import { framePlace, leaves } from "../canvas/openings";

interface Props {
  type: OpeningType;
  selected: boolean;
  onSelect(): void;
}

/** Canvas side, px: a tile and the room around it for an open leaf's thickness. */
const SIZE = 48;
const MARGIN = (SIZE - TILE_SIZE) / 2;

/** Panel button for a door or window type: its row of the sheet, doors standing open to show how they move. */
export function OpeningSwatch({ type, selected, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { atlas, color, motion } = type;

  useEffect(() => {
    let stale = false;
    const ctx = canvas.current!.getContext("2d")!;
    const draw = (sheet: ImageBitmap | null, row: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.imageSmoothingEnabled = false;
      const y = motion === "swing" || motion === "double" ? MARGIN : SIZE / 2;
      /** Column `col` of the sheet without its first `from` px, `at` px along from the origin. */
      const cell = (col: number, from: number, at: number) => {
        const w = TILE_SIZE - from;
        if (sheet) return ctx.drawImage(sheet, col * TILE_SIZE + from, row * TILE_SIZE, w, TILE_SIZE, at, -TILE_SIZE / 2, w, TILE_SIZE);
        ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
        ctx.fillRect(at, -3, w, 6);
      };
      const edge = { cell: [0, 0] as [number, number], side: "Top" as const };
      ctx.setTransform(1, 0, 0, 1, MARGIN + framePlace(edge).pos[0] * TILE_SIZE, y);
      cell(0, 0, -TILE_SIZE / 2);
      if (!sheet) return;
      const open = motion === "slide" ? 45 : 90;
      for (const l of leaves(edge, { ty: type.id, hinge_end: false, outward: false, open }, motion)) {
        ctx.setTransform(Math.cos(l.angle), Math.sin(l.angle), -Math.sin(l.angle), Math.cos(l.angle), MARGIN + l.hinge[0] * TILE_SIZE, y);
        cell(1, Math.round(l.hidden * TILE_SIZE), 0);
      }
    };
    draw(null, 0);
    if (atlas)
      Promise.all([libraryImage(atlas).then(createImageBitmap), api.library()])
        .then(([sheet, library]) => !stale && draw(sheet, library[atlas]?.row ?? 0))
        .catch(() => {}); // missing sheet: the color stays
    return () => {
      stale = true;
    };
  }, [type.id, atlas, color, motion]);

  return (
    <button className={`swatch opening-swatch ${selected ? "on" : ""}`} title={`${type.name}\nClick a wall to put it there (D)`} onClick={onSelect}>
      <canvas ref={canvas} width={SIZE} height={SIZE} />
    </button>
  );
}
