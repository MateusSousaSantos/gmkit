import { useRef } from "react";

interface Props {
  /** Degrees clockwise, 0–360. */
  north: number;
  /** While dragging or stepping: preview only. */
  onPreview(north: number): void;
  /** On release: one undoable edit. */
  onCommit(north: number): void;
}

const R = 16;

/** Compass dial that turns the sun's path (design/map-settings.md). Snaps to 15°; Shift drags freely. */
export function NorthDial({ north, onPreview, onCommit }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const northAt = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const x = e.clientX - (box.left + box.width / 2);
    const y = e.clientY - (box.top + box.height / 2);
    const deg = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    return e.shiftKey ? Math.round(deg) : (Math.round(deg / 15) * 15) % 360;
  };

  const step = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    onPreview((north + d * (e.shiftKey ? 1 : 15) + 360) % 360);
  };

  return (
    <svg
      ref={svg}
      className="north-dial"
      viewBox={`${-R - 2} ${-R - 2} ${2 * R + 4} ${2 * R + 4}`}
      role="slider"
      tabIndex={0}
      aria-label="North"
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={north}
      onKeyDown={step}
      onKeyUp={(e) => e.key.startsWith("Arrow") && onCommit(north)}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        onPreview(northAt(e));
      }}
      onPointerMove={(e) => dragging.current && onPreview(northAt(e))}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        dragging.current = false;
        onCommit(northAt(e));
      }}
    >
      <circle r={R} />
      <g transform={`rotate(${north})`}>
        <path className="needle" d={`M0 ${-R + 3} L4 0 L-4 0 Z`} />
        <path className="tail" d={`M0 ${R - 3} L4 0 L-4 0 Z`} />
      </g>
    </svg>
  );
}
