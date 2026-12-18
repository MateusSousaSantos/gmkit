import { useRef } from "react";
import { Moon, Sun } from "lucide-react";

/** Sky curve keys: hour, sun color + level, sky color + level; linear between (design/map-settings.md). */
const SKY: [number, number, number, number, number][] = [
  [0, 0xa8b8ff, 0.2, 0x3a4878, 0.2],
  [5, 0xa8b8ff, 0.05, 0x4a5890, 0.22],
  [6, 0xff9a60, 0.25, 0x6a70a8, 0.35],
  [8, 0xffe2b8, 0.5, 0xa8b4d8, 0.4],
  [12, 0xffffff, 0.55, 0xc8d4f0, 0.45],
  [16, 0xffe2b8, 0.5, 0xa8b4d8, 0.4],
  [18, 0xff9a60, 0.25, 0x7a6aa0, 0.35],
  [19, 0xa8b8ff, 0.05, 0x4a5890, 0.22],
  [24, 0xa8b8ff, 0.2, 0x3a4878, 0.2],
];

const MARKERS: [number, string][] = [
  [0, "Midnight"],
  [6, "Dawn"],
  [12, "Noon"],
  [18, "Dusk"],
  [24, "Midnight"],
];

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

const mix = (c0: number, c1: number, f: number) => {
  const [a, b] = [rgb(c0), rgb(c1)];
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return (c[0] << 16) | (c[1] << 8) | c[2];
};
const level = (l0: number, l1: number, f: number) => Math.round((l0 + (l1 - l0) * f) * 100) / 100;

/** Sun and sky color and level for an hour of the day. */
export function skyAt(time: number): { sun: number; sun_level: number; ambient: number; ambient_level: number } {
  const i = Math.max(1, SKY.findIndex(([h]) => h >= time));
  const [h0, s0, sl0, a0, al0] = SKY[i - 1];
  const [h1, s1, sl1, a1, al1] = SKY[i];
  const f = h1 > h0 ? Math.min(1, Math.max(0, (time - h0) / (h1 - h0))) : 0;
  return { sun: mix(s0, s1, f), sun_level: level(sl0, sl1, f), ambient: mix(a0, a1, f), ambient_level: level(al0, al1, f) };
}

/** Moon from dusk to dawn. */
export const isNight = (time: number) => time < 6 || time >= 18;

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
  const night = isNight(time);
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
          // What lit ground looks like then: sky + sun.
          const sky = skyAt((t0 + t1) / 2);
          const lit = rgb(sky.ambient).map((v, k) => v * sky.ambient_level + rgb(sky.sun)[k] * sky.sun_level);
          const [r, g, b] = lit.map((v) => Math.min(255, Math.round(40 + v * 0.85)));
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
