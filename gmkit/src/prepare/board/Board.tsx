import { useImperativeHandle, useRef } from "react";
import type { ReactNode, Ref } from "react";
import { areaColors } from "../../canvas/areas";
import type { MapMirror } from "../../map/mirror";
import type { Card, CardOf, MapObject, ObjectId, SkillType } from "../../map/types";
import type { OpenMap } from "../../modes/openMap";
import { hex } from "../../tabs/LightsTab";
import { handoutName } from "../handouts";
import { BoardCanvas, changeCard } from "./BoardCanvas";
import type { CanvasHandle, CardKind, CardState } from "./BoardCanvas";
import { AreaBody, CharacterBody, HandoutBody, MapBody, NoteBody, PointBody } from "./cards";
import { applyBoard, drawCommands, handoutLinks, missing, placeMissing, rowOf, sizeOf, widthOf } from "./edits";

/** What the sidebar asks of the board. */
export interface BoardHandle extends Pick<CanvasHandle<CardOf>, "place" | "show"> {
  placeMissing(): void;
}

interface Props {
  mirror: MapMirror;
  openMap: OpenMap;
  skills: SkillType[];
  nameOf(o: MapObject): string;
  selectedObject: ObjectId | null;
  /** A card was picked: the sidebar shows what it stands for. Null = nothing is picked. */
  onSelect(of: CardOf | null): void;
  onOpenMap(): void;
  run(p: Promise<unknown>): void;
  ref: Ref<BoardHandle>;
}

/** The GM's plan of the story: cards for what is on the map, notes, and lines between them (design/board.md). */
export function Board({ mirror, openMap, skills, nameOf, selectedObject, onSelect, onOpenMap, run, ref }: Props) {
  const canvas = useRef<CanvasHandle<CardOf>>(null);
  useImperativeHandle(ref, () => ({
    place: (of, x, y) => canvas.current?.place(of, x, y),
    show: (of) => canvas.current?.show(of),
    placeMissing: () =>
      run(
        placeMissing(mirror, canvas.current?.boxes() ?? []).then((commands) => {
          const done = applyBoard(mirror, commands);
          // Once they are drawn, so their real sizes count.
          requestAnimationFrame(() => canvas.current?.showAll());
          return done;
        }),
      ),
  }));

  const colors = areaColors(mirror);
  const kindOf = (of: CardOf): CardKind => {
    const name = of === "Map" ? "map" : Object.keys(of)[0].toLowerCase();
    return {
      name,
      width: widthOf(of),
      color: of !== "Map" && "Area" in of ? hex(colors.get(of.Area) ?? 0) : undefined,
      written: name === "note",
      fixed: name === "point",
    };
  };
  const body = (c: Card, { aim, ...writing }: CardState): ReactNode => {
    const { of } = c;
    if (of === "Map") return <MapBody mirror={mirror} picture={openMap.picture} selected={selectedObject} nameOf={nameOf} onOpen={onOpenMap} onSelect={(id) => onSelect({ Point: id })} />;
    if ("Area" in of) {
      const area = mirror.area(of.Area);
      return area && <AreaBody area={area} color={hex(colors.get(area.id) ?? area.color)} aim={aim} />;
    }
    if ("Point" in of) {
      const object = mirror.object(of.Point);
      return object?.point && <PointBody object={object} name={nameOf(object)} skills={skills} aim={aim} />;
    }
    if ("Character" in of) {
      const character = mirror.character(of.Character);
      return character && <CharacterBody cast={mirror} character={character} />;
    }
    if ("Handout" in of) return <HandoutBody name={handoutName(mirror, of.Handout)} file={of.Handout} run={run} />;
    return (
      <NoteBody
        text={of.Note}
        {...writing}
        // The card may have moved while it was being written.
        onCommit={(Note) => {
          const now = mirror.board.cards.find((k) => k.id === c.id);
          if (now) run(applyBoard(mirror, [changeCard(now, { of: { Note } })]));
        }}
      />
    );
  };

  return (
    <BoardCanvas<CardOf>
      ref={canvas}
      board={mirror.board}
      apply={(commands) => run(applyBoard(mirror, commands))}
      kindOf={kindOf}
      body={body}
      newNote={{ Note: "" }}
      sizeOf={sizeOf}
      links={handoutLinks(mirror)}
      rowOf={(end) => rowOf(mirror, end)}
      onDraw={(from, to) => {
        const { commands, line } = drawCommands(mirror, from, to);
        run(applyBoard(mirror, commands));
        return line;
      }}
      onSelect={onSelect}
      states={openMap.states}
      empty={`Drag areas, points, characters and handouts here from the list${missing(mirror).length > 1 ? ", or place them all at once" : ""}`}
    />
  );
}
