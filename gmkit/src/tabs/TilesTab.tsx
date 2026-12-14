import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";
import type { MapMirror, LayerMirror } from "../map/mirror";
import type { Terrain, TerrainId, WallTypeId } from "../map/types";
import { TerrainSwatch } from "./TerrainSwatch";
import { WallSwatch } from "./WallSwatch";
import { VariantsButton } from "./VariantWeights";

interface Props {
  mirror: MapMirror;
  /** The selected layer: its terrains and wall types are listed. */
  layer: LayerMirror | undefined;
  terrain: TerrainId;
  wallType: WallTypeId;
  /** What Paint currently paints, to highlight its swatch; null with no tool, while erasing or in another tab's mode. */
  painting: "tiles" | "walls" | null;
  onPickTerrain(id: TerrainId): void;
  onPickWall(id: WallTypeId): void;
  run(p: Promise<unknown>): void;
}

/** Tiles tab: the selected layer's tileset (with a Variants button for the painted terrain) and walls (design/editor-tools.md, Sidebar tabs). */
export function TilesTab({ mirror, layer, terrain, wallType, painting, onPickTerrain, onPickWall, run }: Props) {
  // Only a terrain being painted with counts as selected: no tool, Erase, walls or another tab's mode close the variants.
  const selectedTerrain = painting === "tiles" ? layer?.terrains.find((t) => t.id === terrain) : undefined;

  /** Asks for a 128×128 PNG, adds it to the shared library and assigns it to the terrain. */
  const importAtlas = async (t: Terrain) => {
    const path = await open({ filters: [{ name: "Terrain atlas (4×4 tiles of 32px)", extensions: ["png"] }] });
    if (!path || !layer) return;
    run(api.importAtlas(path).then((atlas) => api.apply({ type: "EditTerrain", layer: layer.id, old: t, new: { ...t, atlas } })));
  };

  return (
    <>
      <section className="tileset">
        <h2>Tileset</h2>
        {Object.entries(Object.groupBy(layer?.terrains ?? [], (t) => t.tag || "other")).map(([tag, terrains]) => (
          <div key={tag}>
            <span className="tag">{tag}</span>
            <div className="swatches">
              {terrains!.map((t) => (
                <TerrainSwatch
                  key={t.id}
                  terrain={t}
                  selected={painting === "tiles" && terrain === t.id}
                  onSelect={() => onPickTerrain(t.id)}
                  onImport={() => importAtlas(t)}
                />
              ))}
            </div>
          </div>
        ))}
        {layer && selectedTerrain && (
          <VariantsButton key={selectedTerrain.atlas} mirror={mirror} layer={layer.id} terrain={selectedTerrain} run={run} />
        )}
      </section>

      <section className="walls">
        <h2>Walls</h2>
        {Object.entries(Object.groupBy(layer?.wall_types ?? [], (w) => w.tag || "other")).map(([tag, walls]) => (
          <div key={tag}>
            <span className="tag">{tag}</span>
            <div className="swatches">
              {walls!.map((w) => (
                <WallSwatch key={w.id} wall={w} selected={painting === "walls" && wallType === w.id} onSelect={() => onPickWall(w.id)} />
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
