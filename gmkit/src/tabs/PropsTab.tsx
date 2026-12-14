import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { open } from "@tauri-apps/plugin-dialog";
import { Layers, Upload, X } from "lucide-react";
import { api, libraryImage } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { LibraryEntry, LibraryId, ObjectDraft, ObjectId } from "../map/types";
import { ObjectInspector } from "./ObjectInspector";
import { hex } from "./LightsTab";

interface Props {
  mirror: MapMirror;
  /** A prop card was grabbed: it follows the pointer until dropped on the map. */
  onStartPlace(draft: ObjectDraft): void;
  selected: ObjectId | null;
  onSelect(id: ObjectId | null): void;
  run(p: Promise<unknown>): void;
}

/** A prop from the library as a new object, with the library's default light (design/hierarchy.md). */
const propDraft = (id: LibraryId, e: LibraryEntry): ObjectDraft => ({
  name: null,
  rotation: 0,
  scale: 1,
  hidden: false,
  sprite: id,
  light: e.light ?? null,
});

/**
 * Props tab (design/hierarchy.md): the library's props by tag, dragged onto the map to place
 * them on the selected layer, and the selected object's inspector (shared with the Lights tab).
 */
export function PropsTab({ mirror, onStartPlace, selected, onSelect, run }: Props) {
  const [library, setLibrary] = useState<Record<LibraryId, LibraryEntry>>({});
  const load = () => api.libraryList().then(setLibrary);
  // Variants are reached through their prop's card, not listed on their own.
  const props = Object.entries(library).filter(([, e]) => e.kind === "Prop" && !e.variant_of);
  useEffect(() => void load().catch(() => setLibrary({})), []);

  /** Copies a PNG into the user library as a prop. */
  const importProp = async () => {
    const path = await open({ filters: [{ name: "Prop image (32 px per tile)", extensions: ["png"] }] });
    if (path) run(api.importProp(path).then(load));
  };

  return (
    <section className="props">
      <div className="section-head">
        <h2>Props</h2>
        <button className="icon labelled" title="Add a PNG to the library as a prop" onClick={importProp}>
          <Upload size={14} /> Import
        </button>
      </div>
    {selected !== null && <ObjectInspector key={selected} mirror={mirror} id={selected} onSelect={onSelect} run={run} />}
      {props.length === 0 && <p className="note">No props in the library: add them to library/props/props.json, or import a PNG.</p>}
      {Object.entries(Object.groupBy(props, ([, e]) => e.tag || "other")).map(([tag, list]) => (
        <div key={tag}>
          <span className="tag">{tag}</span>
          <div className="prop-cards">
            {list!.map(([id, e]) => (
              <PropCard key={id} id={id} entry={e} library={library} onGrab={(sprite) => onStartPlace(propDraft(sprite, e))} />
            ))}
          </div>
        </div>
      ))}
  
    </section>
  );
}

/** The look picked on each prop card with variants, kept while the app runs (prop id → variant id). */
const pickedVariant = new Map<LibraryId, LibraryId>();

interface CardProps {
  id: LibraryId;
  entry: LibraryEntry;
  library: Record<LibraryId, LibraryEntry>;
  /** Called with the library id to place: the prop, or its picked variant. */
  onGrab(sprite: LibraryId): void;
}

/**
 * A library prop: a large thumbnail, its name and a light dot if it emits light. Drag it onto the map.
 * A prop with variants has a corner button that opens its looks in a modal (design/hierarchy.md).
 */
function PropCard({ id, entry, library, onGrab }: CardProps) {
  const variants = entry.prop_variants ?? [];
  const [picked, setPicked] = useState(() => pickedVariant.get(id) ?? variants[0] ?? id);
  const [open, setOpen] = useState(false);
  const look = library[picked]?.variant;
  const pick = (v: LibraryId) => {
    pickedVariant.set(id, v);
    setPicked(v);
  };
  return (
    <>
      <div
        className="prop-card"
        title={`${entry.name}${look ? ` (${look})` : ""}: drag onto the map to place it on the selected layer`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault(); // no text selection while dragging
          onGrab(picked);
        }}
      >
        <PropThumb id={picked} entry={library[picked] ?? entry} />
        <span className="name">{entry.name}</span>
        {look && <span className="look">{look}</span>}
        {entry.light && <span className="dot" style={{ background: hex(entry.light.color) }} title="Emits light" />}
        {variants.length > 0 && (
          <button
            className="variants-badge"
            title={`${variants.length} looks: choose one`}
            // Opening the looks must not start dragging the card it sits on.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setOpen(true)}
          >
            <Layers size={12} />
            {variants.length}
          </button>
        )}
      </div>
      {open && (
        <PropVariantsDialog
          prop={entry}
          library={library}
          selected={picked}
          onPick={(v) => {
            pick(v);
            setOpen(false);
          }}
          onGrab={(v) => {
            pick(v);
            setOpen(false);
            onGrab(v);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** A prop image fitted into a square; smooth when the art is scaled down (`size` given), crisp pixels otherwise. */
export function PropThumb({ id, entry }: { id: LibraryId; entry: LibraryEntry }) {
  const url = useImageUrl(id);
  return (
    <span
      className="thumb"
      style={{
        backgroundColor: url ? undefined : hex(entry.color ?? 0x808080),
        backgroundImage: url && `url(${url})`,
        imageRendering: entry.size ? "auto" : "pixelated",
      }}
    />
  );
}

interface DialogProps {
  prop: LibraryEntry;
  library: Record<LibraryId, LibraryEntry>;
  selected: LibraryId;
  onPick(id: LibraryId): void;
  /** Dragging a look out of the modal places it straight away; omit to only allow picking. */
  onGrab?(id: LibraryId): void;
  onClose(): void;
}

/** Every look of a prop as large thumbnails, above everything. Click picks one; Esc or a click outside closes. */
export function PropVariantsDialog({ prop, library, selected, onPick, onGrab, onClose }: DialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog prop-variants-dialog" role="dialog" aria-label={`${prop.name} looks`}>
        <header>
          <h1>{prop.name}</h1>
          <button className="icon" title="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <p className="note">{onGrab ? "Click a look to use it on the card, or drag it onto the map." : "Click a look to switch to it."}</p>
        <div className="prop-variants">
          {(prop.prop_variants ?? []).map((v) => (
            <button
              key={v}
              className={v === selected ? "prop-variant selected" : "prop-variant"}
              onClick={() => onPick(v)}
              onPointerDown={(e) => {
                if (!onGrab || e.button !== 0) return;
                // A press that moves becomes a drag onto the map; a press that doesn't stays a click.
                const [x0, y0] = [e.clientX, e.clientY];
                const move = (m: PointerEvent) => {
                  if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
                  window.removeEventListener("pointermove", move);
                  onGrab(v);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), { once: true });
              }}
            >
              <PropThumb id={v} entry={library[v] ?? prop} />
              <span className="name">{library[v]?.variant ?? v}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Object URL of a library image, or undefined while loading or if missing. */
export function useImageUrl(id: LibraryId | null) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!id) return setUrl(undefined);
    let objectUrl: string | undefined;
    let live = true;
    libraryImage(id)
      .then((blob) => live && setUrl((objectUrl = URL.createObjectURL(blob))))
      .catch(() => setUrl(undefined));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  return url;
}
