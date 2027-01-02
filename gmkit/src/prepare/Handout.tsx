import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { FileText, Image, Play, Plus, Square } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import { VariantsDialog } from "../tabs/Variants";
import { Cut } from "./Fields";
import { Menu } from "./Menu";
import { useReadOnly } from "./readOnly";
import { handoutList, handoutName, kindOf, pickHandouts } from "./handouts";

type Run = (p: Promise<unknown>) => void;

/** Stops whatever is playing: one sound at a time. */
let stopCurrent: (() => void) | null = null;

/** Where handouts are read from; the same object on every render. */
export interface HandoutFiles {
  read(file: string): Promise<Blob>;
  /** Shows a PDF in the system's reader. */
  open(file: string): Promise<void>;
}
const OPEN_MAP: HandoutFiles = { read: api.readHandout, open: api.openHandout };

/** Shows a handout to the GM: plays a sound, shows an image, opens a PDF in the system's reader. `view` goes in the page. */
export function useHandout(file: string, name: string, run: Run, from = OPEN_MAP) {
  const kind = kindOf(file);
  /** Blob URL of the image being shown or the sound being played. */
  const [url, setUrl] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  // Leaving the card stops its sound.
  useEffect(() => {
    if (!url) return;
    const stop = () => setUrl(null);
    if (kind === "audio") {
      stopCurrent?.();
      stopCurrent = stop;
      const a = (audio.current = new Audio(url));
      a.onended = stop;
      run(
        a.play().catch((e) => {
          if (audio.current !== a) return; // stopped before it began
          stop();
          throw new Error(`${name} can't be played: ${e.message}`);
        }),
      );
    }
    return () => {
      const a = audio.current;
      audio.current = null;
      a?.pause();
      if (stopCurrent === stop) stopCurrent = null;
      URL.revokeObjectURL(url);
    };
  }, [url]);

  // Esc closes the image alone, not also the selection under it.
  useEffect(() => {
    if (!url || kind !== "image") return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setUrl(null);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [url]);

  const toggle = () => {
    if (kind === "pdf") return run(from.open(file));
    if (url) return setUrl(null);
    run(from.read(file).then((blob) => alive.current && setUrl(URL.createObjectURL(blob))));
  };
  const view: ReactNode = kind === "image" && url && (
    <VariantsDialog title={name} className="handout-dialog" onClose={() => setUrl(null)}>
      <img src={url} alt={name} />
    </VariantsDialog>
  );
  return {
    toggle,
    view,
    Icon: kind === "image" ? Image : kind === "pdf" ? FileText : url ? Square : Play,
    filled: kind === "audio",
    title: kind === "image" ? `Show ${name}` : kind === "pdf" ? `Open ${name} in the PDF reader` : url ? "Stop" : `Play ${name}`,
  };
}

/** The picture of an image handout. */
export function useThumb(file: string, from = OPEN_MAP) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (kindOf(file) !== "image") return;
    let made: string | null = null;
    let alive = true;
    from
      .read(file)
      .then((blob) => alive && setUrl((made = URL.createObjectURL(blob))))
      .catch(() => {}); // the icon stays; opening it says what is wrong
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file, from]);
  return url;
}

/** A linked handout on a card: a click shows it, to the GM only. */
function HandoutLinkRow({ file, name, onRemove, run }: { file: string; name: string; onRemove(): void; run: Run }) {
  const h = useHandout(file, name, run);
  return (
    <div className="handout">
      <button className="link" title={h.title} onClick={h.toggle}>
        <h.Icon size={13} fill={h.filled ? "currentColor" : "none"} />
        <span>{name}</span>
      </button>
      <Cut title="Unlink it here; it stays in Handouts" onClick={onRemove} />
      {h.view}
    </div>
  );
}

interface LinksProps {
  mirror: MapMirror;
  files: string[];
  onChange(files: string[]): void;
  run: Run;
}

export function HandoutLinks({ mirror, files, onChange, run }: LinksProps) {
  return files.map((f) => <HandoutLinkRow key={f} file={f} name={handoutName(mirror, f)} run={run} onRemove={() => onChange(files.filter((n) => n !== f))} />);
}

/** Links one of the map's handouts, or files picked now. */
export function HandoutMenu({ mirror, linked, onPick, onClose, run }: { mirror: MapMirror; linked: string[]; onPick(files: string[]): void; onClose(): void; run: Run }) {
  const others = handoutList(mirror).filter(({ handout }) => !linked.includes(handout.file));
  return (
    <Menu className="pick-menu" onClose={onClose}>
      <button
        role="menuitem"
        className="menu-new"
        onClick={() => {
          onClose();
          run(pickHandouts().then((files) => files.length && onPick(files)));
        }}
      >
        <Plus size={14} /> New from file
      </button>
      <div className="menu-scroll">
        {others.map(({ handout }) => (
          <button
            key={handout.file}
            role="menuitem"
            onClick={() => {
              onClose();
              onPick([handout.file]);
            }}
          >
            {handout.name}
          </button>
        ))}
      </div>
    </Menu>
  );
}

/** The handouts row of a scene or a point. */
export function HandoutsRow({ mirror, files, onChange, run }: LinksProps) {
  const [adding, setAdding] = useState(false);
  // Picking a file takes a while: what is linked by then counts.
  const latest = useRef({ files, onChange });
  latest.current = { files, onChange };
  const readOnly = useReadOnly();
  if (readOnly && !files.length) return null;
  return (
    <tbody className="handouts">
      <tr>
        <td className="name">Handouts</td>
        <td colSpan={2}>
          <HandoutLinks mirror={mirror} files={files} onChange={onChange} run={run} />
          {!readOnly && (
            <button className="text-button" aria-haspopup="menu" onClick={() => setAdding(true)}>
              + Handout
            </button>
          )}
          {adding && (
            <HandoutMenu
              mirror={mirror}
              linked={files}
              run={run}
              onClose={() => setAdding(false)}
              onPick={(picked) => latest.current.onChange([...latest.current.files, ...picked.filter((f) => !latest.current.files.includes(f))])}
            />
          )}
        </td>
      </tr>
    </tbody>
  );
}
