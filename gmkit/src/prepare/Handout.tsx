import { useEffect, useRef, useState } from "react";
import { Image, Play, Square, X } from "lucide-react";
import { api } from "../map/api";
import { VariantsDialog } from "../tabs/Variants";

const IMAGES = ["png", "jpg", "jpeg", "webp", "gif"];
const AUDIO = ["mp3", "ogg", "wav", "m4a", "flac", "opus"];
/** File types a tool can hold (maps.rs, HANDOUT_TYPES). */
export const HANDOUT_FILTERS = [
  { name: "Audio and images", extensions: [...AUDIO, ...IMAGES] },
  { name: "Audio", extensions: AUDIO },
  { name: "Images", extensions: IMAGES },
];

interface Props {
  name: string;
  onRemove(): void;
  run(p: Promise<unknown>): void;
}

/** Stops whatever is playing: one sound at a time. */
let stopCurrent: (() => void) | null = null;

/** A file on a tool: a click plays the sound or shows the image, to the GM only (design/prepare.md, Files). */
export function Handout({ name, onRemove, run }: Props) {
  const dot = name.lastIndexOf(".");
  const title = name.slice(0, dot);
  const image = IMAGES.includes(name.slice(dot + 1).toLowerCase());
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
    if (!image) {
      stopCurrent?.();
      stopCurrent = stop;
      const a = (audio.current = new Audio(url));
      a.onended = stop;
      run(a.play().catch((e) => {
        if (audio.current !== a) return; // stopped before it began
        stop();
        throw new Error(`${name} can't be played: ${e.message}`);
      }));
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
    if (!url || !image) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setUrl(null);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [url]);

  const toggle = () => {
    if (url) return setUrl(null);
    run(api.readHandout(name).then((blob) => alive.current && setUrl(URL.createObjectURL(blob))));
  };

  const Icon = image ? Image : url ? Square : Play;
  return (
    <div className="handout">
      <button className="link" title={image ? `Show ${name}` : url ? "Stop" : `Play ${name}`} onClick={toggle}>
        <Icon size={13} fill={image ? "none" : "currentColor"} />
        <span>{title}</span>
      </button>
      <button className="cut" title="Take the file off this tool" onClick={onRemove}>
        <X size={12} />
      </button>
      {image && url && (
        <VariantsDialog title={title} className="handout-dialog" onClose={() => setUrl(null)}>
          <img src={url} alt={title} />
        </VariantsDialog>
      )}
    </div>
  );
}
