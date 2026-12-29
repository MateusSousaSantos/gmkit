import { ClipboardList, Pencil } from "lucide-react";
import { EditScreen } from "../editor/EditScreen";
import { PrepareScreen } from "../prepare/PrepareScreen";
import type { MapMode } from "./session";

/** Every map mode, in top bar order; the first one opens with the map (design/modes.md). */
export const MODES: MapMode[] = [
  { id: "edit", label: "Edit", icon: Pencil, title: "Build the map: tiles, props, lights, areas", Screen: EditScreen },
  { id: "prepare", label: "Prepare", icon: ClipboardList, title: "Get the map ready for play: points of interest", Screen: PrepareScreen },
];
