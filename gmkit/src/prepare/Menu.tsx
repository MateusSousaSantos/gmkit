import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

/** A list opened from the card; a click outside or Esc closes it, and Esc does nothing else. */
export function Menu({ className = "", onClose, children }: { className?: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // In a panel too short for all of it, its first items show.
    const el = ref.current!;
    const panel = el.closest(".sidebar-scroll");
    el.scrollIntoView({ block: panel && el.offsetHeight > panel.clientHeight ? "start" : "nearest" });
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close.current();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  return (
    <div ref={ref} className={`card-menu ${className}`} role="menu">
      {children}
    </div>
  );
}
