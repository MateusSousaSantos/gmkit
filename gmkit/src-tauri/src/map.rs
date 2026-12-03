//! Map data model. See design/map-data.md.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const CHUNK_SIZE: i32 = 32;
const CHUNK_CELLS: usize = (CHUNK_SIZE * CHUNK_SIZE) as usize;

/// Unique within its layer.
pub type TerrainId = u16;
pub type LayerId = u32;
/// Image id in the shared library: `builtin:<kind>/<id>` or a content hash (design/library.md).
pub type LibraryId = String;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TileCoord(pub i32, pub i32);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ChunkCoord(pub i32, pub i32);

impl TileCoord {
    /// Chunk holding this tile and the tile's index inside it (row-major).
    pub fn split(self) -> (ChunkCoord, usize) {
        let chunk = ChunkCoord(self.0.div_euclid(CHUNK_SIZE), self.1.div_euclid(CHUNK_SIZE));
        let index = self.1.rem_euclid(CHUNK_SIZE) * CHUNK_SIZE + self.0.rem_euclid(CHUNK_SIZE);
        (chunk, index as usize)
    }
}

/// The data grid: one terrain per cell. Display tiles are derived (design/dual-grid.md).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(try_from = "Vec<Option<TerrainId>>", into = "Vec<Option<TerrainId>>")]
pub struct Chunk(Vec<Option<TerrainId>>);

impl Default for Chunk {
    fn default() -> Self {
        Self(vec![None; CHUNK_CELLS])
    }
}

impl TryFrom<Vec<Option<TerrainId>>> for Chunk {
    type Error = String;
    fn try_from(tiles: Vec<Option<TerrainId>>) -> Result<Self, String> {
        match tiles.len() {
            CHUNK_CELLS => Ok(Self(tiles)),
            n => Err(format!("chunk has {n} cells, expected {CHUNK_CELLS}")),
        }
    }
}

impl From<Chunk> for Vec<Option<TerrainId>> {
    fn from(chunk: Chunk) -> Self {
        chunk.0
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Terrain {
    pub id: TerrainId,
    pub name: String,
    pub atlas: Option<LibraryId>,
    /// Fallback look when there is no atlas, 0xRRGGBB.
    pub color: u32,
    pub blocks_light: bool,
    pub blocks_move: bool,
    /// Grouping for pickers, e.g. "natural", "city", "house".
    #[serde(default)]
    pub tag: String,
    /// This map's chance of each `_variants` tile, row by row; `None` = library default
    /// (design/tile-variety.md, section C).
    #[serde(default)]
    pub variant_weights: Option<Vec<u32>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Layer {
    pub id: LayerId,
    pub name: String,
    pub visible: bool,
    pub opacity: f32,
    /// Strength of the world-space noise tint, 0–1 (design/tile-variety.md).
    #[serde(default = "full")]
    pub variation: f32,
    pub gm_only: bool,
    /// Editor guard: no painting, removing or reordering. See design/layers-ui.md.
    #[serde(default)]
    pub locked: bool,
    /// Order is draw priority, index 0 = bottom.
    #[serde(default)]
    pub terrains: Vec<Terrain>,
    #[serde(with = "chunk_list")]
    pub tiles: HashMap<ChunkCoord, Chunk>,
}

impl Layer {
    pub fn new(id: LayerId, name: impl Into<String>, terrains: Vec<Terrain>) -> Self {
        Self {
            id,
            name: name.into(),
            visible: true,
            opacity: 1.0,
            variation: 1.0,
            gm_only: false,
            locked: false,
            terrains,
            tiles: HashMap::new(),
        }
    }

    pub fn get(&self, pos: TileCoord) -> Option<TerrainId> {
        let (chunk, i) = pos.split();
        self.tiles.get(&chunk).and_then(|c| c.0[i])
    }

    pub fn terrain(&self, id: TerrainId) -> Option<&Terrain> {
        self.terrains.iter().find(|t| t.id == id)
    }

    /// Sets a cell, creating the chunk on first paint and dropping it once empty.
    pub fn set(&mut self, pos: TileCoord, tile: Option<TerrainId>) {
        let (coord, i) = pos.split();
        if tile.is_none() && !self.tiles.contains_key(&coord) {
            return;
        }
        let chunk = self.tiles.entry(coord).or_default();
        chunk.0[i] = tile;
        if tile.is_none() && chunk.0.iter().all(Option::is_none) {
            self.tiles.remove(&coord);
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Map {
    pub name: String,
    pub layers: Vec<Layer>,
    /// Seeds cosmetic randomness (noise tint, tile variants) so every view of the map looks the same.
    #[serde(default = "random_seed")]
    pub seed: u32,
    next_layer_id: LayerId,
}

fn full() -> f32 {
    1.0
}

/// Not cryptographic; only needs to differ between maps.
fn random_seed() -> u32 {
    use std::hash::{BuildHasher, RandomState};
    RandomState::new().hash_one(std::time::SystemTime::now()) as u32
}

impl Map {
    /// A new map with one layer using `terrains`.
    pub fn new(terrains: Vec<Terrain>) -> Self {
        Self {
            name: "Untitled".into(),
            layers: vec![Layer::new(1, "Ground", terrains)],
            seed: random_seed(),
            next_layer_id: 2,
        }
    }

    pub fn layer(&self, id: LayerId) -> Option<&Layer> {
        self.layers.iter().find(|l| l.id == id)
    }

    pub fn layer_mut(&mut self, id: LayerId) -> Option<&mut Layer> {
        self.layers.iter_mut().find(|l| l.id == id)
    }

    pub fn alloc_layer_id(&mut self) -> LayerId {
        self.next_layer_id += 1;
        self.next_layer_id - 1
    }
}

/// Chunk maps serialize as `[[coord, tiles], ...]` so JSON (string-keyed maps only) can carry them.
mod chunk_list {
    use super::{Chunk, ChunkCoord};
    use serde::{Deserialize, Deserializer, Serializer};
    use std::collections::HashMap;

    pub fn serialize<S: Serializer>(map: &HashMap<ChunkCoord, Chunk>, s: S) -> Result<S::Ok, S::Error> {
        s.collect_seq(map.iter())
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<HashMap<ChunkCoord, Chunk>, D::Error> {
        Ok(Vec::<(ChunkCoord, Chunk)>::deserialize(d)?.into_iter().collect())
    }
}

/// Terrains for tests: ids 0–3 are floors, 4 is a wall.
#[cfg(test)]
pub fn test_terrains() -> Vec<Terrain> {
    (0..5)
        .map(|id| Terrain {
            id,
            name: format!("t{id}"),
            atlas: None,
            color: 0,
            blocks_light: id == 4,
            blocks_move: id == 4,
            tag: String::new(),
            variant_weights: None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn negative_coords_split_correctly() {
        assert_eq!(TileCoord(-1, -1).split(), (ChunkCoord(-1, -1), 1023));
        assert_eq!(TileCoord(32, 0).split(), (ChunkCoord(1, 0), 0));
    }

    #[test]
    fn empty_chunks_are_dropped() {
        let mut layer = Layer::new(1, "a", test_terrains());
        layer.set(TileCoord(5, 5), Some(1));
        assert_eq!(layer.tiles.len(), 1);
        layer.set(TileCoord(5, 5), None);
        assert!(layer.tiles.is_empty());
    }
}
