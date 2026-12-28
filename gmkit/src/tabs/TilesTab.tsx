import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";
import type { MapMirror, LayerMirror } from "../map/mirror";
import type { OpeningTypeId, Plant, Terrain, TerrainId, WallTypeId } from "../map/types";
import type { TilesTarget } from "../editor/state";
import { samePlant } from "../map/plants";
import type { PlantBrush } from "../map/plants";
import { OpeningSwatch } from "./OpeningSwatch";
import { PlantSwatch } from "./PlantSwatch";
import { TerrainSwatch } from "./TerrainSwatch";
import { WallSwatch } from "./WallSwatch";
import { VariantsButton } from "./VariantWeights";

interface Props {
  mirror: MapMirror;
  /** The selected layer: its terrains and wall types are listed. */
  layer: LayerMirror | undefined;
  terrain: TerrainId;
  wallType: WallTypeId;
  openingType: OpeningTypeId;
  /** What Paint currently paints, to highlight its swatch; null with no tool, while erasing or in another tab's mode. */
  painting: TilesTarget | null;
  plants: PlantBrush;
  onPickTerrain(id: TerrainId): void;
  onPickWall(id: WallTypeId): void;
  onPickOpening(id: OpeningTypeId): void;
  /** `add`: puts it in or takes it out of the brush's mix, instead of being the only one. */
  onPickPlant(plant: Plant, add: boolean): void;
  onPlantBrush(brush: { size?: number; density?: number }): void;
  run(p: Promise<unknown>): void;
}

/** Tiles tab: the selected layer's tileset (terrains with variants get a variants badge), plants, walls, doors and windows (design/editor-tools.md, Sidebar tabs). */
export function TilesTab(props: Props) {
  const { mirror, layer, terrain, wallType, openingType, painting, plants, onPickTerrain, onPickWall, onPickOpening, onPickPlant, onPlantBrush, run } = props;
  /** Asks for a 128×128 PNG, adds it to the shared library and assigns it to the terrain. */
  const importAtlas = async (t: Terrain) => {
    const path = await open({ filters: [{ name: "Terrain atlas (4×4 tiles of 32px)", extensions: ["png"] }] });
    if (!path || !layer) return;
    run(api.importAtlas(path).then((atlas) => api.apply({ type: "EditTerrain", layer: layer.id, old: t, new: { ...t, atlas } })));
  };

  const swatches = [
    ...(layer?.grass_types ?? []).map((type) => ({ type, plant: { kind: "grass", id: type.id } as Plant })),
    ...(layer?.tree_types ?? []).map((type) => ({ type, plant: { kind: "tree", id: type.id } as Plant })),
  ];

  return (
    <>
      <section className="tileset">
        <h2>Tileset</h2>
        {Object.entries(Object.groupBy(layer?.terrains ?? [], (t) => t.tag || "other")).map(([tag, terrains]) => (
          <div key={tag}>
            <span className="tag">{tag}</span>
            <div className="swatches">
              {terrains!.map((t) => (
                <span key={t.id} className="swatch-wrap">
                  <TerrainSwatch
                    terrain={t}
                    selected={painting === "tiles" && terrain === t.id}
                    onSelect={() => onPickTerrain(t.id)}
                    onImport={() => importAtlas(t)}
                  />
                  {layer && <VariantsButton key={t.atlas} mirror={mirror} layer={layer.id} terrain={t} run={run} />}
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="plants">
        <h2>Plants</h2>
        <div className="swatches">
          {swatches.map(({ type, plant }) => (
            <PlantSwatch
              key={plant.kind + plant.id}
              type={type}
              picked={plants.mix.some((p) => samePlant(p, plant))}
              painting={painting === "plants"}
              onPick={(add) => onPickPlant(plant, add)}
            />
          ))}
        </div>
        <p className="hint">Ctrl + click to mix several.</p>
        <label className="field" title="Brush radius, in tiles">
          <span className="prop">Size</span>
          <input type="range" min={0.5} max={10} step={0.5} value={plants.size} onChange={(e) => onPlantBrush({ size: Number(e.target.value) })} />
          <span className="value">{plants.size}</span>
        </label>
        <label className="field" title="How thick the grass is and how close the trees stand; painting again with more fills the gaps">
          <span className="prop">Density</span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={Math.round(plants.density * 100)}
            onChange={(e) => onPlantBrush({ density: Number(e.target.value) / 100 })}
          />
          <span className="value">{Math.round(plants.density * 100)}%</span>
        </label>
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

      <section className="openings">
        <h2>Doors and windows</h2>
        {Object.entries(Object.groupBy(layer?.opening_types ?? [], (o) => (o.motion === "fixed" ? "windows" : "doors"))).map(([tag, types]) => (
          <div key={tag}>
            <span className="tag">{tag}</span>
            <div className="swatches">
              {types!.map((o) => (
                <OpeningSwatch key={o.id} type={o} selected={painting === "openings" && openingType === o.id} onSelect={() => onPickOpening(o.id)} />
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
