import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronDown, ChevronRight, Copy, Eye, EyeOff, ImagePlus, Plus, Trash2 } from "lucide-react";
import { api } from "../map/api";
import { copyOf, editCharacter, setCharacter, snapToken } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import { cropOf } from "../map/pictures";
import { TOKEN_SIZES } from "../map/types";
import type { Character, Picture } from "../map/types";
import { effectEntries, particlesFor } from "../tabs/EffectsTab";
import { DEFAULT_LIGHT, hex } from "../tabs/LightsTab";
import { LightFields, ParticleFields, useLibrary } from "../tabs/ObjectInspector";
import { DRAG_PX } from "./board/drag";
import { EditText } from "./EditText";
import { Cut } from "./Fields";
import { Menu } from "./Menu";
import { TokenFace, usePicture } from "./TokenFace";

/** File types a token's picture can be (maps.rs, PICTURE_TYPES). */
const IMAGES = ["png", "jpg", "jpeg", "webp", "gif"];
const FACE_PX = 56;
const MAX_ZOOM = 8;
/** The wheel has no end: a pause this long commits what it did, ms. */
const WHEEL_PAUSE = 400;

interface Props {
  mirror: MapMirror;
  character: Character;
  /** Just added: the cursor goes in its name. */
  fresh: boolean;
  snap: boolean;
  onCopy(copy: Character): void;
  onDelete(): void;
  run(p: Promise<unknown>): void;
}

