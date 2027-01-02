import type { PointerEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../map/api";
import type { Handout, SessionCardOf, SessionMapId } from "../map/types";
import { EditText } from "../prepare/EditText";
import { useHandout, useThumb } from "../prepare/Handout";
import { pickFiles } from "../prepare/handouts";
import { handoutCard, onBoard } from "./edits";
import type { SessionStore } from "./store";

interface Props {
  store: SessionStore;
  onPress(e: PointerEvent, of: SessionCardOf, name: string): void;
  run(p: Promise<unknown>): void;
}

/** The session's own handouts, then each map's. Those of a map are renamed, linked and removed in its Prepare. */
export function SessionHandouts({ store, onPress, run }: Props) {
  const { data } = store;
  const add = async () => {
    const files = await pickFiles(api.importSessionHandout);
    await store.apply(files.map((h) => ({ type: "EditHandout", old: null, new: h })));
  };
  const list = (map: SessionMapId | null, handouts: Handout[]) => (
    <ul>
      {[...handouts]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .map((h) => (
          <Item key={h.file} store={store} map={map} handout={h} onPress={onPress} run={run} />
        ))}
    </ul>
  );
  return (
    <div className="handouts-tab">
      <button className="add-files" title="Images, audio and PDFs are copied into the session's folder" onClick={() => run(add())}>
        <Plus size={14} /> Add files
      </button>
      {data.handouts.length > 0 ? list(null, data.handouts) : <p className="note">Files for the whole session. Those of a map are listed under its name.</p>}
      {data.maps.map((m, i) =>
        data.plans[i].handouts.length ? (
          <section key={m.id}>
            <h2>{m.name}</h2>
            {list(m.id, data.plans[i].handouts)}
          </section>
        ) : null,
      )}
    </div>
  );
}

function Item({ store, map, handout, onPress, run }: Props & { map: SessionMapId | null; handout: Handout }) {
  const { file, name } = handout;
  const from = store.handoutFiles(map);
  const h = useHandout(file, name, run, from);
  const thumb = useThumb(file, from);
  const of = handoutCard(map, file);
  return (
    <li title="Drag it onto the board" onPointerDown={(e) => !(e.target as HTMLElement).closest("textarea, .delete, .dialog") && onPress(e, of, name)}>
      <button className="thumb" title={h.title} onClick={h.toggle}>
        {thumb ? <img src={thumb} alt="" draggable={false} /> : <h.Icon size={18} fill={h.filled ? "currentColor" : "none"} />}
      </button>
      <div className="body">
        {!onBoard(store.data, of) && <span className="tag not-placed">not on the board</span>}
        {map === null ? <EditText label="Name" value={name} onCommit={(text) => text && run(store.apply([{ type: "EditHandout", old: handout, new: { file, name: text } }]))} /> : <b>{name}</b>}
      </div>
      {map === null && (
        <button className="icon delete" title="Remove it from the session" onClick={() => run(store.apply([{ type: "EditHandout", old: handout, new: null }]))}>
          <Trash2 size={14} />
        </button>
      )}
      {h.view}
    </li>
  );
}
