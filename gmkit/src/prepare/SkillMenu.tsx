import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { SkillType } from "../map/types";
import { hex } from "../tabs/LightsTab";
import { Menu } from "./Menu";

interface Props {
  skills: SkillType[];
  /** The list shared by every map changed. */
  onSkills(list: SkillType[]): void;
  onPick(name: string): void;
  onClose(): void;
}

/** Colors offered to new skills, in turn; any can be changed. */
const NEW_COLORS = [0x9cc5d6, 0xe3b58f, 0xb9cf8e, 0xd9a3a3, 0xa9b4dc, 0xd6cfa8];

/** Lower case without accents and brackets, so "aptidao ex" finds Aptidão (Exatas). */
const plain = (text: string) => text.normalize("NFD").replace(/[\p{M}()]/gu, "").toLowerCase().trim();

/** The skill (perícia) list by attribute: type to find one, pick it, recolor it, or add one (design/prepare.md, Skills). */
export function SkillMenu({ skills, onSkills, onPick, onClose }: Props) {
  const [text, setText] = useState("");
  const found = skills.filter((s) => plain(s.name).includes(plain(text)));
  const exact = skills.find((s) => plain(s.name) === plain(text));

  const add = () => {
    if (!exact) onSkills([...skills, { name: text.trim(), color: NEW_COLORS[skills.length % NEW_COLORS.length], attribute: "Mente", custom: true }]);
    onPick(exact?.name ?? text.trim());
  };

  return (
    <Menu className="skill-menu" onClose={onClose}>
      <form
        className="skill-item"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          if (exact || !found.length) add();
          else onPick(found[0].name);
        }}
      >
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Find or add" aria-label="Find or add a perícia" />
        <button type="button" className="icon" title="Add this name to the list" disabled={!text.trim() || !!exact} onClick={add}>
          <Plus size={14} />
        </button>
      </form>
      <div className="menu-scroll">
        {(["Físico", "Mente", "Emoção"] as const).map((attribute) => {
          const group = found.filter((s) => s.attribute === attribute);
          return (
            group.length > 0 && (
              <div key={attribute}>
                <h3>{attribute}</h3>
                {group.map((s) => (
                  <div key={s.name} className="skill-item">
                    <input
                      type="color"
                      title={`Color of ${s.name}`}
                      defaultValue={hex(s.color)}
                      onBlur={(e) => {
                        const color = parseInt(e.target.value.slice(1), 16);
                        if (color !== s.color) onSkills(skills.map((o) => (o === s ? { ...o, color } : o)));
                      }}
                    />
                    <button role="menuitem" onClick={() => onPick(s.name)}>
                      {s.name}
                    </button>
                    {s.custom && (
                      <button className="icon" title={`Remove ${s.name} from the list. Cards that use it keep it, in gray`} onClick={() => onSkills(skills.filter((o) => o !== s))}>
                        <X size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          );
        })}
      </div>
    </Menu>
  );
}
