import { Eye, EyeOff, FileText, MapPinOff } from "lucide-react";
import { characterName } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import type { CharacterId } from "../map/types";
import { TokenCard } from "../prepare/TokenCard";
import { PlayerStats } from "../session/sheet/PlayerStats";
import { editTokens } from "./edits";

interface Props {
  mirror: MapMirror;
  selected: CharacterId[];
  onSelect(id: CharacterId): void;
  /** Just added: its name is typed at once. */
  added: CharacterId | null;
  snap: boolean;
  onOpenSheet(id: CharacterId): void;
  run(p: Promise<unknown>): void;
}

/** The selected token: a player's PV, PD and boxes, then its card; of several, what can be done to all. */
export function TokenPanel({ mirror, selected, onSelect, added, snap, onOpenSheet, run }: Props) {
  const tokens = selected.flatMap((id) => mirror.character(id) ?? []);
  if (!tokens.length) return <p className="note">Select a token. Shift + click selects several, which move together, also with the arrow keys.</p>;

  if (tokens.length > 1) {
    const hide = tokens.some((c) => !c.hidden);
    return (
      <div className="several-tokens">
        <p>{tokens.map(characterName).join(", ")}</p>
        <button onClick={() => run(editTokens(mirror, selected, (c) => (c.hidden === hide ? null : { hidden: hide })))}>
          {hide ? <EyeOff size={14} /> : <Eye size={14} />} {hide ? "Hide from players" : "Show to players"}
        </button>
        <button title="Del" disabled={!tokens.some((c) => c.at)} onClick={() => run(editTokens(mirror, selected, (c) => c.at && { at: null }))}>
          <MapPinOff size={14} /> Take off the map
        </button>
      </div>
    );
  }

  const [c] = tokens;
  return (
    <>
      {c.kind === "Pc" && c.sheet && (
        <section className={`perfil ${c.sheet.profile ?? ""}`}>
          <div className="section-head">
            <h2>{[c.sheet.profile, c.sheet.vocation].filter(Boolean).join(", ") || "Ficha"}</h2>
            <button className="icon labelled" title="Open the ficha" onClick={() => onOpenSheet(c.id)}>
              <FileText size={14} /> Ficha
            </button>
          </div>
          <PlayerStats cast={mirror} character={c} sheet={c.sheet} run={run} />
        </section>
      )}
      <TokenCard
        key={c.id}
        cast={mirror}
        character={c}
        fresh={c.id === added}
        snap={snap}
        onCopy={(copy) => {
          run(mirror.saveCharacter(null, copy));
          onSelect(copy.id);
        }}
        onDelete={() => run(mirror.saveCharacter(c, null))}
        run={run}
      />
    </>
  );
}
