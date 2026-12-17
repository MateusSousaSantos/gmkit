import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";

/** Asks for a folder and makes it the maps folder; resolves to it, or null if cancelled. */
export async function chooseMapsFolder() {
  const dir = await open({ directory: true, title: "Choose a folder for your maps" });
  if (!dir) return null;
  await api.setMapsDir(dir);
  return dir;
}
