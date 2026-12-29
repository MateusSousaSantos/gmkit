import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Plus, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { MapObject, Point, PointSkill, PointTool, SkillType } from "../map/types";
import { hex } from "../tabs/LightsTab";
import { EditText } from "./EditText";
import { HANDOUT_FILTERS, Handout } from "./Handout";
import { SkillMenu } from "./SkillMenu";
import { editObject, editPoint, renumber } from "./edits";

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

const replace = <T,>(list: T[], i: number, change: (item: T) => T) => list.map((item, j) => (j === i ? change(item) : item));
const without = <T,>(list: T[], i: number) => list.filter((_, j) => j !== i);

/**
 * A point of interest as one table, edited in place (design/prepare.md, Screen): header, then a colored
 * block of DT rows per perícia, the tools, and the GM's notes.
 */
export function PointCard({ mirror, object, fallback, skills, onSkills, run }: Props) {
  const id = object.id;
  const point = object.point!;
  const root = useRef<HTMLDivElement>(null);
  /** The + Add menu, or the row it started: that row isn't on the map until it has a name. */
  const [adding, setAdding] = useState<"menu" | "skill" | "tool" | null>(null);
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

  useEffect(() => {
    if (adding !== "menu") return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key !== "Escape" : (e.target as Element).closest(".add-row")) return;
      e.stopPropagation();
      setAdding(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [adding]);

  const addCheck = (i: number) => {
    focus.current = `dt-${i}-${point.skills[i].checks.length}`;
    editSkill(i, (s) => ({ ...s, checks: [...s.checks, { dt: null, info: "" }] }));
  };
  const addSkill = (name: string) => {
    setAdding(null);
    // A perícia has one block; picking it again adds a row to it.
    const at = point.skills.findIndex((s) => s.name === name);
    if (at >= 0) return addCheck(at);
    focus.current = `dt-${point.skills.length}-0`;
    edit((p) => ({ ...p, skills: [...p.skills, { name, checks: [{ dt: null, info: "" }] }] }));
  };
  const addTool = (name: string) => {
    setAdding(null);
    focus.current = `tool-${point.tools.length}`;
    edit((p) => ({ ...p, tools: [...p.tools, { name, info: "", files: [] }] }));
  };
  const removeCheck = (i: number, j: number) =>
    edit((p) => {
      const checks = without(p.skills[i].checks, j);
      return { ...p, skills: checks.length ? replace(p.skills, i, (s) => ({ ...s, checks })) : without(p.skills, i) };
    });
  const attach = async (i: number) => {
    const paths = await open({ multiple: true, filters: HANDOUT_FILTERS });
    const names = await Promise.all((paths ?? []).map((p) => api.importHandout(p)));
    await editPoint(mirror, id, (p) => ({ ...p, tools: replace(p.tools, i, (t) => ({ ...t, files: [...t.files, ...names.filter((n) => !t.files.includes(n))] })) }));
  };

  const colorOf = (name: string) => skills.find((s) => s.name === name)?.color ?? NO_COLOR;
  const untouched = object.name === null && !point.summary && !point.skills.length && !point.tools.length && !point.notes;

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
                  <EditText multiline label="What anyone sees, without a roll" placeholder="What anyone sees" value={point.summary} onCommit={(summary) => edit((p) => ({ ...p, summary }))} />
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
          {(point.skills.length > 0 || adding === "skill") && (
            <tr className="cols">
              <th>Perícia</th>
              <th>DT</th>
              <th>Informação</th>
            </tr>
          )}
        </tbody>

        {point.skills.map((s, i) => (
          <tbody key={i} className="skill" style={{ "--row": hex(colorOf(s.name)) } as CSSProperties}>
            {s.checks.map((c, j) => (
              <tr key={j}>
                {j === 0 && (
                  <td className="name" rowSpan={s.checks.length}>
                    <button className="pick" title="Change the perícia" onClick={() => setPicking(picking === i ? null : i)}>
                      {s.name}
                    </button>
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
                    label="DT"
                    placeholder="–"
                    focusKey={`dt-${i}-${j}`}
                    value={c.dt === null ? "" : String(c.dt)}
                    onCommit={(v) => editSkill(i, (cur) => ({ ...cur, checks: replace(cur.checks, j, (k) => ({ ...k, dt: v ? Number(v) : null })) }))}
                  />
                  {j === s.checks.length - 1 && (
                    <button className="edge-add" title={`Add a DT to ${s.name}`} onClick={() => addCheck(i)}>
                      + DT
                    </button>
                  )}
                </td>
                <td>
                  <EditText
                    multiline
                    label="What a roll of this DT finds"
                    placeholder="What it finds"
                    value={c.info}
                    onCommit={(info) => editSkill(i, (cur) => ({ ...cur, checks: replace(cur.checks, j, (k) => ({ ...k, info })) }))}
                  />
                  <button className="cut" title={s.checks.length > 1 ? "Remove this DT" : `Remove ${s.name}`} onClick={() => removeCheck(i, j)}>
                    <X size={12} />
                  </button>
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
          <tbody key={i} className="tool">
            <tr>
              <td className="name">
                <EditText label="Tool" value={t.name} onCommit={(name) => name && editTool(i, (cur) => ({ ...cur, name }))} />
                <button className="edge-add" title="Attach audio or images to this tool" onClick={() => run(attach(i))}>
                  + File
                </button>
              </td>
              <td colSpan={2}>
                <EditText multiline label="What it does here" placeholder="What it does here" focusKey={`tool-${i}`} value={t.info} onCommit={(info) => editTool(i, (cur) => ({ ...cur, info }))} />
                {t.files.map((f) => (
                  <Handout key={f} name={f} run={run} onRemove={() => editTool(i, (cur) => ({ ...cur, files: cur.files.filter((n) => n !== f) }))} />
                ))}
                <button className="cut" title={`Remove ${t.name}`} onClick={() => edit((p) => ({ ...p, tools: without(p.tools, i) }))}>
                  <X size={12} />
                </button>
              </td>
            </tr>
          </tbody>
        ))}
        {adding === "tool" && (
          <tbody className="tool">
            <tr>
              <td className="name">
                <EditText autoFocus label="Tool" placeholder="Name" value="" onCommit={addTool} onLeave={() => setAdding(null)} />
              </td>
              <td colSpan={2} />
            </tr>
          </tbody>
        )}

        <tbody className="notes">
          <tr>
            <td className="name">Notas</td>
            <td colSpan={2}>
              <EditText multiline label="Only for the GM" placeholder="Only for you" value={point.notes} onCommit={(notes) => edit((p) => ({ ...p, notes }))} />
            </td>
          </tr>
        </tbody>
      </table>

      <div className="add-row">
        <button aria-haspopup="menu" aria-expanded={adding === "menu"} onClick={() => setAdding(adding === "menu" ? null : "menu")}>
          <Plus size={14} /> Add
        </button>
        {adding === "menu" && (
          <div className="card-menu" role="menu">
            <button role="menuitem" onClick={() => setAdding("skill")}>
              Perícia
            </button>
            <button role="menuitem" onClick={() => setAdding("tool")}>
              Ferramenta
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
