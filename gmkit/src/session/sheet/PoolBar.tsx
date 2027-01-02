import { useState } from "react";
import type { Pool } from "../../map/types";

const GOLD = "#bd8f50";
const SYMBOL = {
  PV: "M12 21C5 15 2 12 2 8a5 5 0 0110-2 5 5 0 0110 2c0 4-3 7-10 13z",
  PD: "M12 0C13 8 16 11 24 12 16 13 13 16 12 24 11 16 8 13 0 12 8 11 11 8 12 0z",
};
export type PoolName = keyof typeof SYMBOL;

export const PoolSymbol = ({ name, size = 12 }: { name: PoolName; size?: number }) => (
  <svg className="pool-symbol" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={name}>
    <path d={SYMBOL[name]} fill={GOLD} />
  </svg>
);

/** The box's torn outline, in parts of its width and height. */
const TORN = [
  [0, 0.06],
  [0.3, 0],
  [0.62, 0.05],
  [1, 0.01],
  [0.97, 0.4],
  [1, 0.72],
  [0.96, 1],
  [0.6, 0.96],
  [0.28, 1],
  [0.02, 0.95],
  [0.04, 0.55],
];

/** On a sheet, and on a card of the board: height, where the diamonds start, the room they have, and how far apart they are at most. */
const SIZES = {
  big: { h: 46, x0: 142, room: 316, step: 15.5, k: 1, line: 1.2 },
  small: { h: 36, x0: 106, room: 192, step: 10.8, k: 0.75, line: 1 },
};

/** "15" sets it, "-6" or "+4" changes it, "15/30" also sets the most there can be. */
export function typed(text: string, { now, max }: Pool): Pool | null {
  const m = /^\s*([+\-–−]?)\s*(\d+)\s*(?:\/\s*(\d+))?\s*$/.exec(text);
  if (!m) return null;
  const top = m[3] === undefined ? max : Number(m[3]);
  const n = Number(m[2]);
  const next = m[1] === "" ? n : m[1] === "+" ? now + n : now - n;
  return { now: Math.max(0, Math.min(top, next)), max: top };
}

/** PV or PD as on the official sheet: symbol, name, number in a torn gold box, and two staggered rows of diamonds (design/sheets.md, PV and PD). */
export function PoolBar({ name, pool, size, onChange }: { name: PoolName; pool: Pool; size: keyof typeof SIZES; onChange(pool: Pool): void }) {
  const [writing, setWriting] = useState(false);
  const { now, max } = pool;
  const { h, x0, room, step: most, k, line } = SIZES[size];
  const step = Math.min(most, room / (Math.ceil(max / 2) + 0.5));
  const r = step * 0.4;
  const w = x0 + Math.min(room, (Math.ceil(max / 2) + 0.5) * step) + 2;
  const box = { x: 78 * k, w: 50 * k, h: 36 * k };
  const top = (h - box.h) / 2;
  const font = 30 * k;
  const set = (n: number) => onChange({ now: Math.max(0, Math.min(max, n)), max });

  return (
    // It lies on the board's cards, where a press would start a drag.
    <div className={`pool ${size}`} data-control style={{ height: h }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <g className="pool-label">
          <path d={SYMBOL[name]} fill={GOLD} transform={`translate(0 ${h / 2 - 9 * k}) scale(${0.75 * k})`} />
          <text x={24 * k} y={h / 2 + font * 0.35} fontSize={font} fill="#fff">
            {name}
          </text>
        </g>
        <g className="pool-number" onClick={() => setWriting(true)}>
          <title>{`${now} of ${max}. Click to type: 15 sets it, -6 or +4 changes it, 15/30 also sets the maximum`}</title>
          <polygon points={TORN.map(([a, b]) => `${box.x + a * box.w},${top + b * box.h}`).join(" ")} fill={GOLD} />
          <text x={box.x + box.w / 2} y={h / 2 + font * 0.36} textAnchor="middle" fontSize={now > 99 ? font * 0.8 : font * 1.05} fill="#15120c">
            {now}
          </text>
        </g>
        {Array.from({ length: max }, (_, i) => {
          const low = i % 2;
          const x = x0 + Math.floor(i / 2) * step + (low * step) / 2 + r;
          const y = h / 2 + (low ? 1 : -1) * r * 1.02;
          const left = i < now;
          return (
            <path
              key={i}
              className="pool-point"
              d={`M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}z`}
              // Clicking the last one left takes it off.
              onClick={() => set(i + 1 === now ? i : i + 1)}
              fill={left ? "#fff" : "transparent"}
              stroke={left ? "none" : "#5b5f69"}
              strokeWidth={line}
            />
          );
        })}
      </svg>
      <span className="pool-steps" style={{ width: 74 * k }}>
        <button title={`Lose 1 ${name}`} onClick={() => set(now - 1)}>
          −
        </button>
        <button title={`Recover 1 ${name}`} onClick={() => set(now + 1)}>
          +
        </button>
      </span>
      {writing && (
        <input
          autoFocus
          className="pool-input"
          aria-label={`${name} now, and the maximum after a slash`}
          style={{ left: box.x, top, height: box.h, width: box.w * 1.7, fontSize: 15 * Math.max(k, 0.8) }}
          defaultValue={`${now}/${max}`}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            setWriting(false);
            const next = typed(e.target.value, pool);
            if (next && (next.now !== now || next.max !== max)) onChange(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.value = "";
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      )}
    </div>
  );
}
