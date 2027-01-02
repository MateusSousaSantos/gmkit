import { useState } from "react";
import type { PointerEvent } from "react";
import { Plus } from "lucide-react";
import { characterName, newCharacter } from "../map/characters";
import type { Character, CharacterId, SessionCardOf } from "../map/types";
import { TokenCard } from "../prepare/TokenCard";
import { TokenFace } from "../prepare/TokenFace";
import { onBoard } from "./edits";
import type { SessionStore } from "./store";

interface Props {
  store: SessionStore;
  selected: CharacterId | null;
  onSelect(id: CharacterId | null): void;
  /** Opens a player's ficha. */
  onOpenSheet(id: CharacterId): void;
  onPress(e: PointerEvent, of: SessionCardOf, name: string): void;
  run(p: Promise<unknown>): void;
}

/** The players with their PV and PD, then the NPCs, and the token card of the selected one. */
export function CharactersTab({ store, selected, onSelect, onOpenSheet, onPress, run }: Props) {
  /** Just added here: its name is typed at once. */
  const [added, setAdded] = useState<CharacterId | null>(null);
  const character = selected === null ? undefined : store.character(selected);

  const add = (kind: Character["kind"]) => {
    const c = newCharacter(store, kind);
    run(store.saveCharacter(null, c));
    setAdded(c.id);
    onSelect(c.id);
    if (kind === "Pc") onOpenSheet(c.id);
  };
  const row = (c: Character) => (
    <li
      key={c.id}
      className={`area-row${c.id === selected ? " on" : ""}`}
      title={c.kind === "Pc" ? "Click for the ficha, drag onto the board" : "Drag it onto the board"}
      onPointerDown={(e) => onPress(e, { Character: c.id }, characterName(c))}
      onClick={() => {
        onSelect(c.id);
        if (c.kind === "Pc") onOpenSheet(c.id);
      }}
    >
      <TokenFace cast={store} character={c} size={30} />
      <span className="name">
        <b>{characterName(c)}</b>
        <span className="role">{c.kind === "Pc" ? c.sheet?.player : c.role}</span>
      </span>
      {!onBoard(store.data, { Character: c.id }) && <span className="tag not-placed">not on the board</span>}
      {c.kind === "Pc" && c.sheet ? (
        <>
          <span className="pool-count">
            PV <b>{c.sheet.pv.now}</b>/{c.sheet.pv.max}
          </span>
          <span className="pool-count">
            PD <b>{c.sheet.pd.now}</b>/{c.sheet.pd.max}
          </span>
        </>
      ) : (
        c.on !== null && <span className="tag">{store.map(c.on)?.name}</span>
      )}
    </li>
  );
  const group = (kind: Character["kind"], title: string, label: string) => (
    <section>
      <div className="section-head">
        <h2>{title}</h2>
        <button className="icon labelled" title={`Add a${kind === "Pc" ? " player with an empty ficha" : "n NPC"}`} onClick={() => add(kind)}>
          <Plus size={14} /> {label}
        </button>
      </div>
      <ul className="token-list">{store.characters.filter((c) => c.kind === kind).map(row)}</ul>
    </section>
  );

  return (
    <>
      <div className="tokens-tab session-characters">
        {group("Pc", "Players", "Player")}
        {group("Npc", "NPCs", "NPC")}
        {!store.characters.length && <p className="note">Add the players and everyone they can meet. Maps you add bring their own.</p>}
      </div>
      {character && (
        <TokenCard
          key={character.id}
          cast={store}
          character={character}
          // A player's name is typed on the ficha that opened with it.
          fresh={character.id === added && character.kind === "Npc"}
          snap={false}
          onCopy={(copy) => {
            // Its token stays on the map; the copy is placed in Prepare.
            run(store.saveCharacter(null, { ...copy, at: null, on: null }));
            onSelect(copy.id);
          }}
          onDelete={() => {
            onSelect(null);
            run(store.saveCharacter(character, null));
          }}
          run={run}
        />
      )}
    </>
  );
}
