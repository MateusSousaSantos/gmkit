// What each kind of card shows (design/board.md). They only read; the sidebar edits, and a note is written in place.
import { useEffect, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { Lock, Map as MapIcon } from "lucide-react";
import type { MapPicture } from "../../canvas/MapView";
import { characterName } from "../../map/characters";
import type { Cast } from "../../map/cast";
import type { MapMirror } from "../../map/mirror";
import type { Area, Character, MapObject, ObjectId, SkillType } from "../../map/types";
import { hex } from "../../tabs/LightsTab";
import { EditText } from "../EditText";
import { useHandout, useThumb } from "../Handout";
import type { HandoutFiles } from "../Handout";
import { TokenFace } from "../TokenFace";

type Run = (p: Promise<unknown>) => void;

/** Dots where a line can start: at a row's ends, or at the card's top and bottom. */
export function Ports({ row, sides }: { row?: string; sides: ("left" | "right" | "top" | "bottom")[] }) {
  return sides.map((side) => <span key={side} className={`port ${side}`} data-port={row ?? ""} title="Drag to draw a line" />);
}

const ENDS = ["left", "right"] as const;

/** A row a line can hold on to. */
function Clue({ row, name, dt, text, color, tool, aim }: { row: string; name: string; dt?: number | null; text: string; color?: string; tool?: boolean; aim: string | null }) {
  return (
    <tr data-row={row} className={`${tool ? "tool" : ""}${aim === row ? " aim" : ""}`} style={color ? ({ "--row": color } as CSSProperties) : undefined}>
      <td className="name">
        {name}
        <Ports row={row} sides={[...ENDS]} />
      </td>
      {dt !== undefined && <td className="dt">{dt ?? "–"}</td>}
      <td colSpan={dt === undefined ? 2 : 1}>{text}</td>
    </tr>
  );
}

export function PointBody({ object, name, skills, aim, onOpen }: { object: MapObject; name: string; skills: SkillType[]; aim: string | null; onOpen?(): void }) {
  const point = object.point!;
  return (
    <>
      <div className="head" data-row="head" onDoubleClick={onOpen}>
        <div>
          <b>
            {name}
            {point.access.length > 0 && <Lock size={12} aria-label="Behind an access challenge" />}
          </b>
          {point.summary && <p>{point.summary}</p>}
        </div>
        <span className="number">{point.number}</span>
        <Ports sides={[...ENDS]} />
      </div>
      <table>
        <tbody>
          {point.skills.flatMap((s, i) =>
            s.checks.map((c, j) => (
              <Clue key={`c${i}-${j}`} row={`c${i}-${j}`} name={s.name} dt={c.dt} text={c.info} color={hex(skills.find((k) => k.name === s.name)?.color ?? 0xb4b6ba)} aim={aim} />
            )),
          )}
          {point.tools.map((t, i) => (
            <Clue key={`t${i}`} row={`t${i}`} name={t.name} text={t.info} tool aim={aim} />
          ))}
        </tbody>
      </table>
      <Ports sides={["top", "bottom"]} />
    </>
  );
}

export function AreaBody({ area, color, aim, onOpen }: { area: Area; color: string; aim: string | null; onOpen?(): void }) {
  const clues = [
    ["Recap", "Recapitular", area.scene.recap],
    ["Share", "Compartilhar", area.scene.share],
  ].filter(([, , text]) => text);
  return (
    <>
      <div className="head" onDoubleClick={onOpen}>
        <span className="swatch-dot" style={{ background: color }} />
        <b>{area.name}</b>
      </div>
      {clues.length > 0 && (
        <table>
          <tbody>
            {clues.map(([row, name, text]) => (
              <Clue key={row} row={row} name={name} text={text} aim={aim} />
            ))}
          </tbody>
        </table>
      )}
      <Ports sides={["left", "right", "top", "bottom"]} />
    </>
  );
}

export function CharacterBody({ cast, character }: { cast: Cast; character: Character }) {
  return (
    <>
      <div className="head">
        <TokenFace cast={cast} character={character} size={40} />
        <div>
          <b>{characterName(character)}</b>
          {character.role && <p>{character.role}</p>}
        </div>
      </div>
      <Ports sides={["left", "right", "top", "bottom"]} />
    </>
  );
}

export function HandoutBody({ name, file, from, run }: { name: string; file: string; from?: HandoutFiles; run: Run }) {
  const h = useHandout(file, name, run, from);
  const picture = useThumb(file, from);
  return (
    <>
      {picture && <img src={picture} alt="" draggable={false} onDoubleClick={h.toggle} />}
      <div className="caption">
        <button className="icon" title={h.title} onClick={h.toggle}>
          <h.Icon size={14} fill={h.filled ? "currentColor" : "none"} />
        </button>
        <span>{name}</span>
      </div>
      <Ports sides={["left", "right", "top", "bottom"]} />
      {h.view}
    </>
  );
}

interface MapBodyProps {
  mirror: MapMirror;
  picture: RefObject<Promise<MapPicture | null> | null>;
  selected: ObjectId | null;
  nameOf(o: MapObject): string;
  onSelect(id: ObjectId): void;
  onOpen(): void;
}

/** The map as last seen, with its points where they are now. */
export function MapBody({ mirror, picture, selected, nameOf, onSelect, onOpen }: MapBodyProps) {
  const [shown, setShown] = useState<{ url: string; box: MapPicture } | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    void picture.current?.then((box) => {
      if (alive && box?.png) setShown({ url: (url = URL.createObjectURL(box.png)), box });
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [picture]);
  const points = mirror.allObjects().filter(({ object }) => object.point);
  return (
    <div onDoubleClick={onOpen} title="Double-click to go to the map">
      {shown && (
        <div className="picture">
          <img src={shown.url} alt="The whole map" draggable={false} />
          {points.map(({ object: o }) => {
            const { x0, y0, x1, y1 } = shown.box;
            const at = [(o.pos[0] - x0) / (x1 - x0), (o.pos[1] - y0) / (y1 - y0)];
            // Points outside the painted map have no place on its picture.
            if (at.some((v) => v < 0 || v > 1)) return null;
            return (
              <button
                key={o.id}
                className={`badge-point${o.id === selected ? " on" : ""}`}
                style={{ left: `${at[0] * 100}%`, top: `${at[1] * 100}%` }}
                title={nameOf(o)}
                onClick={() => onSelect(o.id)}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {o.point!.number}
              </button>
            );
          })}
        </div>
      )}
      <div className="caption">
        <MapIcon size={14} />
        <span>{mirror.settings.name}</span>
      </div>
      <Ports sides={["left", "right", "top", "bottom"]} />
    </div>
  );
}

export function NoteBody({ text, editing, onEdit, onCommit, onDone }: { text: string; editing: boolean; onEdit(): void; onCommit(text: string): void; onDone(): void }) {
  return (
    <div className="note-text" onDoubleClick={onEdit} onBlur={onDone}>
      {editing ? <EditText multiline autoFocus label="Note" placeholder="Write here" value={text} onCommit={onCommit} /> : text || <span className="empty">Double-click to write</span>}
      <Ports sides={["left", "right", "top", "bottom"]} />
    </div>
  );
}
