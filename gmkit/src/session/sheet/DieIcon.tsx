import { useState } from "react";
import { Menu } from "../../prepare/Menu";
import { DICE } from "../../map/types";
import type { Die } from "../../map/types";

const SHAPES: Record<Die, string> = {
  D4: "12,2 23,21 1,21",
  D6: "3,3 21,3 21,21 3,21",
  D8: "12,0 24,12 12,24 0,12",
  D10: "12,1 23,9 23,14 12,23 1,14 1,9",
  D12: "12,1 19,3.5 23,9.5 23,15 19,20.5 12,23 5,20.5 1,15 1,9.5 5,3.5",
  D20: "12,0 22.5,6 22.5,18 12,24 1.5,18 1.5,6",
};
export const sidesOf = (die: Die) => Number(die.slice(1));

/** A die by its shape, with its number inside (design/sheets.md, Dice). */
export function DieIcon({ die, size = 22, color, text = "#15171b" }: { die: Die; size?: number; color: string; text?: string }) {
  return (
    <svg className="die" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={die.toLowerCase()}>
      <polygon points={SHAPES[die]} fill={color} />
      <text x="12" y={die === "D4" ? 18.5 : 16} textAnchor="middle" fontWeight="800" fontSize={die === "D4" ? 10.5 : 11.5} fill={text}>
        {sidesOf(die)}
      </text>
    </svg>
  );
}

/** A die that changes with a click. */
export function DiePicker({ die, size, color, label, onPick }: { die: Die; size?: number; color: string; label: string; onPick(die: Die): void }) {
  const [open, setOpen] = useState(false);
  const none = die === "D4";
  return (
    <span className="die-picker">
      <button title={`${label}: change its die`} aria-haspopup="menu" onClick={() => setOpen(true)}>
        <DieIcon die={die} size={size} color={none && !size ? "#ffffff30" : color} text={none && !size ? "#d0d3da" : undefined} />
      </button>
      {open && (
        <Menu className="dice-menu" onClose={() => setOpen(false)}>
          {DICE.map((d) => (
            <button
              key={d}
              className={d === die ? "on" : ""}
              title={d.toLowerCase()}
              onClick={() => {
                setOpen(false);
                if (d !== die) onPick(d);
              }}
            >
              <DieIcon die={d} size={26} color="#c9cedb" />
            </button>
          ))}
        </Menu>
      )}
    </span>
  );
}
