import { useState } from "react";
import type { Challenge, ChallengeKind, Question } from "../map/types";
import { EditText } from "./EditText";
import { Cut, NumField, RuleButton } from "./Fields";
import { useReadOnly } from "./readOnly";
import { replace, without } from "./list";
import { CHALLENGES, SECURITY, challengeName, risingDice } from "./rules";

interface Props {
  challenge: Challenge;
  onChange(change: (c: Challenge) => Challenge): void;
  onRemove(): void;
  focusKey: string;
}

/** What stands between the characters and the point: its numbers, the rule on demand, and the GM's text. */
export function ChallengeRow({ challenge, onChange, onRemove, focusKey }: Props) {
  const [rule, setRule] = useState(false);
  const c = CHALLENGES[challengeName(challenge.kind)];
  return (
    <tbody className="access">
      <tr>
        <td className="name">
          <RuleButton on={rule} onToggle={() => setRule(!rule)} />
          {c.name}
        </td>
        <td colSpan={2}>
          <KindFields kind={challenge.kind} onChange={(kind) => onChange((cur) => ({ ...cur, kind }))} />
          <EditText multiline label="What it is, and what happens on a failure" placeholder={c.hint} focusKey={focusKey} value={challenge.notes} onCommit={(notes) => onChange((cur) => ({ ...cur, notes }))} />
          {rule && <p className="rule">{c.rule}</p>}
          <Cut title={`Remove ${c.name}`} onClick={onRemove} />
        </td>
      </tr>
    </tbody>
  );
}

const plus3 = (dt: number | null) => (dt === null ? "" : ` (DT ${dt + 3})`);

function KindFields({ kind, onChange }: { kind: ChallengeKind; onChange(kind: ChallengeKind): void }) {
  const readOnly = useReadOnly();
  if (kind === "Balance") return null;
  if ("Lock" in kind) {
    const l = kind.Lock;
    const set = (next: Partial<typeof l>) => onChange({ Lock: { ...l, ...next } });
    return (
      <>
        <div className="fields">
          <b>Destrancar</b>
          <span className="dice">
            <select aria-label="Number of dice" disabled={readOnly} value={l.dice} onChange={(e) => set({ dice: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <select aria-label="Die" disabled={readOnly} value={l.die} onChange={(e) => set({ die: Number(e.target.value) })}>
              {[4, 6, 8, 10, 12].map((n) => (
                <option key={n} value={n}>
                  d{n}
                </option>
              ))}
            </select>
          </span>
          <NumField label="Tentativas" title="Tries before the lock is damaged" value={l.tries} onChange={(tries) => set({ tries })} />
        </div>
        <div className="fields">
          <b>Arrombar</b>
          <NumField label="DT" title="DT of the Atletismo rolls" value={l.dt} onChange={(dt) => set({ dt })} />
          <NumField label="MP" title="Meta de pontuação: points to add up" value={l.goal} onChange={(goal) => set({ goal })} />
        </div>
      </>
    );
  }
  if ("Climb" in kind) {
    const l = kind.Climb;
    return (
      <div className="fields">
        <NumField label="DT" title="DT of the Atletismo rolls" value={l.dt} onChange={(dt) => onChange({ Climb: { ...l, dt } })} />
        <NumField label="MP" title="Meta de pontuação: points to add up" value={l.goal} onChange={(goal) => onChange({ Climb: { ...l, goal } })} />
        <span className="aside">rápida{plus3(l.dt) || " +3"}</span>
      </div>
    );
  }
  if ("Reach" in kind)
    return (
      <div className="fields">
        <NumField label="DT" title="DT of the Acrobacia roll" value={kind.Reach.dt} onChange={(dt) => onChange({ Reach: { dt } })} />
        <span className="aside">arriscada{plus3(kind.Reach.dt) || " +3"}</span>
      </div>
    );
  if ("Hold" in kind)
    return (
      <div className="fields">
        <NumField label="DT" title="DT of the Atletismo rolls" value={kind.Hold.dt} onChange={(dt) => onChange({ Hold: { dt } })} />
      </div>
    );
  const h = kind.Hack;
  const setQuestions = (questions: Question[]) => onChange({ Hack: { ...h, questions } });
  return (
    <>
      <div className="fields">
        <b>Técnico</b>
        <label>
          Segurança
          <select disabled={readOnly} value={h.dice} title={risingDice(h.dice)} onChange={(e) => onChange({ Hack: { ...h, dice: Number(e.target.value) } })}>
            {SECURITY.map(([n, name]) => (
              <option key={n} value={n}>
                {name}, {n} dados
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="fields">
        <b>Social</b>
        {!readOnly && (
          <button className="text-button" onClick={() => setQuestions([...h.questions, { ask: "", answer: "" }])}>
            + Pergunta
          </button>
        )}
      </div>
      {h.questions.length > 0 && (
        <ol className="questions">
          {h.questions.map((q, i) => (
            <li key={i}>
              <EditText multiline label="Question about the owner" placeholder="Pergunta" value={q.ask} onCommit={(ask) => setQuestions(replace(h.questions, i, (cur) => ({ ...cur, ask })))} />
              <EditText className="answer" label="Answer" placeholder="Resposta" value={q.answer} onCommit={(answer) => setQuestions(replace(h.questions, i, (cur) => ({ ...cur, answer })))} />
              <Cut title="Remove this question" onClick={() => setQuestions(without(h.questions, i))} />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
