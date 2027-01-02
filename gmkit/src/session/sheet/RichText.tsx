import { useState } from "react";
import type { ReactNode } from "react";
import type { Die } from "../../map/types";
import { EditText } from "../../prepare/EditText";
import { DieIcon } from "./DieIcon";
import { PoolSymbol } from "./PoolBar";

const PARTS = /(\*\*.+?\*\*|\{d(?:4|6|8|10|12|20)\}|\{P[VD]\})/gi;

/** `**bold**`, `{d8}`, `{PV}` and `{PD}` in a line. */
function line(text: string): ReactNode[] {
  return text.split(PARTS).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("**")) return <b key={i}>{part.slice(2, -2)}</b>;
    const name = part.slice(1, -1).toUpperCase();
    return name === "PV" || name === "PD" ? <PoolSymbol key={i} name={name} /> : <DieIcon key={i} die={name as Die} size={17} color="#c9cedb" />;
  });
}

/** Text with its marks drawn; a click edits it as plain text. Lines that start with "- " are choices, set apart. */
export function RichText({ value, label, placeholder, onCommit }: { value: string; label: string; placeholder: string; onCommit(text: string): void }) {
  const [writing, setWriting] = useState(false);
  if (writing || !value) {
    return (
      <div className="rich-text" onBlur={() => setWriting(false)}>
        <EditText multiline autoFocus={writing} label={`${label}. **bold**, {d8}, {PD} and {PV} are drawn; lines starting with - are choices`} placeholder={placeholder} value={value} onCommit={onCommit} />
      </div>
    );
  }
  return (
    <div className="rich-text" title="Click to edit" onClick={() => setWriting(true)}>
      {value.split("\n").map((l, i) => (
        <div key={i} className={l.startsWith("- ") ? "choice" : ""}>
          {l ? line(l.replace(/^- /, "")) : " "}
        </div>
      ))}
    </div>
  );
}
