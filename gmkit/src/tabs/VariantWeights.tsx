import { useEffect, useState } from "react";
import { api, libraryImage } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { LayerId, LibraryEntry, Terrain } from "../map/types";
import { findVariantCells } from "../canvas/dualgrid";

/** Slider range per variant; library defaults above this widen it. */
const MAX_WEIGHT = 10;
/** On-screen size of a 32 px variant thumbnail. */
const THUMB = 48;

interface Props {
  mirror: MapMirror;
  layer: LayerId;
  terrain: Terrain;
  run(p: Promise<unknown>): void;
}

interface Sheet {
  url: string;
  width: number;
  height: number;
  /** Pixel origins of the non-empty cells, in the order weights index them. */
  cells: [number, number][];
  entry: LibraryEntry;
}

/**
 * This map's chance of each `_variants` tile of the selected terrain
 * (design/tile-variety.md, section C). Renders nothing without a variants sheet.
 */
export function VariantWeights({ mirror, layer, terrain: t, run }: Props) {
  const [sheet, setSheet] = useState<Sheet>();

  useEffect(() => {
    setSheet(undefined);
    if (!t.atlas) return;
    let url: string | undefined;
    let cancelled = false;
    void (async () => {
      const entry = (await api.library())[t.atlas!];
      if (!entry?.variants) return;
      const blob = await libraryImage(entry.variants);
      const bitmap = await createImageBitmap(blob);
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setSheet({ url, width: bitmap.width, height: bitmap.height, cells: findVariantCells(bitmap), entry });
    })().catch(() => {}); // no variants: nothing to show
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [t.atlas]);

  if (!sheet?.cells.length) return null;

  const defaults = sheet.cells.map((_, i) => sheet.entry.variant_weights?.[i] ?? 1);
  const weights = sheet.cells.map((_, i) => t.variant_weights?.[i] ?? defaults[i]);
  const total = weights.reduce((a, b) => a + b, 0);
  const max = Math.max(MAX_WEIGHT, ...defaults);
  const scale = THUMB / 32;

  const preview = (i: number, w: number) => {
    const next: number[] = weights.map((v, j) => (j === i ? w : v));
    // Keep at least one variant possible: Rust rejects all-zero weights.
    if (!next.some((v) => v > 0)) next[i] = 1;
    mirror.previewTerrain(layer, { ...t, variant_weights: next });
  };
  const commit = (variant_weights: number[] | null) =>
    run(api.apply({ type: "EditTerrain", layer, old: t, new: { ...t, variant_weights } }));
  const isDefault = t.variant_weights === null;

  return (
    <div className="variants">
      <div className="variants-head">
        <span className="tag">{t.name} variants</span>
        <button className="reset" disabled={isDefault} title="Use the tileset's default chances" onClick={() => commit(null)}>
          Reset
        </button>
      </div>
      <div className="variants-grid">
        {sheet.cells.map(([x, y], i) => (
          <label key={i} className="variant" title={`Variant ${i + 1}: weight ${weights[i]}`}>
            <span
              className="thumb"
              style={{
                width: THUMB,
                height: THUMB,
                backgroundImage: `url(${sheet.url})`,
                backgroundSize: `${sheet.width * scale}px ${sheet.height * scale}px`,
                backgroundPosition: `-${x * scale}px -${y * scale}px`,
                opacity: weights[i] === 0 ? 0.35 : 1,
              }}
            />
            {/* Moves preview live; release commits one undoable EditTerrain. */}
            <input
              type="range"
              min={0}
              max={max}
              value={weights[i]}
              onChange={(e) => preview(i, Number(e.target.value))}
              onPointerUp={() => commit(weights)}
              onKeyUp={() => commit(weights)}
            />
            <span className="chance">{total ? Math.round((weights[i] / total) * 100) : 0}%</span>
          </label>
        ))}
      </div>
    </div>
  );
}
