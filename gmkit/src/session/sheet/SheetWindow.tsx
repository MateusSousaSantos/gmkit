import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { Character, Sheet, SkillType } from "../../map/types";
import { PROFILES } from "../../map/types";
import { Cut } from "../../prepare/Fields";
import { EditText } from "../../prepare/EditText";
import { Menu } from "../../prepare/Menu";
import { hex } from "../../tabs/LightsTab";
import { useWindowDrag } from "../../windowDrag";
import type { SessionStore } from "../store";
import { Boxes } from "./Boxes";
import { DiePicker, sidesOf } from "./DieIcon";
import { PoolBar, PoolSymbol } from "./PoolBar";
import { Portrait } from "./Portrait";
import { withProfile } from "./profiles";
import { RichText } from "./RichText";
import "./sheet.css";

const PAGES = ["Ficha", "Equipamento e anotações", "História e relações"] as const;
const ATTRIBUTES = ["Físico", "Mente", "Emoção"] as const;
const ATTRIBUTE_ICONS = {
  Físico: "M4 20c-1-8 1-14 6-17l3 3-2 4c4-2 9 0 10 4 1 5-4 8-9 8-3 0-6 0-8-2z",
  Mente: "M8 22v-4c-4-2-5-5-5-8 0-5 4-8 9-8 6 0 9 4 9 8l2 4h-2v4h-4v4z",
  Emoção: "M12 23c-5 0-8-3-8-8 0-5 4-6 5-13 4 2 5 5 5 8 1-1 2-2 2-4 3 3 4 6 4 9 0 5-3 8-8 8z",
};
/** The light shade of the perfil's color (sheet.css). */
const LIGHT = "var(--light)";

interface Props {
  store: SessionStore;
  /** A player: it has a sheet. */
  character: Character;
  skills: SkillType[];
  place: [number, number];
  onPlace(place: [number, number]): void;
  /** Brings it in front of the other sheets. */
  onFront(): void;
  onClose(): void;
  run(p: Promise<unknown>): void;
}

interface PageProps {
  store: SessionStore;
  character: Character;
  sheet: Sheet;
  edit(change: Partial<Sheet>): void;
  editCharacter(change: Partial<Character>): void;
}

/** A player's ficha in a window over the board (design/sheets.md). */
export function SheetWindow({ store, character, skills, place, onPlace, onFront, onClose, run }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<(typeof PAGES)[number]>("Ficha");
  const drag = useWindowDrag(ref, place, onPlace);
  const editCharacter = (change: Partial<Character>) => {
    const old = store.character(character.id);
    if (old) run(store.saveCharacter(old, { ...old, ...change }));
  };
  const edit = (change: Partial<Sheet>) => {
    const sheet = store.character(character.id)?.sheet;
    if (sheet) editCharacter({ sheet: { ...sheet, ...change } });
  };
  const props = { store, character, sheet: character.sheet!, edit, editCharacter };

  return (
    <div ref={ref} className={`sheet-window perfil ${character.sheet!.profile ?? ""}`} role="dialog" aria-label={`Ficha: ${character.name}`} onPointerDownCapture={onFront}>
      <header {...drag}>
        <nav role="tablist">
          {PAGES.map((p) => (
            <button key={p} role="tab" aria-selected={p === page} className={p === page ? "here" : ""} onClick={() => setPage(p)}>
              {p}
            </button>
          ))}
        </nav>
        <button className="icon" title="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="sheet-page">
        {page === "Ficha" ? <MainPage {...props} skills={skills} run={run} /> : page === "Equipamento e anotações" ? <EquipmentPage {...props} /> : <StoryPage {...props} />}
      </div>
    </div>
  );
}

/** A title on a torn tag, with a rule beside it. */
function Tag({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="sheet-tag">
      <span>{children}</span>
      <i />
      {end}
    </div>
  );
}

function Head({ character, sheet, edit, editCharacter }: PageProps) {
  const [picking, setPicking] = useState(false);
  return (
    <div className="sheet-head">
      <EditText className="sheet-name" label="Nome" placeholder="Nome" autoFocus={!character.name} value={character.name} onCommit={(name) => editCharacter({ name })} />
      <div className="sheet-profile">
        <span className="sheet-tag">
          <button title="Change the perfil" aria-haspopup="menu" onClick={() => setPicking(true)}>
            {sheet.profile ?? "Perfil"}
          </button>
        </span>
        {picking && (
          <Menu className="profile-menu" onClose={() => setPicking(false)}>
            {PROFILES.map((p) => (
              <button
                key={p}
                role="menuitem"
                onClick={() => {
                  setPicking(false);
                  edit(withProfile(sheet, p));
                }}
              >
                {p}
              </button>
            ))}
          </Menu>
        )}
        <EditText label="Vocação" placeholder="Vocação" value={sheet.vocation} onCommit={(vocation) => edit({ vocation })} />
      </div>
      <label className="sheet-level" title="Nível">
        <svg viewBox="0 0 24 24">
          <polygon points="12,0 24,12 12,24 0,12" fill={LIGHT} />
        </svg>
        <EditText digits={2} label="Nível" value={String(sheet.level)} onCommit={(v) => v && edit({ level: Number(v) })} />
      </label>
    </div>
  );
}

