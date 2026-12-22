import { useRef } from "react";

interface Props {
  /** Degrees clockwise from up the map: where things blow to. */
  dir: number;
  onPreview(dir: number): void;
  onCommit(dir: number): void;
}

const R = 26;
const DIRECTIONS = ["up", "up-right", "right", "down-right", "down", "down-left", "left", "up-left"];
const wrap = (d: number) => ((d % 360) + 360) % 360;

/** Wind direction (design/weather.md): drag the arrow; 15° steps, Shift free; arrow keys turn it. */
export function WindDial({ dir, onPreview, onCommit }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const latest = useRef(dir);
  latest.current = dir;
  const aim = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
    const raw = wrap((Math.atan2(x, -y) * 180) / Math.PI);
    const step = e.shiftKey ? 1 : 15;
    onPreview((latest.current = wrap(Math.round(raw / step) * step)));
  };
  const a = (dir * Math.PI) / 180;
  const [dx, dy] = [Math.sin(a), -Math.cos(a)];
  const tip = [R + dx * (R - 6), R + dy * (R - 6)];
  const tail = [R - dx * (R - 10), R - dy * (R - 10)];
  // Arrow head: two short strokes back from the tip.
  const head = (s: number) => {
    const b = a + Math.PI + s * 0.5;
    return `M${tip[0]},${tip[1]} l${Math.sin(b) * 7},${-Math.cos(b) * 7}`;
  };
  return (
    <div className="wind-dial">
      <svg
        ref={svg}
        width={2 * R}
        height={2 * R}
        tabIndex={0}
        role="slider"
        aria-label="Wind direction"
        aria-valuenow={Math.round(dir)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          aim(e);
        }}
        onPointerMove={(e) => e.buttons & 1 && aim(e)}
        onPointerUp={() => onCommit(latest.current)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const step = (e.shiftKey ? 1 : 15) * (e.key === "ArrowRight" ? 1 : -1);
          onCommit(wrap(Math.round((dir + step) / Math.abs(step)) * Math.abs(step)));
        }}
      >
        <circle cx={R} cy={R} r={R - 1} className="disc" />
        <path d={`M${tail[0]},${tail[1]} L${tip[0]},${tip[1]} ${head(1)} ${head(-1)}`} className="arrow" />
      </svg>
      <span className="note">Blows {DIRECTIONS[Math.round(dir / 45) % 8]}</span>
    </div>
  );
}
