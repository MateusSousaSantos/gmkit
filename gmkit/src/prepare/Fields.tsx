// Small parts the card's rows are made of (design/prepare.md, Screen).
import { CircleHelp, X } from "lucide-react";
import { EditText } from "./EditText";
import { useReadOnly } from "./readOnly";

/** "DT 10": a number in a line of text; empty = not decided yet. */
export function NumField({ label, title, value, onChange }: { label: string; title: string; value: number | null; onChange(n: number | null): void }) {
  const empty = useReadOnly() && value === null;
  return (
    <label className="num-field">
      {label}
      <EditText digits={3} label={title} placeholder="–" value={value === null ? "" : String(value)} onCommit={(v) => onChange(v ? Number(v) : null)} />
      {empty && "–"}
    </label>
  );
}

/** Shows or hides the rule of a row. */
export function RuleButton({ on, onToggle }: { on: boolean; onToggle(): void }) {
  return (
    <button className="rule-button" aria-pressed={on} title={on ? "Hide the rule" : "Show the rule"} onClick={onToggle}>
      <CircleHelp size={13} />
    </button>
  );
}

export function Cut({ title, onClick }: { title: string; onClick(): void }) {
  if (useReadOnly()) return null;
  return (
    <button className="cut" title={title} onClick={onClick}>
      <X size={12} />
    </button>
  );
}
