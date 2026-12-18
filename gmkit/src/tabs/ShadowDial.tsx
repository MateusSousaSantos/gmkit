import { useRef } from "react";
import { shadowOffset, sunAt } from "../canvas/sun";

interface Props {
  time: number;
  /** Degrees clockwise, 0–360: what aiming the shadow changes. */
  north: number;
  /** While dragging or stepping: preview only. */
  onPreview(north: number): void;
  /** On release: one undoable edit. */
  onCommit(north: number): void;
}

// Geometry: a top-down disc, a one-tile pillar in the middle, TILE px per tile.
const R = 46;
const TILE = 12;
const HALF = TILE / 2;
/** Longest shadow drawn, tiles, so it stays inside the disc; the readout gives the real length. */
const DRAWN = (R - 10) / TILE;
const DIRECTIONS = ["right", "down-right", "down", "down-left", "left", "up-left", "up", "up-right"];

const deg = (rad: number) => (rad * 180) / Math.PI;
const wrap = (d: number) => ((d % 360) + 360) % 360;

/** Shadow of a wall-high pillar at an hour: offset in tiles. */
const shadowAt = (time: number, north: number) => {
  const { dir, elevation } = sunAt({ time, north });
  return shadowOffset(dir, elevation, 1);
};

/** A shadow offset in dial pixels, shortened to fit the disc. */
const drawn = ([x, y]: [number, number]) => {
  const k = Math.min(1, DRAWN / Math.max(Math.hypot(x, y), 1e-6)) * TILE;
  return [x * k, y * k];
};

/** Convex hull, monotone chain. */
function convexHull(points: number[][]) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: number[][]) => {
    const out: number[][] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

/** Hours the current source (sun by day, moon by night) is up, to draw the shadow tip's trail. */
const trailHours = (time: number) => {
  const start = time >= 6 && time < 18 ? 6 : 18;
  return Array.from({ length: 25 }, (_, i) => (start + i / 2) % 24);
};

/** Where shadows fall, aimed by dragging (design/map-settings.md, Shadows). Snaps to 15°; Shift aims freely. */
export function ShadowDial({ time, north, onPreview, onCommit }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const [ox, oy] = shadowAt(time, north);
  const length = Math.hypot(ox, oy);
  // Screen angle the shadow points at, degrees (0 right, 90 down).
  const aim = wrap(deg(Math.atan2(oy, ox)));

  // Turns the path so the shadow at this hour points at `target`.
  const northFor = (target: number) => wrap(north + target - aim);

  const northAt = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const a = wrap(deg(Math.atan2(e.clientY - (box.top + box.height / 2), e.clientX - (box.left + box.width / 2))));
    return northFor(e.shiftKey ? Math.round(a) : Math.round(a / 15) * 15);
  };

  const step = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    onPreview(wrap(north + d * (e.shiftKey ? 1 : 15)));
  };

  // The pillar swept along its shadow: hull of the square and the square moved by the offset.
  const [sx, sy] = drawn([ox, oy]);
  const corners = [
    [-HALF, -HALF],
    [HALF, -HALF],
    [HALF, HALF],
    [-HALF, HALF],
  ];
  const hull = corners.flatMap(([x, y]) => [[x, y], [x + sx, y + sy]]);
  const shadow = convexHull(hull)
    .map((p) => p.join(","))
    .join(" ");
  const trail = trailHours(time)
    .map((t) => shadowAt(t, north))
    .map((o) => drawn(o).join(","))
    .join(" ");
  const knob = [Math.cos((aim * Math.PI) / 180) * (R - 6), Math.sin((aim * Math.PI) / 180) * (R - 6)];

  return (
    <div className="shadow-dial">
      <svg
        ref={svg}
        viewBox={`${-R - 2} ${-R - 2} ${2 * R + 4} ${2 * R + 4}`}
        role="slider"
        tabIndex={0}
        aria-label="Shadow direction"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(aim)}
        aria-valuetext={DIRECTIONS[Math.round(aim / 45) % 8]}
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
        <circle className="face" r={R} />
        <line className="cross" x1={-R} y1={0} x2={R} y2={0} />
        <line className="cross" x1={0} y1={-R} x2={0} y2={R} />
        <polyline className="trail" points={trail} />
        <polygon className="shadow" points={shadow} />
        <rect className="pillar" x={-HALF} y={-HALF} width={2 * HALF} height={2 * HALF} />
        <circle className="knob" cx={knob[0]} cy={knob[1]} r={5} />
      </svg>
      <div className="readout">
        <div>
          Shadows point <b>{DIRECTIONS[Math.round(aim / 45) % 8]}</b>
        </div>
        <div>{length.toFixed(1)} tiles long</div>
        <div className="hint">Drag to aim (Shift: free). Length follows the time.</div>
      </div>
    </div>
  );
}
