import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";

/** Narrowest card (one grid column) and the gap between cards, px. */
const COLUMN = 160;
const GAP = 20;
/** Card border, px; used to balance the columns (the name sits on the picture). */
const BORDER = 2;

export interface GalleryItem {
  key: string;
  /** Picture height / width. */
  aspect: number;
  /** Columns it takes. */
  span: number;
  card: ReactNode;
}

/**
 * Masonry with spans (design/home.md): each card takes the spot (run of columns) that sits highest, leftmost
 * on ties, so the first ones stay near the top left.
 */
export function Gallery({ items }: { items: GalleryItem[] }) {
  const [width, setWidth] = useState(0);
  const board = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = board.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  const count = Math.max(1, Math.floor((width + GAP) / (COLUMN + GAP)));
  const column = (width - GAP * (count - 1)) / count;
  const heights = new Array<number>(count).fill(0);
  const slots = items.map(({ key, aspect, span: wanted, card }) => {
    const span = Math.min(wanted, count);
    let best = 0;
    let top = Infinity;
    for (let c = 0; c + span <= count; c++) {
      const t = Math.max(...heights.slice(c, c + span));
      if (t < top) [best, top] = [c, t];
    }
    const w = span * column + (span - 1) * GAP;
    heights.fill(top + w * aspect + BORDER + GAP, best, best + span);
    return (
      <div className="gallery-slot" key={key} style={{ left: best * (column + GAP), top, width: w }}>
        {card}
      </div>
    );
  });

  return (
    <div className="gallery">
      <div className="gallery-board" ref={board} style={{ height: Math.max(0, Math.max(...heights) - GAP) }}>
        {width > 0 && slots}
      </div>
    </div>
  );
}

interface CardProps {
  name: string;
  /** Picture height / width. */
  aspect: number;
  /** Shown over the picture on hover. */
  note: string;
  /** The picture. */
  children: ReactNode;
  onOpen(): void;
  onRename(name: string): void;
  onDelete(): void;
}

/** A picture with its name on it, and a ⋯ menu to rename or delete what it stands for. */
export function GalleryCard({ name: current, aspect, note, children, onOpen, onRename, onDelete }: CardProps) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(current);

  // The menu closes on any click elsewhere.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const commit = () => {
    setRenaming(false);
    if (name.trim() && name.trim() !== current) onRename(name.trim());
    else setName(current);
  };

  return (
    <div className="map-card" onClick={() => !renaming && onOpen()}>
      <div className="map-title-row">
        {renaming ? (
          <input
            autoFocus
            value={name}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setName(current);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <span className="map-title" title={current}>
            {current}
          </span>
        )}
      </div>
      {/* The frame holds the picture plus what floats on it; the menu may hang past its bottom. */}
      <div className="map-frame">
        <div className="map-picture" style={{ aspectRatio: 1 / aspect }}>
          {children}
          <span className="map-saved">{note}</span>
        </div>
        <button
          className={`icon map-menu-button ${menu ? "open" : ""}`}
          title="More"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setMenu(!menu);
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        {menu && (
          <div className="map-menu" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => {
                setMenu(false);
                setRenaming(true);
              }}
            >
              <Pencil size={14} />
              <span>Rename</span>
            </button>
            <button
              className="danger"
              onClick={() => {
                setMenu(false);
                onDelete();
              }}
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
