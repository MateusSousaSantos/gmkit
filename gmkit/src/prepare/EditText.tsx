import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReadOnly } from "./readOnly";

interface Props {
  value: string;
  onCommit(text: string): void;
  /** What it is, for the tooltip and screen readers. */
  label: string;
  placeholder?: string;
  className?: string;
  /** Enter breaks the line instead of finishing. */
  multiline?: boolean;
  /** Only digits, at most this many. */
  digits?: number;
  /** Lets the card put the cursor here. */
  focusKey?: string;
  autoFocus?: boolean;
  /** Left without a change (e.g. an empty new row). */
  onLeave?(): void;
}

/** Text that is edited where it is read; on a read-only card, only the text. */
export function EditText(props: Props) {
  const { value, placeholder, className = "" } = props;
  if (!useReadOnly()) return <TextField {...props} />;
  // A title always says what it is of.
  const text = value || (className === "title" && placeholder);
  return text ? <div className={`edit-text ${className}`}>{text}</div> : null;
}

/** Grows with its lines, commits when left, Esc puts it back. */
function TextField({ value, onCommit, label, placeholder, className = "", multiline, digits, focusKey, autoFocus, onLeave }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const text = draft ?? value;
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const latest = useRef({ draft, value, onCommit });
  latest.current = { draft, value, onCommit };
  const commit = () => {
    const { draft, value, onCommit } = latest.current;
    latest.current.draft = null;
    if (draft === null || draft.trim() === value) return false;
    onCommit(draft.trim());
    return true;
  };
  // A click on the map can take the card away before the field loses focus.
  useEffect(() => () => void commit(), []);

  return (
    <textarea
      ref={ref}
      rows={1}
      className={`edit-text ${className}`}
      value={text}
      title={label}
      aria-label={label}
      placeholder={placeholder}
      data-focus={focusKey}
      autoFocus={autoFocus}
      spellCheck={false}
      inputMode={digits ? "numeric" : undefined}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(digits ? v.replace(/\D/g, "").slice(0, digits) : multiline ? v : v.replace(/\n/g, " "));
      }}
      onBlur={() => {
        const committed = commit();
        setDraft(null);
        if (!committed) onLeave?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          latest.current.draft = null;
          setDraft(null);
        } else if (e.key !== "Enter" || (multiline && !e.ctrlKey)) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}
