import { useState } from "react";
import type { MapMirror } from "../map/mirror";
import type { PointTool, ToolSetup } from "../map/types";
import { CompendiumLink } from "./Compendium";
import { EditText } from "./EditText";
import { Cut, RuleButton } from "./Fields";
import { HandoutLinks, HandoutMenu } from "./Handout";
import { withFiles } from "./handouts";
import { useReadOnly } from "./readOnly";
import { replace, without } from "./list";
import { RADIO_RESULTS, READINGS, TOOLS, risingDice } from "./rules";

interface Props {
  mirror: MapMirror;
  tool: PointTool;
  onChange(change: (t: PointTool) => PointTool): void;
  onRemove(): void;
  focusKey: string;
  run(p: Promise<unknown>): void;
}

/**
 * What a tool does at this point: the fields of its mechanic, the text and the files (design/prepare.md, Tools).
 * A point may use a tool in its own way; then the text alone counts.
 */
export function ToolRow({ mirror, tool, onChange, onRemove, focusKey, run }: Props) {
  const readOnly = useReadOnly();
  const [showRule, setShowRule] = useState(false);
  const [adding, setAdding] = useState(false);
  const known = TOOLS.find((t) => t.name === tool.name);
  const own = !!known?.setup && !tool.setup;
  const setSetup = (setup: ToolSetup | null) => onChange((t) => ({ ...t, setup }));
  return (
    <tbody className="tool">
      <tr>
        <td className="name">
          {known ? (
            <>
              <RuleButton on={showRule} onToggle={() => setShowRule(!showRule)} />
              {known.name}
            </>
          ) : (
            <EditText label="Tool" value={tool.name} onCommit={(name) => name && onChange((t) => ({ ...t, name }))} />
          )}
          {!readOnly && (
            <button className="edge-add" title="Link a handout this tool gives" onClick={() => setAdding(true)}>
              + Handout
            </button>
          )}
          {adding && (
            <HandoutMenu mirror={mirror} linked={tool.files} run={run} onClose={() => setAdding(false)} onPick={(files) => onChange((t) => ({ ...t, files: withFiles(t.files, files) }))} />
          )}
        </td>
        <td colSpan={2}>
          {tool.setup && <SetupFields setup={tool.setup} onChange={setSetup} />}
          {own && <div className="aside">Uso próprio deste ponto</div>}
          <EditText
            multiline
            label="What it does here"
            placeholder={own ? "Como a ferramenta funciona aqui" : (known?.hint ?? "O que ela faz aqui")}
            focusKey={focusKey}
            value={tool.info}
            onCommit={(info) => onChange((t) => ({ ...t, info }))}
          />
          <HandoutLinks mirror={mirror} files={tool.files} run={run} onChange={(files) => onChange((t) => ({ ...t, files }))} />
          {(tool.name === "Medidor EMF" || tool.name === "Compêndio da Ordem") && <CompendiumLink run={run} />}
          {known && showRule && (
            <div className="rule">
              <p>{known.rule}</p>
              {known.setup && !readOnly && (
                <button className="text-button" onClick={() => setSetup(own ? known.setup! : null)}>
                  {own ? "Voltar à mecânica padrão" : "Este ponto usa de outro jeito"}
                </button>
              )}
            </div>
          )}
          <Cut title={`Remove ${tool.name}`} onClick={onRemove} />
        </td>
      </tr>
    </tbody>
  );
}

/** "a / b" as word groups. */
const groups = (text: string) =>
  text
    .split("/")
    .map((g) => g.trim())
    .filter(Boolean);
const line = (list: string[]) => list.join(" / ");

function SetupFields({ setup, onChange }: { setup: ToolSetup; onChange(setup: ToolSetup): void }) {
  const readOnly = useReadOnly();
  // The phrase being added isn't on the map until it has words.
  const [adding, setAdding] = useState(false);
  if ("Lab" in setup)
    return (
      <div className="fields">
        <select aria-label="Number of dice" disabled={readOnly} value={setup.Lab.dice} onChange={(e) => onChange({ Lab: { dice: Number(e.target.value) } })}>
          {[4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n} dados
            </option>
          ))}
        </select>
        <span className="aside">{risingDice(setup.Lab.dice)}</span>
      </div>
    );
  if ("Emf" in setup)
    return (
      <div className="fields">
        <label className="wide">
          <b>Frequência</b>
          <EditText label="The frequency these beeps stand for in the compêndio" placeholder="a do compêndio" value={setup.Emf.frequency} onCommit={(frequency) => onChange({ Emf: { frequency } })} />
        </label>
      </div>
    );
  if ("Thermometer" in setup)
    return (
      <div className="segmented" role="group" aria-label="The point against the room">
        {READINGS.map(([reading, name]) => (
          <button key={reading} disabled={readOnly} aria-pressed={setup.Thermometer.reading === reading} className={setup.Thermometer.reading === reading ? "on" : ""} onClick={() => onChange({ Thermometer: { reading } })}>
            {name}
          </button>
        ))}
      </div>
    );
  const { phrases, decoys } = setup.Radio;
  const set = (next: Partial<typeof setup.Radio>) => onChange({ Radio: { phrases, decoys, ...next } });
  const real = phrases.reduce((n, p) => n + p.length, 0);
  const label = "Word groups in the right order, with / between them";
  return (
    <div className="radio">
      {phrases.map((p, i) => (
        <div key={i} className="fields">
          <label className="wide">
            <b>Frase {i + 1}</b>
            <EditText
              multiline
              label={label}
              value={line(p)}
              onCommit={(text) => set({ phrases: groups(text).length ? replace(phrases, i, () => groups(text)) : without(phrases, i) })}
            />
          </label>
        </div>
      ))}
      {(adding || (!phrases.length && !readOnly)) && (
        <div className="fields">
          <label className="wide">
            <b>Frase {phrases.length + 1}</b>
            <EditText
              key={phrases.length}
              multiline
              autoFocus={adding}
              label={label}
              placeholder="ela ainda / está viva / no porão"
              value=""
              onCommit={(text) => {
                setAdding(false);
                if (groups(text).length) set({ phrases: [...phrases, groups(text)] });
              }}
              onLeave={() => setAdding(false)}
            />
          </label>
        </div>
      )}
      {(decoys.length > 0 || !readOnly) && (
        <div className="fields">
          <label className="wide">
            <b>Falsos</b>
            <EditText multiline label="False word groups, with / between them" placeholder="nunca mais / o padre" value={line(decoys)} onCommit={(text) => set({ decoys: groups(text) })} />
          </label>
        </div>
      )}
      {phrases.length > 0 && !adding && !readOnly && (
        <button className="text-button" onClick={() => setAdding(true)}>
          + Frase
        </button>
      )}
      {real > 0 && (
        <table className="results" title="Word groups to hand out, by the result of the Tecnologia roll">
          <tbody>
            <tr>
              <th>Tecnologia</th>
              {RADIO_RESULTS.map(([result]) => (
                <th key={result}>{result}</th>
              ))}
            </tr>
            <tr>
              <th>Conjuntos</th>
              {RADIO_RESULTS.map(([result, less]) => (
                <td key={result}>{real + Math.max(0, decoys.length - less)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
