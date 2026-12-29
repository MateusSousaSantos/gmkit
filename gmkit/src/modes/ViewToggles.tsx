import { CloudFog, Grid3x3, House, Lightbulb, Sparkles, Trees } from "lucide-react";

/** What of the map is shown; every mode keeps its own. */
export interface ViewFlags {
  grid: boolean;
  lighting: boolean;
  roofs: boolean;
  effects: boolean;
  crowns: boolean;
  barrier: boolean;
}
export type ViewFlag = keyof ViewFlags;

/** Shift + key per view flag. */
export const VIEW_KEYS: Record<string, ViewFlag> = { g: "grid", l: "lighting", r: "roofs", f: "effects", t: "crowns", m: "barrier" };

const TOGGLES = [
  ["grid", Grid3x3, "Show grid (Shift+G)"],
  ["lighting", Lightbulb, "Preview lighting (Shift+L)"],
  ["roofs", House, "Show roofs (Shift+R)"],
  ["effects", Sparkles, "Animate particles and weather (Shift+F)"],
  ["crowns", Trees, "Show tree crowns (Shift+T)"],
  ["barrier", CloudFog, "Show the fog around the playable area (Shift+M)"],
] as const;

/** Row of view toggles at the top of a mode's sidebar. */
export function ViewToggles({ view, onToggle }: { view: ViewFlags; onToggle(flag: ViewFlag): void }) {
  return (
    <div className="map-options">
      {TOGGLES.map(([flag, Icon, title]) => (
        <button key={flag} className={`icon ${view[flag] ? "on" : ""}`} onClick={() => onToggle(flag)} title={title}>
          <Icon size={26} />
        </button>
      ))}
    </div>
  );
}