function MainPage(props: PageProps & { skills: SkillType[]; run(p: Promise<unknown>): void }) {
  const { store, character, sheet, skills, edit, editCharacter, run } = props;
  const setSkill = (name: string, die: Sheet["attributes"][0]) => edit({ skills: { ...sheet.skills, [name]: die } });
  const setAbility = (i: number, change: Partial<Sheet["abilities"][0]>) => edit({ abilities: sheet.abilities.map((a, j) => (j === i ? { ...a, ...change } : a)) });
  /** The Aptidões, which are listed only once trained, and still are not. */
  const others = skills.filter((s) => s.name.startsWith("Aptidão") && !sheet.skills[s.name]);
  const [adding, setAdding] = useState(false);

  return (
    <div className="sheet-main">
      <div className="sheet-skills">
        {ATTRIBUTES.map((attribute, i) => (
          <section key={attribute}>
            <h3>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--soft)" aria-hidden>
                <path d={ATTRIBUTE_ICONS[attribute]} />
              </svg>
              {attribute}
              <DiePicker
                die={sheet.attributes[i]}
                size={34}
                color={LIGHT}
                label={attribute}
                onPick={(die) => edit({ attributes: sheet.attributes.map((d, j) => (j === i ? die : d)) as Sheet["attributes"] })}
              />
            </h3>
            {skills
              .filter((s) => s.attribute === attribute && !others.includes(s))
              .map((s) => (
                <div key={s.name} className={`sheet-skill${sheet.skills[s.name] ? "" : " untrained"}`}>
                  <span>{s.name}</span>
                  <DiePicker die={sheet.skills[s.name] ?? "D4"} color={hex(s.color)} label={s.name} onPick={(die) => setSkill(s.name, die)} />
                </div>
              ))}
            {attribute === "Mente" && others.length > 0 && (
              <div className="sheet-more">
                <button aria-haspopup="menu" onClick={() => setAdding(true)}>
                  + Aptidão
                </button>
                {adding && (
                  <Menu className="aptitude-menu" onClose={() => setAdding(false)}>
                    {others.map((s) => (
                      <button
                        key={s.name}
                        role="menuitem"
                        onClick={() => {
                          setAdding(false);
                          setSkill(s.name, "D6");
                        }}
                      >
                        {s.name}
                      </button>
                    ))}
                  </Menu>
                )}
              </div>
            )}
          </section>
        ))}
      </div>

      <div className="sheet-center">
        <Head {...props} />
        <PoolBar name="PV" pool={sheet.pv} size="big" onChange={(pv) => edit({ pv })} />
        <PoolBar name="PD" pool={sheet.pd} size="big" onChange={(pd) => edit({ pd })} />
        {sheet.abilities.map((a, i) => (
          <section key={i} className="sheet-ability">
            <Tag
              end={
                <>
                  <span className="sheet-ability-options">
                    <Digits label="Espaços" title="Boxes to fill; End scene empties them" value={a.counter?.max ?? 0} onChange={(max) => setAbility(i, { counter: max ? { now: Math.min(a.counter?.now ?? 0, max), max } : null })} />
                    <Digits label="Custo" title="PD it costs to use" value={a.cost ?? 0} onChange={(cost) => setAbility(i, { cost: cost || null })} />
                    <Cut title="Remove this ability" onClick={() => edit({ abilities: sheet.abilities.filter((_, j) => j !== i) })} />
                  </span>
                  {a.cost !== null && (
                    <button
                      className="sheet-spend"
                      disabled={sheet.pd.now < a.cost}
                      title={sheet.pd.now < a.cost ? "Not enough PD" : `Takes ${a.cost} PD`}
                      onClick={() => edit({ pd: { ...sheet.pd, now: sheet.pd.now - a.cost! } })}
                    >
                      Gastar {a.cost} <PoolSymbol name="PD" />
                    </button>
                  )}
                </>
              }
            >
              <EditText label="Habilidade" placeholder="Habilidade" autoFocus={!a.name && !a.text} value={a.name} onCommit={(name) => setAbility(i, { name })} />
              {a.counter && <Boxes {...a.counter} label={a.name} onChange={(now) => setAbility(i, { counter: { ...a.counter!, now } })} />}
            </Tag>
            <RichText label="What it does" placeholder="O que ela faz" value={a.text} onCommit={(text) => setAbility(i, { text })} />
          </section>
        ))}
        <button className="sheet-add" onClick={() => edit({ abilities: [...sheet.abilities, { name: "", text: "", counter: null, cost: null }] })}>
          + Habilidade
        </button>
      </div>

      <Portrait store={store} character={character} onPick={(picture) => editCharacter({ picture })} onCrop={(portrait) => edit({ portrait })} run={run} />
    </div>
  );
}

