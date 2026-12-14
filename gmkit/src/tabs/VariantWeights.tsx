import { useEffect, useRef, useState } from "react";
import { Shuffle, X } from "lucide-react";
import { api, libraryImage } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { LayerId, LibraryEntry, Terrain } from "../map/types";
import { cumulativeWeights, findVariantCells, hash2 } from "../canvas/dualgrid";

/** Slider range per variant; library defaults above this widen it. */
const MAX_WEIGHT = 10;
/** On-screen size of a 32 px variant thumbnail. */
const THUMB = 48;
/** Preview patch size in tiles. */
const PREVIEW_W = 12;
const PREVIEW_H = 6;

interface Props {
  mirror: MapMirror;
  layer: LayerId;
  terrain: Terrain;
  run(p: Promise<unknown>): void;
}

interface Sheet {
  bitmap: ImageBitmap;
  url: string;
  /** Pixel origins of the non-empty cells, in the order weights index them. */
  cells: [number, number][];
  entry: LibraryEntry;
}

/** The terrain's `_variants` sheet, or undefined while loading or when it has none. */
function useVariantSheet(atlas: Terrain["atlas"]) {
  const [sheet, setSheet] = useState<Sheet>();
  useEffect(() => {
    setSheet(undefined);
    if (!atlas) return;
    let url: string | undefined;
    let cancelled = false;
    void (async () => {
      const entry = (await api.library())[atlas];
      if (!entry?.variants) return;
      const blob = await libraryImage(entry.variants);
      const bitmap = await createImageBitmap(blob);
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setSheet({ bitmap, url, cells: findVariantCells(bitmap), entry });
    })().catch(() => {}); // no variants: nothing to show
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [atlas]);
  return sheet?.cells.length ? sheet : undefined;
}

/** Library defaults and this map's weights, one per variant. */
function weightsOf(sheet: Sheet, t: Terrain) {
  const defaults = sheet.cells.map((_, i) => sheet.entry.variant_weights?.[i] ?? 1);
  return { defaults, weights: sheet.cells.map((_, i) => t.variant_weights?.[i] ?? defaults[i]) };
}

/**
 * Labeled button that opens the selected terrain's variant chances in a modal,
 * with a preview patch below (design/tile-variety.md, section C). Renders nothing without a variants sheet.
 */
export function VariantsButton(props: Props) {
  const sheet = useVariantSheet(props.terrain.atlas);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!sheet) return null;
  return (
    <>
      <button className="icon variants-open" title={`${props.terrain.name} variant chances`} onClick={() => setOpen(true)}>
        <Shuffle size={16} />
        Variants
      </button>
      {open && (
        <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="dialog variants-dialog" role="dialog" aria-label="Variant chances">
            <header>
              <h1>{props.terrain.name} variants</h1>
              <button className="icon" title="Close (Esc)" onClick={() => setOpen(false)}>
                <X size={16} />
              </button>
            </header>
            <VariantWeights {...props} sheet={sheet} />
            <VariantPreview sheet={sheet} terrain={props.terrain} seed={props.mirror.settings.seed} />
          </div>
        </div>
      )}
    </>
  );
}

/** This map's chance of each `_variants` tile of the selected terrain: one slider per variant. */
function VariantWeights({ mirror, layer, terrain: t, run, sheet }: Props & { sheet: Sheet }) {
  const { defaults, weights } = weightsOf(sheet, t);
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
        <span className="tag">Chance of each variant</span>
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
                backgroundSize: `${sheet.bitmap.width * scale}px ${sheet.bitmap.height * scale}px`,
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

/** A patch of full tiles picked the way the map picks them (same hash, seed, weights and flip). */
function VariantPreview({ sheet, terrain, seed }: { sheet: Sheet; terrain: Terrain; seed: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { weights } = weightsOf(sheet, terrain);
  const key = weights.join(",");

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const cumulative = cumulativeWeights(sheet.cells.length, weights);
    const total = cumulative[cumulative.length - 1] ?? 0;
    ctx.clearRect(0, 0, PREVIEW_W * 32, PREVIEW_H * 32);
    for (let y = 0; y < PREVIEW_H; y++)
      for (let x = 0; x < PREVIEW_W; x++) {
        const h = hash2(x, y, seed);
        const i = total > 0 ? cumulative.findIndex((c) => h % total < c) : -1;
        if (i < 0) continue;
        const [sx, sy] = sheet.cells[i];
        const flip = sheet.entry.flip && ((h >>> 24) & 1) === 1;
        ctx.save();
        ctx.translate(x * 32 + (flip ? 32 : 0), y * 32);
        if (flip) ctx.scale(-1, 1);
        ctx.drawImage(sheet.bitmap, sx, sy, 32, 32, 0, 0, 32, 32);
        ctx.restore();
      }
  }, [sheet, key, seed]);

  return (
    <div className="variants-preview">
      <span className="tag">Preview</span>
      <canvas ref={canvas} width={PREVIEW_W * 32} height={PREVIEW_H * 32} />
    </div>
  );
}
