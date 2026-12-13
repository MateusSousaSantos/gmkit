import { useRef } from "react";
import { Moon, Sun } from "lucide-react";

/** Sky curve keys: hour, ambient color, ambient level; linear between (design/map-settings.md). */
const SKY: [number, number, number][] = [
  [0, 0x5a6aa8, 0.25],
  [5, 0x6878b8, 0.3],
  [6, 0xffa070, 0.55],
  [8, 0xfff0d8, 0.9],
  [10, 0xffffff, 1],
  [14, 0xffffff, 1],
  [16, 0xfff0d8, 0.9],
  [18, 0xffb88a, 0.6],
  [19.5, 0x8a78b0, 0.4],
  [24, 0x5a6aa8, 0.25],
];

const MARKERS: [number, string][] = [
  [0, "Midnight"],
  [6, "Dawn"],
  [12, "Noon"],
  [18, "Dusk"],
  [24, "Midnight"],
];

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** Ambient color and level for an hour of the day. */
export function skyAt(time: number): { ambient: number; ambient_level: number } {
  const i = Math.max(1, SKY.findIndex(([h]) => h >= time));
  const [h0, c0, l0] = SKY[i - 1];
  const [h1, c1, l1] = SKY[i];
  const f = h1 > h0 ? Math.min(1, Math.max(0, (time - h0) / (h1 - h0))) : 0;
  const [a, b] = [rgb(c0), rgb(c1)];
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return { ambient: (c[0] << 16) | (c[1] << 8) | c[2], ambient_level: Math.round((l0 + (l1 - l0) * f) * 100) / 100 };
}

export const formatTime = (t: number) => {
  const m = Math.round(t * 60) % (24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

// Geometry: a half circle, midnight at both ends, noon on top.
const W = 300;
const CX = W / 2;
const CY = 128;
const R = 104;
const angle = (t: number) => Math.PI - (t / 24) * Math.PI;
const at = (t: number, r = R) => [CX + r * Math.cos(angle(t)), CY - r * Math.sin(angle(t))];
const SEGMENTS = 48;

/** Snaps to 15 min, and to a marker within 30 min. */
function snap(t: number) {
  const m = MARKERS.find(([h]) => Math.abs(h - t) <= 0.5);
  return m ? m[0] : Math.round(t * 4) / 4;
}

interface Props {
  time: number;
  /** While dragging or stepping: preview only. */
  onPreview(time: number): void;
  /** On release, or a marker click: one undoable edit. */
  onCommit(time: number): void;
}

/** Half-circle time-of-day slider (design/map-settings.md, Time of day). */
export function TimeArc({ time, onPreview, onCommit }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const timeAt = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W - CX;
    const y = CY - ((e.clientY - box.top) / box.width) * W;
    // Below the center line counts as the nearest end.
    const a = y < 0 ? (x < 0 ? Math.PI : 0) : Math.atan2(y, x);
    return snap(((Math.PI - a) / Math.PI) * 24);
  };

  const step = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    onPreview(Math.min(24, Math.max(0, time + d * (e.shiftKey ? 1 : 0.25))));
  };

  const [tx, ty] = at(time);
  const night = skyAt(time).ambient_level < 0.5;
  return (
    <svg
      ref={svg}
      className="time-arc"
      viewBox={`0 0 ${W} ${CY + 24}`}
      role="slider"
      tabIndex={0}
      aria-label="Time of day"
      aria-valuemin={0}
      aria-valuemax={24}
      aria-valuenow={time}
      aria-valuetext={formatTime(time)}
      onKeyDown={step}
      onKeyUp={(e) => e.key.startsWith("Arrow") && onCommit(time)}
    >
      {/* The arc painted with the sky curve; also the drag target. */}
      <g
        className="track"
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          onPreview(timeAt(e));
        }}
        onPointerMove={(e) => dragging.current && onPreview(timeAt(e))}
        onPointerUp={(e) => {
          if (!dragging.current) return;
          dragging.current = false;
          onCommit(timeAt(e));
        }}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const [t0, t1] = [(i * 24) / SEGMENTS, ((i + 1) * 24) / SEGMENTS];
          const { ambient, ambient_level } = skyAt((t0 + t1) / 2);
          const k = 0.3 + 0.7 * ambient_level;
          const [r, g, b] = rgb(ambient).map((v) => Math.round(v * k));
          const [x0, y0] = at(t0);
          const [x1, y1] = at(Math.min(24, t1 + 0.2)); // overlap hides seams
          return <path key={i} d={`M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}`} stroke={`rgb(${r} ${g} ${b})`} />;
        })}
        <path className="hit" d={`M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY}`} />
      </g>

      {MARKERS.map(([h, name], i) => {
        const [x0, y0] = at(h, R - 14);
        const [x1, y1] = at(h, R - 8);
        // Labels sit inside the arc, ends just above the center line.
        const [lx, ly] = h === 0 || h === 24 ? [h ? CX + R - 2 : CX - R + 2, CY + 18] : at(h, R - 26);
        return (
          <g key={i} className={`marker${time === h ? " on" : ""}`} onClick={() => onCommit(h)}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} />
            <text x={lx} y={ly} textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"} dominantBaseline="middle">
              {name}
            </text>
          </g>
        );
      })}

      <text className="clock" x={CX} y={CY - 8} textAnchor="middle">
        {formatTime(time)}
      </text>

      <g className="thumb" transform={`translate(${tx} ${ty})`} pointerEvents="none">
        <circle r={11} />
        {night ? <Moon x={-7} y={-7} size={14} /> : <Sun x={-7} y={-7} size={14} />}
      </g>
    </svg>
  );
}
