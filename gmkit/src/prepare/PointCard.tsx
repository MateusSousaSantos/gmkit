import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Plus } from "lucide-react";
import type { MapMirror } from "../map/mirror";
import type { Challenge, MapObject, Point, PointSkill, PointTool, SkillType, ToolSetup } from "../map/types";
import { hex } from "../tabs/LightsTab";
import { EditText } from "./EditText";
import { ChallengeRow } from "./ChallengeRow";
import { Cut } from "./Fields";
import { HandoutMenu, HandoutsRow } from "./Handout";
import { Menu } from "./Menu";
import { SkillMenu } from "./SkillMenu";
import { ToolRow } from "./ToolRow";
import { editObject, editPoint, renumber } from "./edits";
import { linkObject } from "./handouts";
import { useReadOnly } from "./readOnly";
import { replace, without } from "./list";
import { CHALLENGES, TOOLS, passiveDie } from "./rules";
import type { ChallengeName } from "./rules";

interface Props {
  mirror: MapMirror;
  /** An object with a point part. */
  object: MapObject;
  /** What it is called without a title. */
  fallback: string;
  skills: SkillType[];
  onSkills(list: SkillType[]): void;
  run(p: Promise<unknown>): void;
}

/** Rows of a skill that left the list. */
const NO_COLOR = 0xb4b6ba;

/**
 * A point of interest as one table, edited in place (design/prepare.md, Screen): header, what bars the
 * way to it, a colored block of DT rows per perícia, the tools, and the GM's notes.
 */
