import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { MapThumb } from "../home/MapThumb";
import { api } from "../map/api";
import type { MapEntry } from "../map/api";

/** Picks a map of the gallery to copy into the session. */
export function AddMapDialog({ onPick, onClose }: { onPick(map: MapEntry): void; onClose(): void }) {
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api
      .listMaps()
      .then(setMaps)
      .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <div className="backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog add-map-dialog" role="dialog" aria-label="Add map">
        <header>
          <h1>Add map</h1>
          <button className="icon" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </header>
        <p className="add-map-note">The session gets its own copy. What happens in it does not change the map in your gallery.</p>
        {error && <p className="home-error">{error}</p>}
        {maps?.length === 0 && <p className="add-map-note">There are no maps in the gallery yet.</p>}
        <div className="add-map-list">
          {maps?.map((m) => (
            <button key={m.dir} onClick={() => onPick(m)}>
              <span className="add-map-thumb">
                <MapThumb map={m} icon={24} />
              </span>
              <span className="add-map-name" title={m.name}>
                {m.name}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
