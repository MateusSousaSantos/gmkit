import type { Cast } from "../../map/cast";
import type { Character, Pool, Sheet } from "../../map/types";
import { Boxes } from "./Boxes";
import { PoolBar } from "./PoolBar";
import type { PoolName } from "./PoolBar";
import "./sheet.css";
import "./stats.css";

/** PV, PD and the boxes of a player's abilities, changed where they are shown. Goes in a `.perfil`, which gives its color. */
export function PlayerStats({ cast, character, sheet, run }: { cast: Cast; character: Character; sheet: Sheet; run(p: Promise<unknown>): void }) {
  const edit = (change: Partial<Sheet>) => {
    const old = cast.character(character.id);
    if (old?.sheet) run(cast.saveCharacter(old, { ...old, sheet: { ...old.sheet, ...change } }));
  };
  return (
    <div className="player-stats">
        <div className="pools">
          <PoolBar name="PV" pool={sheet.pv} size="small" onChange={(pv) => edit({ pv })} />
          <PoolBar name="PD" pool={sheet.pd} size="small" onChange={(pd) => edit({ pd })} />
        </div>
        {sheet.abilities.map(
          (a, i) =>
            a.counter && (
              <div key={i} className="counter">
                <span>{a.name}</span>
                <Boxes {...a.counter} label={a.name} onChange={(now) => edit({ abilities: sheet.abilities.map((b, j) => (j === i ? { ...b, counter: { ...a.counter!, now } } : b)) })} />
              </div>
            ),
        )}
    </div>
  );
}

/** "PV 12/18", on a row of a list. */
export const PoolCount = ({ name, pool }: { name: PoolName; pool: Pool }) => (
  <span className="pool-count">
    {name} <b>{pool.now}</b>/{pool.max}
  </span>
);
