import { useState } from "react";
import { EyeOff } from "lucide-react";
import { newCharacter } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import type { Character, CharacterId } from "../map/types";
import type { ToBoard } from "./PointsList";
import { TokenCard } from "./TokenCard";
import { TokenList } from "./TokenList";

interface Props {
  mirror: MapMirror;
  selected: CharacterId | null;
  onSelect(id: CharacterId | null): void;
  /** Selects it and brings it into view. */
  onShow(id: CharacterId): void;
  /** A row is being dragged: the token follows the pointer until dropped on the map. */
  onStartPlace(id: CharacterId): void;
  /** Tokens snap to the grid. */
  snap: boolean;
  board?: ToBoard;
  run(p: Promise<unknown>): void;
}

/** Every PC and NPC of the map, and the card of the selected one (design/tokens.md, Screen). */
export function TokensTab({ mirror, selected, onSelect, onShow, onStartPlace, snap, board, run }: Props) {
  /** Just added here: its name is typed at once. */
  const [added, setAdded] = useState<CharacterId | null>(null);
  const character = selected === null ? undefined : mirror.character(selected);

  const add = (c: Character) => {
    run(mirror.saveCharacter(null, c));
    setAdded(c.id);
    onSelect(c.id);
  };
  return (
    <>
      <div className="tokens-tab">
        <TokenList
          mirror={mirror}
          selected={selected === null ? [] : [selected]}
          onClick={onShow}
          onStartPlace={onStartPlace}
          onAdd={{ Pc: () => add(newCharacter(mirror, "Pc")), Npc: () => add(newCharacter(mirror, "Npc")) }}
          board={board}
          end={(c) => c.hidden && <EyeOff size={14} aria-label="Hidden from players" />}
        />
        {!mirror.characters.length && <p className="note">Add the players' characters and everyone they can meet, then drag them onto the map.</p>}
      </div>
      {character && (
        <TokenCard
          key={character.id}
          cast={mirror}
          character={character}
          fresh={character.id === added}
          snap={snap}
          onCopy={(copy) => {
            run(mirror.saveCharacter(null, copy));
            onSelect(copy.id);
          }}
          onDelete={() => {
            onSelect(null);
            run(mirror.saveCharacter(character, null));
          }}
          run={run}
        />
      )}
    </>
  );
}
