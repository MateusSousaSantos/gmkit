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

/** Name of that part of the day, shown beside the time. */
export function partOfDay(t: number) {
  if (t < 5 || t >= 19) return "Night";
  if (t < 7) return "Dawn";
  if (t < 11) return "Morning";
  if (t < 13) return "Noon";
  if (t < 17) return "Afternoon";
  return "Dusk";
}

/** What lit ground looks like at an hour: sky + sun, lifted a little so night still reads. */
function litColor(t: number) {
  const sky = skyAt(t);
  const sun = rgb(sky.sun);
  const [r, g, b] = rgb(sky.ambient).map((v, k) => Math.min(255, Math.round(40 + (v * sky.ambient_level + sun[k] * sky.sun_level) * 0.85)));
  return `rgb(${r} ${g} ${b})`;
}

// Geometry: a rounded bar, 0:00 at the left, 24:00 at the right.
const W = 340;
const PAD = 14; // room for the thumb at both ends
const TRACK = W - 2 * PAD;
const BAR_Y = 6;
const BAR_H = 20;
const xAt = (t: number) => PAD + (t / 24) * TRACK;
const GRADIENT = Array.from({ length: 49 }, (_, i) => i / 2);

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

/** 24 h time-of-day bar (design/map-settings.md, Time of day). */
export function TimeBar({ time, onPreview, onCommit }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const timeAt = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    return snap(Math.min(24, Math.max(0, ((x - PAD) / TRACK) * 24)));
  };

  const step = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    onPreview(Math.min(24, Math.max(0, time + d * (e.shiftKey ? 1 : 0.25))));
  };

  const night = isNight(time);
  return (
    <div className="time-bar">
      <div className="time-readout">
        <span className="clock">{formatTime(time)}</span>
        <span className="part">{partOfDay(time)}</span>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} 46`}
        role="slider"
        tabIndex={0}
        aria-label="Time of day"
        aria-valuemin={0}
        aria-valuemax={24}
        aria-valuenow={time}
        aria-valuetext={`${formatTime(time)}, ${partOfDay(time)}`}
        onKeyDown={step}
        onKeyUp={(e) => e.key.startsWith("Arrow") && onCommit(time)}
      >
        <defs>
          <linearGradient id="time-bar-sky" x1="0" x2="1">
            {GRADIENT.map((t) => (
              <stop key={t} offset={t / 24} stopColor={litColor(t)} />
            ))}
          </linearGradient>
        </defs>
        {/* The whole bar is the drag target. */}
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
          <rect className="hit" x={0} y={0} width={W} height={BAR_Y * 2 + BAR_H} />
          <rect x={PAD} y={BAR_Y} width={TRACK} height={BAR_H} rx={BAR_H / 2} fill="url(#time-bar-sky)" />
          {MARKERS.slice(1, -1).map(([h]) => (
            <line key={h} className="tick" x1={xAt(h)} y1={BAR_Y} x2={xAt(h)} y2={BAR_Y + BAR_H} />
          ))}
        </g>

        {MARKERS.map(([h, name], i) => {
          const label = h === 0 ? "0" : h === 24 ? "24" : name;
          const anchor = h === 0 ? "start" : h === 24 ? "end" : "middle";
          return (
            <text
              key={i}
              className={`marker${time === h ? " on" : ""}`}
              x={h === 0 ? PAD - 4 : h === 24 ? W - PAD + 4 : xAt(h)}
              y={44}
              textAnchor={anchor}
              onClick={() => onCommit(h)}
            >
              {label}
            </text>
          );
        })}

        <g className="thumb" transform={`translate(${xAt(time)} ${BAR_Y + BAR_H / 2})`} pointerEvents="none">
          <circle r={12} />
          {night ? <Moon x={-7} y={-7} size={14} /> : <Sun x={-7} y={-7} size={14} />}
        </g>
      </svg>
    </div>
  );
}
