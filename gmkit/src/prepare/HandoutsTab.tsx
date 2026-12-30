import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { AreaId, Handout, MapObject, ObjectId, Point } from "../map/types";
import { EditText } from "./EditText";
import { Cut } from "./Fields";
import { useHandout } from "./Handout";
import { Menu } from "./Menu";
import { editArea, editPoint } from "./edits";
import { handoutList, kindOf, linkArea, linkObject, pickHandouts, removeHandout, renameHandout } from "./handouts";
import type { HandoutLink } from "./handouts";
import { replace } from "./list";

interface Props {
  mirror: MapMirror;
  /** Points of interest, by number. */
  points: MapObject[];
  /** The selected prop, if it isn't a point yet: it can be linked too. */
  prop?: MapObject;
  /** The point a prop becomes when it gets its first handout. */
  newPoint: Point;
  nameOf(o: MapObject): string;
  onSelect(id: ObjectId): void;
  onSelectArea(id: AreaId): void;
  run(p: Promise<unknown>): void;
}

/** Every handout of the map: add, rename, look at and remove them, and see or change where they are linked (design/prepare.md, Handouts). */
export function HandoutsTab(props: Props) {
  const { mirror, run } = props;
  const list = handoutList(mirror);
  return (
    <div className="handouts-tab">
      <button className="add-files" title="Images, audio and PDFs are copied into the map's folder" onClick={() => run(pickHandouts())}>
        <Plus size={14} /> Add files
      </button>
      {!list.length && <p className="note">Images, sounds and PDFs to give the players. Link each one to the area, point or prop where they find it.</p>}
      <ul>
        {list.map(({ handout, links }) => (
          <HandoutItem key={handout.file} {...props} handout={handout} links={links} />
        ))}
      </ul>
    </div>
  );
}

function HandoutItem({ mirror, points, prop, newPoint, nameOf, onSelect, onSelectArea, run, handout, links }: Props & { handout: Handout; links: HandoutLink[] }) {
  const { file, name } = handout;
  const [linking, setLinking] = useState(false);
  const h = useHandout(file, name, run);
  const thumb = useThumb(file);

  const unlink = (link: HandoutLink) => {
    const gone = (files: string[]) => files.filter((f) => f !== file);
    if ("area" in link) return editArea(mirror, link.area.id, (a) => ({ ...a, scene: { ...a.scene, handouts: gone(a.scene.handouts) } }));
    return editPoint(mirror, link.object.id, (p) =>
      link.tool === null ? { ...p, handouts: gone(p.handouts) } : { ...p, tools: replace(p.tools, link.tool, (t) => ({ ...t, files: gone(t.files) })) },
    );
  };
  const pick = (p: Promise<unknown>) => {
    setLinking(false);
    run(p);
  };
  // Where it isn't linked yet.
  const areas = mirror.areas.filter((a) => !a.scene.handouts.includes(file));
  const places = points.filter((o) => !o.point!.handouts.includes(file));

  return (
    <li>
      <button className="thumb" title={h.title} onClick={h.toggle}>
        {thumb ? <img src={thumb} alt="" /> : <h.Icon size={18} fill={h.filled ? "currentColor" : "none"} />}
      </button>
      <div className="body">
        <EditText label="Name" value={name} onCommit={(text) => text && run(renameHandout(handout, text))} />
        <div className="links">
          {links.map((link) => {
            const [key, text, select] =
              "area" in link
                ? [`a${link.area.id}`, link.area.name, () => onSelectArea(link.area.id)]
                : [
                    `o${link.object.id}-${link.tool}`,
                    `${link.object.point!.number} ${nameOf(link.object)}${link.tool === null ? "" : `, ${link.object.point!.tools[link.tool].name}`}`,
                    () => onSelect(link.object.id),
                  ];
            return (
              <span key={key} className="linked">
                <button className="text-button" title="Show it" onClick={select}>
                  {text}
                </button>
                <Cut title={`Unlink from ${text}`} onClick={() => run(unlink(link))} />
              </span>
            );
          })}
          <button className="text-button link-add" aria-haspopup="menu" onClick={() => setLinking(true)}>
            + Link
          </button>
        </div>
        {linking && (
          <Menu className="pick-menu" onClose={() => setLinking(false)}>
            <div className="menu-scroll">
              {prop && (
                <>
                  <h3>Selected prop</h3>
                  <button role="menuitem" onClick={() => pick(linkObject(mirror, prop.id, [file], newPoint))}>
                    {nameOf(prop)}
                  </button>
                </>
              )}
              {areas.length > 0 && <h3>Areas</h3>}
              {areas.map((a) => (
                <button key={a.id} role="menuitem" onClick={() => pick(linkArea(mirror, a.id, [file]))}>
                  {a.name}
                </button>
              ))}
              {places.length > 0 && <h3>Points of interest</h3>}
              {places.map((o) => (
                <button key={o.id} role="menuitem" onClick={() => pick(linkObject(mirror, o.id, [file]))}>
                  {o.point!.number} {nameOf(o)}
                </button>
              ))}
              {!prop && <p className="note">Select a prop on the map to link it too.</p>}
            </div>
          </Menu>
        )}
      </div>
      <button className="icon delete" title="Remove it from the map and everywhere it is linked" onClick={() => run(removeHandout(handout))}>
        <Trash2 size={14} />
      </button>
      {h.view}
    </li>
  );
}

/** A small picture of an image handout. */
function useThumb(file: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (kindOf(file) !== "image") return;
    let made: string | null = null;
    let alive = true;
    api
      .readHandout(file)
      .then((blob) => alive && setUrl((made = URL.createObjectURL(blob))))
      .catch(() => {}); // the icon stays; opening it says what is wrong
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file]);
  return url;
}
