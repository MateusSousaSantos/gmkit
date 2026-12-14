import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Layers, X } from "lucide-react";

/**
 * Corner button on a card or swatch that has variants: a stack icon and the count.
 * Opens that thing's variants modal. Shared by props and tiles (design/editor-tools.md, Variants).
 */
export function VariantsBadge({ count, title, onOpen }: { count: number; title: string; onOpen(): void }) {
  return (
    <button
      className="variants-badge"
      title={title}
      // Opening the variants must not start a drag or select the card it sits on.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      <Layers size={12} />
      {count}
    </button>
  );
}

interface DialogProps {
  title: string;
  /** Extra class for the dialog box, e.g. its width. */
  className?: string;
  onClose(): void;
  children: ReactNode;
}

/** Modal above everything with a title and close button; Esc or a click outside closes it. */
export function VariantsDialog({ title, className, onClose, children }: DialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog variants-dialog ${className ?? ""}`} role="dialog" aria-label={title}>
        <header>
          <h1>{title}</h1>
          <button className="icon" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}