export function PointCard({ mirror, object, fallback, skills, onSkills, run }: Props) {
  const id = object.id;
  const point = object.point!;
  const readOnly = useReadOnly();
  const root = useRef<HTMLDivElement>(null);
  /** The + Add menu, or the row it started: that row isn't on the map until it has a name. */
  const [adding, setAdding] = useState<"menu" | "skill" | "access" | "tool" | "handout" | null>(null);
  /** The perícia whose skill list is open. */
  const [picking, setPicking] = useState<number | null>(null);

  const edit = (change: (p: Point) => Point) => run(editPoint(mirror, id, change));
  const editSkill = (i: number, change: (s: PointSkill) => PointSkill) => edit((p) => ({ ...p, skills: replace(p.skills, i, change) }));
  const editTool = (i: number, change: (t: PointTool) => PointTool) => edit((p) => ({ ...p, tools: replace(p.tools, i, change) }));

  // Where the cursor goes once a new row is there.
  const focus = useRef<string | null>(null);
  useEffect(() => {
    const el = focus.current && root.current?.querySelector<HTMLElement>(`[data-focus="${focus.current}"]`);
    if (!el) return;
    focus.current = null;
    el.focus();
    el.scrollIntoView({ block: "nearest" });
  });

  const addCheck = (i: number) => {
    focus.current = `dt-${i}-${point.skills[i].checks.length}`;
    editSkill(i, (s) => ({ ...s, checks: [...s.checks, { id: 0, dt: null, info: "" }] }));
  };
  const addSkill = (name: string) => {
    setAdding(null);
    // A perícia has one block; picking it again adds a row to it.
    const at = point.skills.findIndex((s) => s.name === name);
    if (at >= 0) return addCheck(at);
    focus.current = `dt-${point.skills.length}-0`;
    edit((p) => ({ ...p, skills: [...p.skills, { name, checks: [{ id: 0, dt: null, info: "" }] }] }));
  };
  const editChallenge = (i: number, change: (c: Challenge) => Challenge) => edit((p) => ({ ...p, access: replace(p.access, i, change) }));
  const addChallenge = (name: ChallengeName) => {
    setAdding(null);
    focus.current = `access-${point.access.length}`;
    edit((p) => ({ ...p, access: [...p.access, { kind: CHALLENGES[name].kind, notes: "" }] }));
  };
  const addTool = (name: string, setup: ToolSetup | null) => {
    setAdding(null);
    focus.current = `tool-${point.tools.length}`;
    edit((p) => ({ ...p, tools: [...p.tools, { id: 0, name, info: "", files: [], setup }] }));
  };
  const removeCheck = (i: number, j: number) =>
    edit((p) => {
      const checks = without(p.skills[i].checks, j);
      return { ...p, skills: checks.length ? replace(p.skills, i, (s) => ({ ...s, checks })) : without(p.skills, i) };
    });
  const colorOf = (name: string) => skills.find((s) => s.name === name)?.color ?? NO_COLOR;
  const attributeOf = (name: string) => {
    const attribute = skills.find((s) => s.name === name)?.attribute;
    return attribute ? `Teste com ${attribute}. ` : "";
  };
  const untouched = object.name === null && !point.summary && !point.access.length && !point.skills.length && !point.tools.length && !point.handouts.length && !point.notes;

  return (
    <div ref={root} className="point-card">
      <table>
        <colgroup>
          <col className="skill-col" />
          <col className="dt-col" />
          <col />
        </colgroup>
        <tbody className="top">
          <tr>
            <td colSpan={3}>
              <div className="heading">
                <div>
                  <EditText
                    className="title"
                    label="Title"
                    value={object.name ?? ""}
                    placeholder={fallback}
                    autoFocus={untouched}
                    onCommit={(name) => run(editObject(mirror, id, (o) => ({ ...o, name: name || null })))}
                  />
                  <EditText multiline label="Read out on the first action here" placeholder="Descrição básica" value={point.summary} onCommit={(summary) => edit((p) => ({ ...p, summary }))} />
                </div>
                <EditText
                  className="number"
                  digits={3}
                  label="Number. One already in use swaps the two"
                  value={String(point.number)}
                  onCommit={(n) => Number(n) > 0 && run(renumber(mirror, id, Number(n)))}
                />
              </div>
            </td>
          </tr>
        </tbody>

        {point.access.map((c, i) => (
          <ChallengeRow key={i} challenge={c} focusKey={`access-${i}`} onChange={(change) => editChallenge(i, change)} onRemove={() => edit((p) => ({ ...p, access: without(p.access, i) }))} />
        ))}
        {adding === "access" && (
          <tbody className="access">
            <tr>
              <td className="name">
                Desafio
                <Menu className="pick-menu" onClose={() => setAdding(null)}>
                  {(Object.keys(CHALLENGES) as ChallengeName[]).map((name) => (
                    <button key={name} role="menuitem" onClick={() => addChallenge(name)}>
                      {CHALLENGES[name].name}
                    </button>
                  ))}
                </Menu>
              </td>
              <td colSpan={2} />
            </tr>
          </tbody>
        )}

        {(point.skills.length > 0 || adding === "skill") && (
          <tbody className="cols">
            <tr>
              <th>Perícia</th>
              <th>DT</th>
              <th>Informação</th>
            </tr>
          </tbody>
        )}

        {point.skills.map((s, i) => (
          <tbody key={i} className="skill" style={{ "--row": hex(colorOf(s.name)) } as CSSProperties}>
            {s.checks.map((c, j) => (
              <tr key={j}>
                {j === 0 && (
                  <td className="name" rowSpan={s.checks.length}>
                    {readOnly ? (
                      <span title={attributeOf(s.name)}>{s.name}</span>
                    ) : (
                      <button className="pick" title={`${attributeOf(s.name)}Change the perícia`} onClick={() => setPicking(picking === i ? null : i)}>
                        {s.name}
                      </button>
                    )}
                    {picking === i && (
                      <SkillMenu
                        skills={skills}
                        onSkills={onSkills}
                        onClose={() => setPicking(null)}
                        onPick={(name) => {
                          setPicking(null);
                          if (name !== s.name) editSkill(i, (cur) => ({ ...cur, name }));
                        }}
                      />
                    )}
                  </td>
                )}
                <td className="dt">
                  <EditText
                    digits={3}
                    label={passiveDie(c.dt)}
                    placeholder="–"
                    focusKey={`dt-${i}-${j}`}
                    value={c.dt === null ? "" : String(c.dt)}
                    onCommit={(v) => editSkill(i, (cur) => ({ ...cur, checks: replace(cur.checks, j, (k) => ({ ...k, dt: v ? Number(v) : null })) }))}
                  />
                  {!readOnly && j === s.checks.length - 1 && (
                    <button className="edge-add" title={`Add a DT to ${s.name}`} onClick={() => addCheck(i)}>
                      + DT
                    </button>
                  )}
                </td>
                <td>
                  <EditText
                    multiline
                    label="What this DT finds"
                    placeholder="O que descobre"
                    value={c.info}
                    onCommit={(info) => editSkill(i, (cur) => ({ ...cur, checks: replace(cur.checks, j, (k) => ({ ...k, info })) }))}
                  />
                  <Cut title={s.checks.length > 1 ? "Remove this DT" : `Remove ${s.name}`} onClick={() => removeCheck(i, j)} />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
        {adding === "skill" && (
          <tbody className="skill" style={{ "--row": hex(NO_COLOR) } as CSSProperties}>
            <tr>
              <td className="name">
                Perícia
                <SkillMenu skills={skills} onSkills={onSkills} onPick={addSkill} onClose={() => setAdding(null)} />
              </td>
              <td className="dt" />
              <td />
            </tr>
          </tbody>
        )}

        {(point.tools.length > 0 || adding === "tool") && (
          <tbody className="tools-band">
            <tr>
              <th colSpan={3}>Ferramentas</th>
            </tr>
          </tbody>
        )}
        {point.tools.map((t, i) => (
          <ToolRow
            key={i}
            mirror={mirror}
            tool={t}
            focusKey={`tool-${i}`}
            onChange={(change) => editTool(i, change)}
            onRemove={() => edit((p) => ({ ...p, tools: without(p.tools, i) }))}
            run={run}
          />
        ))}
        {adding === "tool" && (
          <tbody className="tool">
            <tr>
              <td className="name">
                Ferramenta
                <Menu className="pick-menu" onClose={() => setAdding(null)}>
                  {TOOLS.map((t) => (
                    <button key={t.name} role="menuitem" onClick={() => addTool(t.name, t.setup ?? null)}>
                      {t.name}
                    </button>
                  ))}
                  <form
                    className="skill-item"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = String(new FormData(e.currentTarget).get("name")).trim();
                      if (name) addTool(name, null);
                    }}
                  >
                    <input name="name" placeholder="Another tool" aria-label="Another tool" />
                    <button className="icon" title="Add it">
                      <Plus size={14} />
                    </button>
                  </form>
                </Menu>
              </td>
              <td colSpan={2} />
            </tr>
          </tbody>
        )}

        {point.handouts.length > 0 && <HandoutsRow mirror={mirror} files={point.handouts} onChange={(handouts) => edit((p) => ({ ...p, handouts }))} run={run} />}
        {adding === "handout" && (
          <tbody className="handouts">
            <tr>
              <td className="name">
                Handout
                <HandoutMenu mirror={mirror} linked={point.handouts} run={run} onClose={() => setAdding(null)} onPick={(files) => run(linkObject(mirror, id, files))} />
              </td>
              <td colSpan={2} />
            </tr>
          </tbody>
        )}

        {(point.notes || !readOnly) && (
          <tbody className="notes">
            <tr>
              <td className="name">Descrição contextual</td>
              <td colSpan={2}>
                <EditText multiline label="Only for the GM" placeholder="Só para você: o que há aqui, o que ajuda e o que machuca" value={point.notes} onCommit={(notes) => edit((p) => ({ ...p, notes }))} />
              </td>
            </tr>
          </tbody>
        )}
      </table>

      {!readOnly && (
        <div className="add-row">
          <button aria-haspopup="menu" aria-expanded={adding === "menu"} onClick={() => setAdding("menu")}>
            <Plus size={14} /> Add
          </button>
          {adding === "menu" && (
            <Menu onClose={() => setAdding(null)}>
              <button role="menuitem" onClick={() => setAdding("skill")}>
                Perícia
              </button>
              <button role="menuitem" onClick={() => setAdding("tool")}>
                Ferramenta
              </button>
              <button role="menuitem" onClick={() => setAdding("access")}>
                Desafio de acesso
              </button>
              <button role="menuitem" onClick={() => setAdding("handout")}>
                Handout
              </button>
            </Menu>
          )}
        </div>
      )}
    </div>
  );
}