/** A small number that is 0 when there is none. */
function Digits({ label, title, value, onChange }: { label: string; title: string; value: number; onChange(n: number): void }) {
  return (
    <label title={title}>
      {label}
      <EditText digits={2} label={title} placeholder="0" value={value ? String(value) : ""} onCommit={(v) => onChange(Number(v))} />
    </label>
  );
}

function EquipmentPage(props: PageProps) {
  const { character, sheet, edit, editCharacter } = props;
  const limit = sidesOf(sheet.attributes[0]);
  const used = sheet.items.reduce((n, i) => n + i.spaces, 0);
  const setItem = (i: number, change: Partial<Sheet["items"][0]>) => edit({ items: sheet.items.map((item, j) => (j === i ? { ...item, ...change } : item)) });
  return (
    <div className="sheet-two">
      <div>
        <Head {...props} />
        <Tag>Equipamento</Tag>
        <p className="sheet-load">
          <b>{used}</b> de {limit} espaços
          <small className={used > limit ? "over" : ""}>{used > 2 * limit ? `mais do que os ${2 * limit} que consegue levar` : used > limit ? `lento, até ${2 * limit}` : `acima de ${limit} fica lento, até ${2 * limit}`}</small>
        </p>
        <div className="sheet-cells">
          {Array.from({ length: 2 * limit }, (_, i) => (
            <i key={i} className={`${i < used ? "full" : ""}${i >= limit ? " slow" : ""}`} />
          ))}
        </div>
        <ul className="sheet-items">
          {sheet.items.map((item, i) => (
            <li key={i}>
              <EditText label="Item" placeholder="Item" autoFocus={!item.name} value={item.name} onCommit={(name) => setItem(i, { name })} onLeave={() => !item.name && edit({ items: sheet.items.filter((_, j) => j !== i) })} />
              <EditText digits={2} className="spaces" label="Espaços" value={String(item.spaces)} onCommit={(v) => setItem(i, { spaces: Number(v) })} />
              <Cut title="Remove this item" onClick={() => edit({ items: sheet.items.filter((_, j) => j !== i) })} />
            </li>
          ))}
        </ul>
        <button className="sheet-add" onClick={() => edit({ items: [...sheet.items, { name: "", spaces: 1 }] })}>
          + Item
        </button>
      </div>
      <div>
        <Tag>Anotações</Tag>
        <div className="sheet-text tall">
          <EditText multiline label="Only for the GM" placeholder="Só para você" value={character.notes} onCommit={(notes) => editCharacter({ notes })} />
        </div>
      </div>
    </div>
  );
}

function StoryPage(props: PageProps) {
  const { store, character, sheet, edit } = props;
  const others = store.characters.filter((c) => c.kind === "Pc" && c.id !== character.id);
  const setRelation = (to: number, change: Partial<Sheet["relations"][0]>) => {
    const old = sheet.relations.find((r) => r.to === to) ?? { to, points: 0, text: "" };
    edit({ relations: [...sheet.relations.filter((r) => r.to !== to), { ...old, ...change }] });
  };
  /** Who has 3 points toward this character. */
  const know = others.filter((c) => c.sheet?.relations.some((r) => r.to === character.id && r.points === 3));
  return (
    <div className="sheet-two">
      <div>
        <Head {...props} />
        <div className="sheet-fields">
          {(
            [
              ["Jogador", "player"],
              ["Conceito", "concept"],
              ["Idade", "age"],
            ] as const
          ).map(([label, key]) => (
            <label key={key}>
              <span>{label}</span>
              <EditText label={label} placeholder="–" value={sheet[key]} onCommit={(v) => edit({ [key]: v })} />
            </label>
          ))}
        </div>
        <Tag>História</Tag>
        <div className="sheet-text">
          <EditText multiline label="História" placeholder="De onde veio e o que quer" value={sheet.story} onCommit={(story) => edit({ story })} />
        </div>
        <Tag>Pecado</Tag>
        <div className="sheet-text">
          <EditText multiline label="Pecado" placeholder="O que esconde" value={sheet.sin} onCommit={(sin) => edit({ sin })} />
          <small>Só quem tem 3 pontos sabe: {know.map((c) => c.name).join(", ") || "ninguém ainda"}</small>
        </div>
      </div>
      <div>
        <Tag>Relações</Tag>
        {!others.length && <p className="sheet-text">Os outros jogadores aparecem aqui.</p>}
        {others.map((c) => {
          const relation = sheet.relations.find((r) => r.to === c.id);
          return (
            <section key={c.id} className="sheet-relation">
              <div>
                <b>{c.name || "Sem nome"}</b>
                <Boxes now={relation?.points ?? 0} max={3} label={c.name} onChange={(points) => setRelation(c.id, { points })} />
              </div>
              <EditText multiline label="A relação" placeholder="O que há entre eles" value={relation?.text ?? ""} onCommit={(text) => setRelation(c.id, { text })} />
            </section>
          );
        })}
      </div>
    </div>
  );
}
