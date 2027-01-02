import { api } from "../map/api";
import type { MapPlan, SessionData, SessionMap } from "../map/api";
import type { Cast } from "../map/cast";
import { swap } from "../map/mirror";
import type { Character, CharacterId, SessionCommand, SessionMapId } from "../map/types";
import type { HandoutFiles } from "../prepare/Handout";
import { cardForNew } from "./edits";

/**
 * Frontend copy of the open session. Rust owns the truth and answers each edit with what really changed; until it
 * does, `data` already shows the edit.
 */
export class SessionStore implements Cast {
  /** What is on screen. */
  data: SessionData;
  /** What Rust has. */
  private saved: SessionData;
  /** Edits on their way to Rust, in order. */
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private listeners = new Set<{ changed?(): void; applied?(): void }>();
  private files = new Map<SessionMapId | null, HandoutFiles>();

  constructor(data: SessionData) {
    this.data = this.saved = data;
  }

  subscribe(l: { changed?(): void; applied?(): void }) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  get characters() {
    return this.data.characters;
  }

  character(id: CharacterId) {
    return this.data.characters.find((c) => c.id === id);
  }

  map(id: SessionMapId): SessionMap | undefined {
    return this.data.maps.find((m) => m.id === id);
  }

  plan(id: SessionMapId): MapPlan | undefined {
    return this.data.plans[this.data.maps.findIndex((m) => m.id === id)];
  }

  /** Where the handouts of a map are read from; null = the session's own. */
  handoutFiles(map: SessionMapId | null): HandoutFiles {
    let files = this.files.get(map);
    if (!files) this.files.set(map, (files = { read: (f) => api.readSessionHandout(map, f), open: (f) => api.openSessionHandout(map, f) }));
    return files;
  }

  setCharacter(id: CharacterId, character: Character | null) {
    this.show({ ...this.data, characters: swap(this.data.characters, id, character) });
  }

  /** A new player also gets a card beside the others. */
  saveCharacter(old: Character | null, next: Character | null) {
    return this.apply([{ type: "EditCharacter", old, new: next }, ...(old || next?.kind !== "Pc" ? [] : cardForNew(this.data, next))]);
  }

  readonly readPicture = api.readSessionPicture;
  readonly importPicture = api.importSessionPicture;

  /** Edits the session as one undo step. */
  apply(commands: SessionCommand[]): Promise<void> {
    if (!commands.length) return Promise.resolve();
    this.show(applied(this.data, commands));
    return this.send(() => api.applySession(commands));
  }

  undo = () => this.send(api.undoSession);
  redo = () => this.send(api.redoSession);

  /** Reads it again after its maps changed. */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      this.saved = await api.openSession(this.saved.dir);
    });
  }

  /** Resolves once every edit sent so far was accepted or refused: the session's file is only read or changed elsewhere then. */
  settled(): Promise<unknown> {
    return this.queue;
  }

  private send(call: () => Promise<SessionCommand[]>) {
    return this.enqueue(async () => {
      this.saved = applied(this.saved, await call());
    });
  }

  /** One call at a time; once none is left, the screen shows what Rust has, also after an error. */
  private enqueue(call: () => Promise<void>): Promise<void> {
    this.pending++;
    const done = this.queue.then(call).finally(() => {
      if (--this.pending) return;
      this.show(this.saved);
      this.listeners.forEach((l) => l.applied?.());
    });
    this.queue = done.catch(() => {});
    return done;
  }

  private show(data: SessionData) {
    this.data = data;
    this.listeners.forEach((l) => l.changed?.());
  }
}

function applied(data: SessionData, commands: SessionCommand[]): SessionData {
  let { characters, handouts, board } = data;
  for (const cmd of commands) {
    const id = (item: { id: number } | null, old: { id: number } | null) => (item ?? old)!.id;
    if (cmd.type === "EditCharacter") characters = swap(characters, id(cmd.new, cmd.old), cmd.new);
    else if (cmd.type === "EditCard") board = { ...board, cards: swap(board.cards, id(cmd.new, cmd.old), cmd.new) };
    else if (cmd.type === "EditLine") board = { ...board, lines: swap(board.lines, id(cmd.new, cmd.old), cmd.new) };
    else {
      const rest = handouts.filter((h) => h.file !== (cmd.new ?? cmd.old)?.file);
      handouts = cmd.new ? [...rest, cmd.new] : rest;
    }
  }
  return { ...data, characters, handouts, board };
}
