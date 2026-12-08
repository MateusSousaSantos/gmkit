import { Check } from "lucide-react";

interface Props {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
  /** Tooltip explaining what the option does. */
  title?: string;
  disabled?: boolean;
}

/** A labelled on/off toggle styled as a button with a check box. */
export function CheckButton({ label, checked, onChange, title, disabled }: Props) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      className={`check-button${checked ? " checked" : ""}`}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="box">{checked && <Check size={12} strokeWidth={3} />}</span>
      {label}
    </button>
  );
}