/** A PC or NPC as one table, edited in place like a point of interest (design/tokens.md, Screen). */
export function TokenCard({ mirror, character: c, fresh, snap, onCopy, onDelete, run }: Props) {
  const library = useLibrary();
  const effects = effectEntries(library);
  const [adding, setAdding] = useState(false);
  /** The row whose settings are open. */
  const [opened, setOpened] = useState<"light" | "effect" | null>(null);

  // What Rust has: sliders and the picture's frame preview in the mirror, and commit on release.
  const committed = useRef(c);
  useEffect(() => mirror.subscribe({ applied: () => (committed.current = mirror.character(c.id) ?? committed.current) }), [mirror, c.id]);
  const preview = (change: Partial<Character>) => {
    const now = mirror.character(c.id);
    if (now) mirror.setCharacter(c.id, { ...now, ...change });
  };
  const commit = (change: Partial<Character> = {}) => {
    const now = mirror.character(c.id);
    if (now) run(setCharacter(mirror, committed.current, { ...now, ...change }));
  };
  const edit = (change: Partial<Character>) => run(editCharacter(mirror, c.id, change));

  const effect = c.particles && library[c.particles.effect];
  const toggle = (row: "light" | "effect") => setOpened(opened === row ? null : row);

  return (
    <div className="point-card token-card">
      <table>
        <colgroup>
          <col className="skill-col" />
          <col />
        </colgroup>
        <tbody className="top">
          <tr>
            <td colSpan={2}>
              <div className="who">
                <PictureFrame mirror={mirror} character={c} onPreview={(picture) => preview({ picture })} onCommit={() => commit()} onPick={(picture) => edit({ picture })} run={run} />
                <div>
                  <EditText className="title" label="Name" placeholder="Name" autoFocus={fresh} value={c.name} onCommit={(name) => edit({ name })} />
                  <EditText label="What it is, in a few words" placeholder="Who or what it is" value={c.role} onCommit={(role) => edit({ role })} />
                </div>
                <div className="segmented">
                  {(["Pc", "Npc"] as const).map((kind) => (
                    <button key={kind} className={c.kind === kind ? "on" : ""} aria-pressed={c.kind === kind} title={kind === "Pc" ? "A player's character" : "Played by the GM"} onClick={() => edit({ kind })}>
                      {kind.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="fields">
                <span className="ring">
                  {(!c.picture || c.picture.border) && (
                    <label title={c.picture ? "Color of the border" : "Color of the border and the letter"}>
                      {c.picture ? "Border" : "Color"}
                      <input type="color" value={hex(c.color)} onChange={(e) => preview({ color: parseInt(e.target.value.slice(1), 16) })} onBlur={() => commit()} />
                    </label>
                  )}
                  {c.picture && !c.picture.border && "Border"}
                  {c.picture && (
                    <button
                      className="text-button"
                      aria-pressed={c.picture.border}
                      title={c.picture.border ? "Show the picture without a border" : "Put a border around the picture"}
                      onClick={() => edit({ picture: { ...c.picture!, border: !c.picture!.border } })}
                    >
                      {c.picture.border ? "On" : "Off"}
                    </button>
                  )}
                </span>
                <label title="Tiles it covers">
                  Size
                  <select
                    value={c.size}
                    onChange={(e) => {
                      const size = Number(e.target.value);
                      edit({ size, at: c.at && snap ? snapToken(size, c.at) : c.at });
                    }}
                  >
                    {TOKEN_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s === 0.5 ? "½ × ½" : `${s} × ${s}`}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="icon labelled" aria-pressed={c.hidden} title={c.hidden ? "Show it to players" : "Hide it from players, with its light and effect"} onClick={() => edit({ hidden: !c.hidden })}>
                  {c.hidden ? <EyeOff size={14} /> : <Eye size={14} />} {c.hidden ? "Hidden from players" : "Players can see it"}
                </button>
                <span className="ends">
                  <button className="icon" title="Duplicate" onClick={() => onCopy(copyOf(mirror, c))}>
                    <Copy size={14} />
                  </button>
                  <button className="icon delete" title="Delete this character. Del only takes it off the map" onClick={onDelete}>
                    <Trash2 size={14} />
                  </button>
                </span>
              </div>
            </td>
          </tr>
        </tbody>

        <tbody className="seen">
          <tr>
            <td className="name">Descrição</td>
            <td>
              <EditText multiline label="What players see" placeholder="O que os jogadores veem" value={c.description} onCommit={(description) => edit({ description })} />
            </td>
          </tr>
        </tbody>

        {c.light && (
          <tbody className="light">
            <tr>
              <td className="name">Light</td>
              <td>
                <div className="part">
                  <button className="summary" aria-expanded={opened === "light"} title="Its settings" onClick={() => toggle("light")}>
                    {opened === "light" ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span className="swatch-dot" style={{ background: hex(c.light.color) }} />
                    <span>
                      Bright <b>{tenths(c.light.bright)}</b>
                    </span>
                    <span>
                      Dim <b>{tenths(c.light.dim)}</b>
                    </span>
                    {c.light.anim !== "None" && <span>{c.light.anim}</span>}
                  </button>
                  <OnButton on={c.light.on} onToggle={() => edit({ light: { ...c.light!, on: !c.light!.on } })} />
                </div>
                <Cut title="Remove the light" onClick={() => edit({ light: null })} />
              </td>
            </tr>
            {opened === "light" && (
              <tr className="settings">
                <td colSpan={2}>
                  <LightFields value={c.light} prop={false} onPreview={(light) => preview({ light })} onCommit={(light) => commit({ light })} />
                </td>
              </tr>
            )}
          </tbody>
        )}

        {c.particles && (
          <tbody className="effect">
            <tr>
              <td className="name">Effect</td>
              <td>
                <div className="part">
                  <button className="summary" aria-expanded={opened === "effect"} title="Its settings" onClick={() => toggle("effect")}>
                    {opened === "effect" ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <b>{effect?.name ?? c.particles.effect}</b>
                    <span>
                      Radius <b>{tenths(c.particles.radius)}</b>
                    </span>
                  </button>
                  <OnButton on={c.particles.on} onToggle={() => edit({ particles: { ...c.particles!, on: !c.particles!.on } })} />
                </div>
                <Cut title="Remove the effect" onClick={() => edit({ particles: null })} />
              </td>
            </tr>
            {opened === "effect" && (
              <tr className="settings">
                <td colSpan={2}>
                  <ParticleFields value={c.particles} effects={effects} offset={false} onPreview={(particles) => preview({ particles })} onCommit={(particles) => commit({ particles })} />
                </td>
              </tr>
            )}
          </tbody>
        )}

        <tbody className="notes">
          <tr>
            <td className="name">Descrição contextual</td>
            <td>
              <EditText multiline label="Only for the GM" placeholder="Só para você: o que quer, o que sabe e o que esconde" value={c.notes} onCommit={(notes) => edit({ notes })} />
            </td>
          </tr>
        </tbody>
      </table>

      {!(c.light && c.particles) && (
        <div className="add-row">
          <button aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding(true)}>
            <Plus size={14} /> Add
          </button>
          {adding && (
            <Menu onClose={() => setAdding(false)}>
              {!c.light && (
                <button
                  role="menuitem"
                  onClick={() => {
                    setAdding(false);
                    setOpened("light");
                    edit({ light: DEFAULT_LIGHT });
                  }}
                >
                  Light
                </button>
              )}
              {!c.particles && (
                <button
                  role="menuitem"
                  disabled={!effects.length}
                  onClick={() => {
                    const [id, fx] = effects.find(([e]) => e.endsWith("/smoke")) ?? effects[0];
                    setAdding(false);
                    setOpened("effect");
                    edit({ particles: particlesFor(id, fx.effect) });
                  }}
                >
                  Effect
                </button>
              )}
            </Menu>
          )}
        </div>
      )}
    </div>
  );
}

const tenths = (v: number) => Math.round(v * 10) / 10;

const OnButton = ({ on, onToggle }: { on: boolean; onToggle(): void }) => (
  <button className="text-button" aria-pressed={on} title={on ? "Switch it off" : "Switch it on"} onClick={onToggle}>
    {on ? "On" : "Off"}
  </button>
);

interface FrameProps {
  mirror: MapMirror;
  character: Character;
  /** While its frame is dragged or zoomed. */
  onPreview(picture: Picture): void;
  onCommit(): void;
  onPick(picture: Picture | null): void;
  run(p: Promise<unknown>): void;
}

/** The token's picture: click to choose it, or drop an image file on it; then drag and wheel frame it. */
function PictureFrame({ mirror, character, onPreview, onCommit, onPick, run }: FrameProps) {
  const el = useRef<HTMLButtonElement>(null);
  const { picture } = character;
  const image = usePicture(mirror, picture?.file ?? null);
  const [dropping, setDropping] = useState(false);
  const now = useRef({ picture, image, onPreview, onCommit, onPick, run });
  now.current = { picture, image, onPreview, onCommit, onPick, run };
  /** This press framed the picture, so it is not a click. */
  const framed = useRef(false);

  const take = (path: string) => now.current.run(api.importCharacterPicture(path).then((file) => now.current.onPick({ file, center: [0.5, 0.5], zoom: 1, border: now.current.picture?.border ?? true })));

  // Files dropped from the system come from the window, not the page.
  useEffect(() => {
    const over = ({ x, y }: { x: number; y: number }) => !!el.current?.contains(document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio));
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      setDropping(payload.type !== "leave" && payload.type !== "drop" && over(payload.position));
      if (payload.type === "drop" && payload.paths.length && over(payload.position)) take(payload.paths[0]);
    });
    return () => void stop.then((f) => f());
  }, []);

  // The wheel zooms (React's own listener can't stop the panel from scrolling).
  useEffect(() => {
    let timer: number | null = null;
    const commit = () => {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      now.current.onCommit();
    };
    const onWheel = (e: WheelEvent) => {
      const { picture, image, onPreview } = now.current;
      if (!picture || !image) return;
      e.preventDefault();
      onPreview(centered({ ...picture, zoom: Math.min(MAX_ZOOM, Math.max(1, picture.zoom * Math.exp(-e.deltaY * 0.0015))) }, image));
      if (timer !== null) clearTimeout(timer);
      timer = window.setTimeout(commit, WHEEL_PAUSE);
    };
    const button = el.current!;
    button.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      button.removeEventListener("wheel", onWheel);
      commit();
    };
  }, []);

  const press = (e: ReactPointerEvent<HTMLButtonElement>) => {
    framed.current = false;
    if (e.button !== 0 || !picture || !image) return;
    const [x, y] = [e.clientX, e.clientY];
    const button = e.currentTarget;
    const { side } = cropOf(picture, image.width, image.height);
    const move = (m: PointerEvent) => {
      if (!framed.current && Math.hypot(m.clientX - x, m.clientY - y) < DRAG_PX) return;
      framed.current = true;
      const px = side / FACE_PX; // image px per screen px
      const center: [number, number] = [picture.center[0] - ((m.clientX - x) * px) / image.width, picture.center[1] - ((m.clientY - y) * px) / image.height];
      now.current.onPreview(centered({ ...picture, center }, image));
    };
    const end = () => {
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", end);
      button.removeEventListener("pointercancel", end);
      if (framed.current) now.current.onCommit();
    };
    button.setPointerCapture(e.pointerId);
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
  };

  return (
    <span className="picture-frame">
      <button
        ref={el}
        className={dropping ? "dropping" : ""}
        title={picture ? "Drag and wheel to frame it, click to choose another" : "Choose a picture, or drop one here"}
        onPointerDown={press}
        onClick={() => {
          if (framed.current) return;
          run(open({ filters: [{ name: "Images", extensions: IMAGES }] }).then((path) => path && take(path)));
        }}
      >
        <TokenFace mirror={mirror} character={character} size={FACE_PX} />
        {!picture && <ImagePlus size={16} />}
      </button>
      {picture && <Cut title="Remove the picture" onClick={() => onPick(null)} />}
    </span>
  );
}

/** With its middle where the whole square is inside the image, so a drag back moves it at once. */
function centered(p: Picture, image: ImageBitmap): Picture {
  const { x, y, side } = cropOf(p, image.width, image.height);
  return { ...p, center: [(x + side / 2) / image.width, (y + side / 2) / image.height] };
}
