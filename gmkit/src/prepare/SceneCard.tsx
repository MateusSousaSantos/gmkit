import { useState } from "react";
import type { CSSProperties } from "react";
import type { MapMirror } from "../map/mirror";
import type { Area, Mood, Scene, SkillType } from "../map/types";
import { hex } from "../tabs/LightsTab";
import { CompendiumLink } from "./Compendium";
import { EditText } from "./EditText";
import { RuleButton } from "./Fields";
import { HandoutsRow } from "./Handout";
import { editArea } from "./edits";
import { useReadOnly } from "./readOnly";
import { ACTIONS, MOODS, ROUNDS } from "./rules";

interface Props {
  mirror: MapMirror;
  area: Area;
  skills: SkillType[];
  run(p: Promise<unknown>): void;
}

/** The clues that aren't at a point: who asks for them, with what roll. */
const CLUES = [
  ["recap", "Recapitular", "Intuição", "A pista para quem recapitula bem"],
  ["share", "Compartilhar", "Inspecionar", "A pista para quem ouve o aliado"],
] as const;

/** An area as an investigation scene: what is read out, how it wears the characters down, and its loose clues (design/prepare.md, Scene). */
export function SceneCard({ mirror, area, skills, run }: Props) {
  const { scene } = area;
  const readOnly = useReadOnly();
  const [rules, setRules] = useState(false);
  const edit = (next: Partial<Scene>) => run(editArea(mirror, area.id, (a) => ({ ...a, scene: { ...a.scene, ...next } })));
  const clues = CLUES.filter(([key]) => scene[key] || !readOnly);
  const [, mood, where, damage] = MOODS.find(([mood]) => mood === scene.mood)!;
  return (
    <div className="point-card">
      <table>
        <colgroup>
          <col className="skill-col" />
          <col className="dt-col" />
          <col />
        </colgroup>
        <tbody className="top">
          <tr>
            <td colSpan={3}>
              <EditText className="title" label="Name of the area" value={area.name} onCommit={(name) => name && run(editArea(mirror, area.id, (a) => ({ ...a, name })))} />
              <EditText multiline label="Read out when the scene begins" placeholder="Descreva o ambiente e deixe claros os pontos de interesse" value={scene.intro} onCommit={(intro) => edit({ intro })} />
            </td>
          </tr>
        </tbody>
        <tbody className="notes">
          <tr>
            <td className="name">Ambiente</td>
            <td colSpan={2}>
              {readOnly ? (
                <b>{mood} </b>
              ) : (
                <select aria-label="Ambiente" value={scene.mood} onChange={(e) => edit({ mood: e.target.value as Mood })}>
                  {MOODS.map(([mood, name]) => (
                    <option key={mood} value={mood}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              <span className="aside">{where}</span>
            </td>
          </tr>
          <tr>
            <td className="name">Sobrecarga mental</td>
            <td colSpan={2}>
              <table className="results" title="Emotional damage at the end of the round for whoever stays in the scene">
                <tbody>
                  <tr>
                    <th>Rodada</th>
                    {ROUNDS.map((r) => (
                      <th key={r}>{r}</th>
                    ))}
                  </tr>
                  <tr>
                    <th>Dano</th>
                    {damage.map((d, i) => (
                      <td key={i}>{d}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </td>
          </tr>
        </tbody>
        {clues.length > 0 && (
          <tbody className="cols">
            <tr>
              <th>Ação</th>
              <th>DT</th>
              <th>Pista</th>
            </tr>
          </tbody>
        )}
        {clues.map(([key, action, skill, hint]) => (
          <tbody key={key} style={{ "--row": hex(skills.find((s) => s.name === skill)?.color ?? 0xb4b6ba) } as CSSProperties}>
            <tr>
              <td className="name">
                {action}
                <div className="aside">{skill}</div>
              </td>
              <td className="dt">10</td>
              <td>
                <EditText multiline label={hint} placeholder={hint} value={scene[key]} onCommit={(text) => edit({ [key]: text })} />
              </td>
            </tr>
          </tbody>
        ))}
        <HandoutsRow mirror={mirror} files={scene.handouts} onChange={(handouts) => edit({ handouts })} run={run} />
        <tbody className="tool">
          <tr>
            <td className="name">Compêndio da Ordem</td>
            <td colSpan={2}>
              <CompendiumLink run={run} replaceable={!readOnly} />
            </td>
          </tr>
        </tbody>
        <tbody className="notes">
          <tr>
            <td className="name">
              <RuleButton on={rules} onToggle={() => setRules(!rules)} />
              Ações
            </td>
            <td colSpan={2}>
              {rules ? (
                <dl className="actions">
                  {ACTIONS.map(([name, text]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{text}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                ACTIONS.map(([name]) => name).join(", ")
              )}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
