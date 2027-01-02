import type { Character, CharacterId } from "./types";

/** Whoever holds characters and their pictures: the open map, or a session. */
export interface Cast {
  readonly characters: Character[];
  character(id: CharacterId): Character | undefined;
  /** Shows a change that Rust does not have yet. */
  setCharacter(id: CharacterId, character: Character | null): void;
  /** Adds, changes or deletes one; shown at once and put back if Rust refuses. */
  saveCharacter(old: Character | null, next: Character | null): Promise<unknown>;
  /** `applied`: what is shown is what Rust has. */
  subscribe(l: { applied?(): void }): () => void;
  readPicture(file: string): Promise<Blob>;
  /** Copies an image in; resolves to its name there. */
  importPicture(path: string): Promise<string>;
}
