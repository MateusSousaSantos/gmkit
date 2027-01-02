import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ImagePlus, X, ZoomIn, ZoomOut } from "lucide-react";
import type { Character, Crop, Picture } from "../../map/types";
import { IMAGES } from "../../prepare/TokenCard";
import { usePictureUrl } from "../../prepare/TokenFace";
import { useFileDrop } from "../../prepare/useFileDrop";
import type { SessionStore } from "../store";

const MAX_ZOOM = 8;
/** The wheel and the slider have no end: a pause this long saves what they did, ms. */
const PAUSE = 400;

interface Props {
  store: SessionStore;
  character: Character;
  onPick(picture: Picture | null): void;
  onCrop(crop: Crop): void;
  run(p: Promise<unknown>): void;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Where the frame starts along a side of `size` px when it sees `side` px of it; a side that fits whole is centered. */
const start = (center: number, size: number, side: number) => (size <= side ? (size - side) / 2 : clamp(center * size - side / 2, 0, size - side));

/** The square of a `w` × `h` image seen in the frame, px. Below zoom 1 it is larger than the image. */
function seen({ center, zoom }: Pick<Crop, "center" | "zoom">, w: number, h: number) {
  const side = Math.min(w, h) / zoom;
  return { x: start(center[0], w, side), y: start(center[1], h, side), side };
}

/** The character in a frame: drag moves the picture in it, the wheel or the slider zooms, out to the whole picture. */
export function Portrait({ store, character, onPick, onCrop, run }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const { picture } = character;
  const saved = character.sheet?.portrait ?? null;
  const url = usePictureUrl(store, picture?.file ?? null);
  const [size, setSize] = useState<{ url: string; w: number; h: number } | null>(null);
  /** While it is dragged or zoomed. */
  const [preview, setPreview] = useState<Crop | null>(null);
  const timer = useRef<number | null>(null);
  const dragging = useRef(false);

  const image = size && size.url === url ? size : null;
  // A crop is for one picture; another one starts around the token's face.
  const fits = [preview, saved].find((c) => c && c.file === picture?.file);
  const crop: Crop | null = picture && (fits ?? { file: picture.file, center: picture.center, zoom: 1 });
  /** Zoom at which the whole picture is in the frame. */
  const min = image ? Math.min(image.w, image.h) / Math.max(image.w, image.h) : 1;

  const now = useRef({ crop, image, min, onCrop });
  now.current = { crop, image, min, onCrop };

  const save = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (now.current.crop) now.current.onCrop(now.current.crop);
  };
  /** Shows a crop, with its middle where the frame really is, so a drag back moves it at once. */
  const show = (next: Crop) => {
    const { image, min } = now.current;
    if (!image) return;
    const zoom = clamp(next.zoom, min, MAX_ZOOM);
    const { x, y, side } = seen({ ...next, zoom }, image.w, image.h);
    const shown: Crop = { ...next, zoom, center: [(x + side / 2) / image.w, (y + side / 2) / image.h] };
    now.current.crop = shown;
    setPreview(shown);
  };
  const zoomTo = (zoom: number) => {
    if (!now.current.crop) return;
    show({ ...now.current.crop, zoom });
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = window.setTimeout(save, PAUSE);
  };

  // Saved, undone or changed elsewhere: what is stored shows again.
  useEffect(() => {
    if (timer.current === null && !dragging.current) setPreview(null);
  }, [saved]);

  // React's own wheel listener can't stop the page from scrolling.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const { crop, image } = now.current;
      if (!crop || !image) return;
      e.preventDefault();
      zoomTo(crop.zoom * Math.exp(-e.deltaY * 0.0015));
    };
    const frame = el.current!;
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      frame.removeEventListener("wheel", onWheel);
      if (timer.current !== null) save();
    };
  }, []);

  const press = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !crop || !image) return;
    const view = e.currentTarget;
    const [x, y] = [e.clientX, e.clientY];
    const px = seen(crop, image.w, image.h).side / view.clientWidth; // image px per screen px
    let moved = false;
    const move = (m: PointerEvent) => {
      moved = dragging.current = true;
      show({ ...crop, center: [crop.center[0] - ((m.clientX - x) * px) / image.w, crop.center[1] - ((m.clientY - y) * px) / image.h] });
    };
    const end = () => {
      view.removeEventListener("pointermove", move);
      view.removeEventListener("pointerup", end);
      view.removeEventListener("pointercancel", end);
      dragging.current = false;
      if (moved) save();
    };
    view.setPointerCapture(e.pointerId);
    view.addEventListener("pointermove", move);
    view.addEventListener("pointerup", end);
    view.addEventListener("pointercancel", end);
  };

  const take = async (path: string) => {
    const file = await store.importPicture(path);
    const bitmap = await createImageBitmap(await store.readPicture(file));
    // The token shows the face, which in a tall picture is near the top.
    const tall = bitmap.height > bitmap.width * 1.2;
    bitmap.close();
    onPick({ file, center: tall ? [0.5, 0.15] : [0.5, 0.5], zoom: tall ? 1.8 : 1, border: picture?.border ?? true });
  };
  const dropping = useFileDrop(el, (path) => run(take(path)));
  const choose = () => run(open({ filters: [{ name: "Images", extensions: IMAGES }] }).then((path) => (path ? take(path) : undefined)));

  const view = crop && image && seen(crop, image.w, image.h);
  const percent = (v: number) => `${(v / view!.side) * 100}%`;
  return (
    <div className="sheet-side">
      <div ref={el} className={`sheet-portrait${dropping ? " dropping" : ""}`}>
        {picture ? (
          <>
            <div className="sheet-view" title="Drag to move it, wheel to zoom" onPointerDown={press}>
              {url && (
                <img
                  src={url}
                  alt=""
                  draggable={false}
                  onLoad={(e) => setSize({ url, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                  style={view ? { width: percent(image!.w), height: percent(image!.h), left: percent(-view.x), top: percent(-view.y) } : { opacity: 0 }}
                />
              )}
            </div>
            <div className="sheet-portrait-actions">
              {crop && (
                <label title="Zoom; all the way left shows the whole picture">
                  <ZoomOut size={14} />
                  <input type="range" aria-label="Zoom" min={Math.log(min)} max={Math.log(MAX_ZOOM)} step="any" value={Math.log(crop.zoom)} onChange={(e) => zoomTo(Math.exp(Number(e.target.value)))} />
                  <ZoomIn size={14} />
                </label>
              )}
              <button title="Choose another picture, or drop one here" onClick={choose}>
                <ImagePlus size={14} /> Change
              </button>
              <button title="Remove the picture" onClick={() => onPick(null)}>
                <X size={14} /> Remove
              </button>
            </div>
          </>
        ) : (
          <button className="sheet-figure" title="Choose a picture, or drop one here" onClick={choose}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 4a4.6 5.4 0 010 10.8A4.6 5.4 0 0112 4zM2 24c0-6 4-8 10-8s10 2 10 8z" />
            </svg>
            <span>
              <ImagePlus size={18} />
              Add a picture
            </span>
          </button>
        )}
        <svg className="sheet-frame" viewBox="0 0 284 284" aria-hidden>
          <path d="M142 0l42 42h-84zM284 142l-42 42v-84zM142 284l-42-42h84zM0 142l42-42v84z" />
          <rect x="45" y="45" width="194" height="194" />
        </svg>
      </div>
    </div>
  );
}
