import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Upload } from "lucide-react";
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
  const [props, setProps] = useState<[LibraryId, LibraryEntry][]>([]);
  const load = () => api.libraryList().then((all) => setProps(Object.entries(all).filter(([, e]) => e.kind === "Prop")));
  useEffect(() => void load().catch(() => setProps([])), []);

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
      {props.length === 0 && <p className="note">No props in the library: add them to library/props/props.json, or import a PNG.</p>}
      {Object.entries(Object.groupBy(props, ([, e]) => e.tag || "other")).map(([tag, list]) => (
        <div key={tag}>
          <span className="tag">{tag}</span>
          <div className="prop-cards">
            {list!.map(([id, e]) => (
              <PropCard key={id} id={id} entry={e} onGrab={() => onStartPlace(propDraft(id, e))} />
            ))}
          </div>
        </div>
      ))}
      {selected !== null && <ObjectInspector key={selected} mirror={mirror} id={selected} onSelect={onSelect} run={run} />}
    </section>
  );
}

/** A library prop: its image (or color), name and a light dot if it emits light. Drag it onto the map. */
function PropCard({ id, entry, onGrab }: { id: LibraryId; entry: LibraryEntry; onGrab(): void }) {
  const url = useImageUrl(id);
  return (
    <div
      className="prop-card"
      title={`${entry.name}: drag onto the map to place it on the selected layer`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // no text selection while dragging
        onGrab();
      }}
    >
      <span className="thumb" style={{ backgroundColor: url ? undefined : hex(entry.color ?? 0x808080), backgroundImage: url && `url(${url})` }} />
      <span className="name">{entry.name}</span>
      {entry.light && <span className="dot" style={{ background: hex(entry.light.color) }} title="Emits light" />}
    </div>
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
