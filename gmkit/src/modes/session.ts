// What every map mode shares while a map is open (design/modes.md).
import { useEffect, useReducer } from "react";
import type { ComponentType, ReactNode, RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import type { Camera, MapPicture, MapView } from "../canvas/MapView";
import type { MapMirror } from "../map/mirror";

/** The open map, kept while the mode changes. */
export interface MapSession {
  mirror: MapMirror;
  /** The mode's map view while it is mounted. */
  view: RefObject<MapView | null>;
  /** Where the last mode left the camera; the next one starts there. */
  camera: RefObject<Camera | null>;
  /** The map as the last canvas showed it, for screens without one. */
  picture: RefObject<Promise<MapPicture | null> | null>;
  /** Each mode's own state by mode id, so coming back finds it as it was. */
  states: Map<string, unknown>;
  /** Runs a Rust call: clears the status, or shows the error. */
  run(p: Promise<unknown>): void;
  setStatus(message: string): void;
}

export interface ModeProps {
  session: MapSession;
  /** Puts the mode's own buttons in the top bar. */
  topBar(items: ReactNode): ReactNode;
}

/** One way of working on a map. To add a mode, write its screen and list it in modes.ts. */
export interface MapMode {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Tooltip of its top bar button. */
  title: string;
  /** Fills the grid areas `tools`, `canvas` and `panels` of the map screen (App.css); any may be left out. */
  Screen: ComponentType<ModeProps>;
}

/** `useReducer` whose state outlives the mode's screen; `resume` drops what must not survive (held keys, drags). */
export function useModeState<S, E>(session: MapSession, id: string, reduce: (s: S, e: E) => S, initial: S, resume: (s: S) => S) {
  const kept = session.states.get(id) as S | undefined;
  const [state, dispatch] = useReducer(reduce, kept, (k) => (k ? resume(k) : initial));
  useEffect(() => void session.states.set(id, state), [session, id, state]);
  return [state, dispatch] as const;
}
