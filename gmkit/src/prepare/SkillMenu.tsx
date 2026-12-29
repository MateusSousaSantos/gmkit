import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type { SkillType } from "../map/types";
import { hex } from "../tabs/LightsTab";

interface Props {
  skills: SkillType[];
  /** The list shared by every map changed. */
  onSkills(list: SkillType[]): void;
  onPick(name: string): void;
  onClose(): void;
}

/** Colors offered to new skills, in turn; any can be changed. */
const NEW_COLORS = [0x9cc5d6, 0xe3b58f, 0xb9cf8e, 0xd9a3a3, 0xa9b4dc, 0xd6cfa8];

/** The skill (perícia) list: pick one for the card, or add, recolor and remove them (design/prepare.md, Skills). */
export function SkillMenu({ skills, onSkills, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current!.scrollIntoView({ block: "nearest" });
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close.current();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);

  const add = () => {
    const known = skills.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
    if (!name.trim()) return;
    if (!known) onSkills([...skills, { name: name.trim(), color: NEW_COLORS[skills.length % NEW_COLORS.length] }]);
    onPick(known?.name ?? name.trim());
  };

  return (
    <div ref={ref} className="card-menu skill-menu" role="menu">
      {skills.map((s, i) => (
        <div key={s.name} className="skill-item">
          <input
            type="color"
            title={`Color of ${s.name}`}
            defaultValue={hex(s.color)}
            onBlur={(e) => {
              const color = parseInt(e.target.value.slice(1), 16);
              if (color !== s.color) onSkills(skills.map((o, j) => (j === i ? { ...o, color } : o)));
            }}
          />
          <button role="menuitem" onClick={() => onPick(s.name)}>
            {s.name}
          </button>
          <button className="icon" title={`Remove ${s.name} from the list. Cards that use it keep it, in gray`} onClick={() => onSkills(skills.filter((_, j) => j !== i))}>
            <X size={12} />
          </button>
        </div>
      ))}
      <form
        className="skill-item"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New perícia" aria-label="New perícia" />
        <button className="icon" title="Add to the list" disabled={!name.trim()}>
          <Plus size={14} />
        </button>
      </form>
    </div>
  );
}
