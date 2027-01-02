//! Map data model. See design/map-data.md.

use crate::board::{Board, ClueId};
use crate::sheet::Sheet;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const CHUNK_SIZE: i32 = 32;
const CHUNK_CELLS: usize = (CHUNK_SIZE * CHUNK_SIZE) as usize;

/// Unique within its layer.
pub type TerrainId = u16;
/// Unique within its layer.
pub type WallTypeId = u16;
/// A door or window type: unique within its layer.
pub type OpeningTypeId = u16;
/// A grass or tree type: unique within its layer and kind, from 1; 0 = none.
pub type PlantTypeId = u8;
pub type LayerId = u32;
/// Unique across the map, so an object keeps its id when it moves to another layer.
pub type ObjectId = u32;
pub type AreaId = u32;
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

/// The parts of the grid a cell owns for walls (design/walls.md).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Side {
    Top,
    Left,
    /// The cell's top-left grid vertex: a single wall piece on its own.
    Corner,
}

/// Where a wall piece sits: the top or left edge of `cell`, or its top-left corner.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct EdgeCoord {
    pub cell: TileCoord,
    pub side: Side,
}

impl EdgeCoord {
    pub fn top(x: i32, y: i32) -> Self {
        Self { cell: TileCoord(x, y), side: Side::Top }
    }

    pub fn left(x: i32, y: i32) -> Self {
        Self { cell: TileCoord(x, y), side: Side::Left }
    }

    /// Grid vertex (x, y).
    // pub fn corner(x: i32, y: i32) -> Self {
    //     Self { cell: TileCoord(x, y), side: Side::Corner }
    // }

    // /// The two grid vertices the edge joins; both are the vertex for a corner.
    // pub fn vertices(self) -> ((i32, i32), (i32, i32)) {
    //     let TileCoord(x, y) = self.cell;
    //     match self.side {
    //         Side::Top => ((x, y), (x + 1, y)),
    //         Side::Left => ((x, y), (x, y + 1)),
    //         Side::Corner => ((x, y), (x, y)),
    //     }
    // }

    /// Chunk of the owning cell and the edge's index in its `WallChunk`.
    fn split(self) -> (ChunkCoord, usize) {
        let (chunk, i) = self.cell.split();
        let offset = match self.side {
            Side::Top => 0,
            Side::Left => CHUNK_CELLS,
            Side::Corner => 2 * CHUNK_CELLS,
        };
        (chunk, i + offset)
    }
}

/// A wall piece, with the door or window in it if there is one (design/openings.md).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EdgeWall {
    pub ty: WallTypeId,
    /// Edges only: a corner piece has no room for one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening: Option<Opening>,
}

impl EdgeWall {
    /// A solid wall piece.
    pub fn new(ty: WallTypeId) -> Self {
        Self { ty, opening: None }
    }
}

/// A door or window in an edge wall (design/openings.md).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Opening {
    pub ty: OpeningTypeId,
    /// The hinges are at the edge's end (right or bottom) instead of its start; a sliding door slides that way.
    pub hinge_end: bool,
    /// Opens away from the cell that owns the edge: up for a top edge, left for a left edge.
    pub outward: bool,
    /// How far open, 0 (shut) to `MAX_OPEN`: degrees for a hinged door.
    pub open: u8,
}

/// A door all the way open.
pub const MAX_OPEN: u8 = 90;

/// How a door or window moves (design/openings.md).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    /// Never opens: a window.
    Fixed,
    /// One leaf turns on hinges at one end.
    Swing,
    /// Two leaves turn on hinges at both ends.
    Double,
    /// Slides into the wall beside it.
    Slide,
}

/// A look for doors or windows and how it behaves (design/openings.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OpeningType {
    pub id: OpeningTypeId,
    pub name: String,
    /// Library entry holding the sheet and the row in it.
    pub atlas: Option<LibraryId>,
    /// Fallback look when there is no art, 0xRRGGBB.
    pub color: u32,
    pub motion: Motion,
    /// False for glass: light passes even when shut.
    pub blocks_light: bool,
}

/// Wall pieces of one chunk: the top edges of its cells, then the left edges, then the corners.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(try_from = "Vec<Option<EdgeWall>>", into = "Vec<Option<EdgeWall>>")]
pub struct WallChunk(Vec<Option<EdgeWall>>);

impl Default for WallChunk {
    fn default() -> Self {
        Self(vec![None; 3 * CHUNK_CELLS])
    }
}

impl TryFrom<Vec<Option<EdgeWall>>> for WallChunk {
    type Error = String;
    fn try_from(edges: Vec<Option<EdgeWall>>) -> Result<Self, String> {
        match edges.len() {
            n if n == 3 * CHUNK_CELLS => Ok(Self(edges)),
            n => Err(format!("wall chunk has {n} entries, expected {}", 3 * CHUNK_CELLS)),
        }
    }
}

impl From<WallChunk> for Vec<Option<EdgeWall>> {
    fn from(chunk: WallChunk) -> Self {
        chunk.0
    }
}

/// Grass slots along one side of a cell (design/grass.md, Placement).
pub const SLOTS_PER_TILE: i32 = 4;
const CHUNK_SLOTS: usize = CHUNK_CELLS * (SLOTS_PER_TILE * SLOTS_PER_TILE) as usize;
/// A slot is saved as one letter, which bounds the grass types, and the tree types, a layer can hold.
pub const MAX_SLOT_TYPES: usize = 52;

/// A grass slot: a quarter-tile square holding at most one tuft.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SlotCoord(pub i32, pub i32);

impl SlotCoord {
    /// Chunk holding this slot and the slot's index inside it (row-major).
    fn split(self) -> (ChunkCoord, usize) {
        const SIDE: i32 = CHUNK_SIZE * SLOTS_PER_TILE;
        let chunk = ChunkCoord(self.0.div_euclid(SIDE), self.1.div_euclid(SIDE));
        (chunk, (self.1.rem_euclid(SIDE) * SIDE + self.0.rem_euclid(SIDE)) as usize)
    }
}

/// Grass of one chunk, 4×4 slots per cell.
pub type GrassChunk = SlotChunk<CHUNK_SLOTS>;
/// Trees of one chunk, one slot per cell (design/trees.md, Placement).
pub type TreeChunk = SlotChunk<CHUNK_CELLS>;

/// One type per slot. Serialized as a run-length string: `.` = empty, `A`–`Z`,
/// `a`–`z` = type 1–52, each followed by its run length when above 1.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct SlotChunk<const SLOTS: usize>(Vec<u8>);

impl<const SLOTS: usize> Default for SlotChunk<SLOTS> {
    fn default() -> Self {
        Self(vec![0; SLOTS])
    }
}

impl<const SLOTS: usize> TryFrom<String> for SlotChunk<SLOTS> {
    type Error = String;
    fn try_from(text: String) -> Result<Self, String> {
        let mut slots = Vec::with_capacity(SLOTS);
        let mut chars = text.chars().peekable();
        while let Some(c) = chars.next() {
            let id = match c {
                '.' => 0,
                'A'..='Z' => c as u8 - b'A' + 1,
                'a'..='z' => c as u8 - b'a' + 27,
                _ => return Err(format!("slot chunk has a bad letter {c:?}")),
            };
            let mut run = 0usize;
            while let Some(d) = chars.peek().and_then(|d| d.to_digit(10)) {
                run = run.saturating_mul(10).saturating_add(d as usize);
                chars.next();
            }
            let run = run.max(1);
            if run > SLOTS - slots.len() {
                return Err(format!("slot chunk has more than {SLOTS} slots"));
            }
            slots.resize(slots.len() + run, id);
        }
        match slots.len() {
            n if n == SLOTS => Ok(Self(slots)),
            n => Err(format!("slot chunk has {n} slots, expected {SLOTS}")),
        }
    }
}

impl<const SLOTS: usize> From<SlotChunk<SLOTS>> for String {
    fn from(chunk: SlotChunk<SLOTS>) -> Self {
        let mut out = String::new();
        for run in chunk.0.chunk_by(|a, b| a == b) {
            out.push(match run[0] {
                0 => '.',
                id @ 1..=26 => (b'A' + id - 1) as char,
                id => (b'a' + id - 27) as char,
            });
            if run.len() > 1 {
                out.push_str(&run.len().to_string());
            }
        }
        out
    }
}

/// A kind of grass or tree: a strip of still drawings (design/plants.md). A tree's spacing and height are in
/// its library entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlantType {
    pub id: PlantTypeId,
    pub name: String,
    pub atlas: Option<LibraryId>,
    /// Fallback look when there is no atlas, 0xRRGGBB.
    pub color: u32,
}

/// A look for edge walls: one 4×4 atlas of vertex sprites (design/walls.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WallType {
    pub id: WallTypeId,
    pub name: String,
    pub atlas: Option<LibraryId>,
    /// Fallback look when there is no atlas, 0xRRGGBB.
    pub color: u32,
    #[serde(default)]
    pub tag: String,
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
    pub gm_only: bool,
    /// Editor guard: no painting, removing or reordering. See design/layers-ui.md.
    #[serde(default)]
    pub locked: bool,
    /// Order is draw priority, index 0 = bottom.
    #[serde(default)]
    pub terrains: Vec<Terrain>,
    #[serde(with = "chunk_list")]
    pub tiles: HashMap<ChunkCoord, Chunk>,
    /// Order is draw priority, index 0 = bottom.
    #[serde(default)]
    pub wall_types: Vec<WallType>,
    #[serde(default, with = "chunk_list")]
    pub walls: HashMap<ChunkCoord, WallChunk>,
    /// Doors and windows its walls can hold (design/openings.md).
    #[serde(default)]
    pub opening_types: Vec<OpeningType>,
    #[serde(default)]
    pub grass_types: Vec<PlantType>,
    /// Painted grass, drawn above the tiles and below the walls (design/grass.md).
    #[serde(default, with = "chunk_list")]
    pub grass: HashMap<ChunkCoord, GrassChunk>,
    #[serde(default)]
    pub tree_types: Vec<PlantType>,
    /// Painted trees, at most one per cell: trunks below the walls, crowns above the props (design/trees.md).
    #[serde(default, with = "chunk_list")]
    pub trees: HashMap<ChunkCoord, TreeChunk>,
    /// Props and lights placed on this layer; order is draw order, index 0 = bottom (design/hierarchy.md).
    pub objects: Vec<MapObject>,
}

impl Layer {
    pub fn new(id: LayerId, name: impl Into<String>, terrains: Vec<Terrain>) -> Self {
        Self {
            id,
            name: name.into(),
            visible: true,
            opacity: 1.0,
            gm_only: false,
            locked: false,
            terrains,
            tiles: HashMap::new(),
            wall_types: Vec::new(),
            walls: HashMap::new(),
            opening_types: Vec::new(),
            grass_types: Vec::new(),
            grass: HashMap::new(),
            tree_types: Vec::new(),
            trees: HashMap::new(),
            objects: Vec::new(),
        }
    }

    /// Index of object `id` in `objects`.
    pub fn object_index(&self, id: ObjectId) -> Option<usize> {
        self.objects.iter().position(|o| o.id == id)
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

    pub fn wall(&self, edge: EdgeCoord) -> Option<EdgeWall> {
        let (chunk, i) = edge.split();
        self.walls.get(&chunk).and_then(|c| c.0[i])
    }

    pub fn wall_type(&self, id: WallTypeId) -> Option<&WallType> {
        self.wall_types.iter().find(|t| t.id == id)
    }

    pub fn opening_type(&self, id: OpeningTypeId) -> Option<&OpeningType> {
        self.opening_types.iter().find(|t| t.id == id)
    }

    /// Sets an edge, creating the wall chunk on first use and dropping it once empty.
    pub fn set_wall(&mut self, edge: EdgeCoord, wall: Option<EdgeWall>) {
        let (coord, i) = edge.split();
        if wall.is_none() && !self.walls.contains_key(&coord) {
            return;
        }
        let chunk = self.walls.entry(coord).or_default();
        chunk.0[i] = wall;
        if wall.is_none() && chunk.0.iter().all(Option::is_none) {
            self.walls.remove(&coord);
        }
    }

    pub fn grass_at(&self, slot: SlotCoord) -> PlantTypeId {
        let (chunk, i) = slot.split();
        self.grass.get(&chunk).map_or(0, |c| c.0[i])
    }

    /// Sets a grass slot, creating the chunk on first use and dropping it once empty.
    pub fn set_grass(&mut self, slot: SlotCoord, ty: PlantTypeId) {
        let (coord, i) = slot.split();
        if ty == 0 && !self.grass.contains_key(&coord) {
            return;
        }
        let chunk = self.grass.entry(coord).or_default();
        chunk.0[i] = ty;
        if ty == 0 && chunk.0.iter().all(|&t| t == 0) {
            self.grass.remove(&coord);
        }
    }

    pub fn tree_at(&self, pos: TileCoord) -> PlantTypeId {
        let (chunk, i) = pos.split();
        self.trees.get(&chunk).map_or(0, |c| c.0[i])
    }

    /// Sets a cell's tree, creating the chunk on first use and dropping it once empty.
    pub fn set_tree(&mut self, pos: TileCoord, ty: PlantTypeId) {
        let (coord, i) = pos.split();
        if ty == 0 && !self.trees.contains_key(&coord) {
            return;
        }
        let chunk = self.trees.entry(coord).or_default();
        chunk.0[i] = ty;
        if ty == 0 && chunk.0.iter().all(|&t| t == 0) {
            self.trees.remove(&coord);
        }
    }
}

/// Map-wide options, changed only by `EditMap` (design/map-settings.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MapSettings {
    pub name: String,
    /// Seeds cosmetic randomness (noise tint, tile variants) so every view of the map looks the same.
    pub seed: u32,
    /// Strength of the world-space noise tint on every terrain layer, 0–1 (design/tile-variety.md).
    pub variation: f32,
    /// Hour of day, 0–24: where the sun (6–18) or moon is, so its shadows' direction and length
    /// (design/map-settings.md, Time of day).
    pub time: f32,
    /// Degrees clockwise, 0–360: turns the sun's path on the map.
    pub north: f32,
    /// Sun and sky colors and levels were set by hand, so the time of day no longer changes them.
    #[serde(default)]
    pub custom_sky: bool,
    /// Sun (or moon) color, 0xRRGGBB (design/lighting.md, Sun).
    pub sun: u32,
    /// Sun level, 0–1.
    pub sun_level: f32,
    /// Sky light color, 0xRRGGBB: what shadows and unlit places get.
    pub ambient: u32,
    /// Sky light level, 0–1. White at 1: no light pass.
    pub ambient_level: f32,
    /// Rain, snow, fog and wind (design/weather.md).
    #[serde(default)]
    pub weather: Weather,
    /// Color of the fog outside the playable area, 0xRRGGBB (design/fog-barrier.md).
    #[serde(default = "barrier_color")]
    pub barrier_color: u32,
}

/// A dark blue-gray.
fn barrier_color() -> u32 {
    0x3c4454
}

/// Rain or snow (design/weather.md).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Precip {
    #[default]
    None,
    Rain,
    Snow,
}

/// Map-wide weather, part of `MapSettings` (design/weather.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Weather {
    pub precip: Precip,
    /// 0–1: drizzle to downpour, flurries to blizzard.
    pub amount: f32,
    /// Rain only: lightning flashes.
    pub storm: bool,
    /// 0–1: no fog to thick.
    pub fog: f32,
    /// Degrees clockwise from up the map: where things blow to.
    pub wind_dir: f32,
    /// 0–1: calm to gale.
    pub wind: f32,
}

impl Default for Weather {
    /// Clear and calm; a light breeze to the right for smoke and leaves.
    fn default() -> Self {
        Self { precip: Precip::None, amount: 0.5, storm: false, fog: 0.0, wind_dir: 90.0, wind: 0.2 }
    }
}

impl Default for MapSettings {
    fn default() -> Self {
        Self {
            name: "Untitled".into(),
            seed: random_seed(),
            variation: 1.0,
            time: 12.0,
            north: 0.0,
            custom_sky: false,
            sun: 0xffffff,
            sun_level: 0.55,
            ambient: 0xc8d4f0,
            ambient_level: 0.45,
            weather: Weather::default(),
            barrier_color: barrier_color(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum LightAnim {
    None,
    Flicker,
    Pulse,
}

pub fn full_intensity() -> f32 {
    1.0
}

/// The light part of a map object (design/lighting.md, design/hierarchy.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ObjLight {
    /// From the object's position, in tiles before its rotation and scale (a torch's flame).
    pub offset: (f32, f32),
    /// Radius of full light, in tiles.
    pub bright: f32,
    /// Radius where the light ends, in tiles; at least `bright`.
    pub dim: f32,
    /// 0xRRGGBB.
    pub color: u32,
    /// Strength, 0 (dark) to 1 (full); shown as 0–100 %.
    #[serde(default = "full_intensity")]
    pub intensity: f32,
    pub anim: LightAnim,
    /// False: a glow that ignores walls.
    pub shadows: bool,
    /// Off without being deleted (a torch put out keeps its sprite).
    pub on: bool,
}

/// The particle part of a map object: a looping effect from the effects manifest (design/particles.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ObjParticles {
    /// A preset from `effects/effects.json`, e.g. `builtin:effects/embers`.
    pub effect: LibraryId,
    /// From the object's position, in tiles before its rotation and scale.
    pub offset: (f32, f32),
    /// Where particles are born, in tiles; 0 = a point.
    pub radius: f32,
    /// 0–1; scales the preset's spawn rate.
    pub density: f32,
    /// 0xRRGGBB replacing the preset's colors; only for tintable presets.
    pub tint: Option<u32>,
    /// Off without being deleted.
    pub on: bool,
}

/// Largest particle emitter radius, in tiles.
pub const MAX_PARTICLE_RADIUS: f32 = 20.0;

/// The point-of-interest part of a map object: what players can find there (design/prepare.md).
/// GM only: never sent to players. Its title is the object's name.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Point {
    /// Shown on the map and in the list; 0 on a new point = the next free number.
    pub number: u32,
    /// What anyone sees, without a roll.
    pub summary: String,
    pub skills: Vec<PointSkill>,
    /// What stands between the characters and the point (desafios de acesso).
    #[serde(default)]
    pub access: Vec<Challenge>,
    pub tools: Vec<PointTool>,
    /// Files linked to the place itself (`Handout::file`).
    #[serde(default)]
    pub handouts: Vec<String>,
    /// Background for the GM.
    pub notes: String,
    /// The area it is listed under when the GM put it there; `None` = the one it stands in
    /// (design/prepare.md, Points by area). Kept when that area is deleted, so undo brings both back.
    #[serde(default)]
    pub area: Option<AreaId>,
}

/// What one skill (perícia) finds, by difficulty.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PointSkill {
    /// Its color comes from the shared list by this name (skills.rs).
    pub name: String,
    pub checks: Vec<Check>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Check {
    /// For lines on the board (board.rs).
    #[serde(default)]
    pub id: ClueId,
    /// Difficulty; `None` until it is filled in.
    pub dt: Option<u32>,
    pub info: String,
}

/// What using a tool (ferramenta) there finds.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PointTool {
    /// For lines on the board (board.rs).
    #[serde(default)]
    pub id: ClueId,
    pub name: String,
    pub info: String,
    /// Files it hands out (`Handout::file`).
    pub files: Vec<String>,
    /// What the tool's own mechanic needs; `None` = `info` alone says how it works there.
    #[serde(default)]
    pub setup: Option<ToolSetup>,
}

/// The tools of the system that are more than a text (design/prepare.md, Tools).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ToolSetup {
    /// Laboratório Portátil: how many dice must come up in rising order.
    Lab { dice: u8 },
    /// Medidor EMF: the frequency its beeps stand for in the Compêndio.
    Emf { frequency: String },
    /// Rádio Modificado: each phrase as its word groups in the right order, and the false groups.
    Radio { phrases: Vec<Vec<String>>, decoys: Vec<String> },
    /// Termômetro Diferencial: the point against the room around it.
    Thermometer { reading: Reading },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Reading {
    Colder,
    Same,
    Hotter,
}

/// One obstacle in front of a point (design/prepare.md, Access challenges).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Challenge {
    pub kind: ChallengeKind,
    /// What it is, and what happens on a failure.
    pub notes: String,
}

/// Numbers are `None` until filled in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ChallengeKind {
    /// Picked by guessing `dice` dice of `die` sides in `tries` tries, or forced: `dt` and a `goal` to add up to.
    Lock { dice: u8, die: u8, tries: Option<u32>, dt: Option<u32>, goal: Option<u32> },
    Reach { dt: Option<u32> },
    Balance,
    Climb { dt: Option<u32>, goal: Option<u32> },
    /// Broken into with `dice` rising dice, or by answering `questions` about its owner.
    Hack { dice: u8, questions: Vec<Question> },
    Hold { dt: Option<u32> },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Question {
    pub ask: String,
    pub answer: String,
}

/// Something placed on a layer: a prop (sprite), a light, a point of interest, or a mix (design/hierarchy.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MapObject {
    pub id: ObjectId,
    /// Shown in the hierarchy; `None` falls back to the prop's or "Light <id>".
    pub name: Option<String>,
    /// Center, in tile units.
    pub pos: (f32, f32),
    /// Degrees, clockwise.
    pub rotation: f32,
    pub scale: f32,
    /// GM only; never sent to players.
    pub hidden: bool,
    /// Library image drawn centered on `pos`.
    pub sprite: Option<LibraryId>,
    pub light: Option<ObjLight>,
    /// Looping particle effect (design/particles.md).
    #[serde(default)]
    pub particles: Option<ObjParticles>,
    /// What players can find here (design/prepare.md).
    #[serde(default)]
    pub point: Option<Point>,
    /// The sprite's outline stops light: the prop casts a shadow (design/hierarchy.md, Prop shadows).
    pub blocks_light: bool,
}

impl MapObject {
    /// Only a point of interest: a described place without a prop, light or effect.
    pub fn bare_point(&self) -> bool {
        self.point.is_some() && self.sprite.is_none() && self.light.is_none() && self.particles.is_none()
    }
}

/// Light inside an area (design/areas.md).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Ambient {
    /// That share (0–1) of the map's sky light: follows the time of day.
    Sky { share: f32 },
    /// A fixed color and level: magical darkness, a lit tavern.
    Own { color: u32, level: f32 },
}

/// A named set of cells with its own ambient and an optional roof (design/areas.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Area {
    pub id: AreaId,
    pub name: String,
    /// Editor overlay color, 0xRRGGBB.
    pub color: u32,
    /// Base light inside, replacing the sky on its cells (design/areas.md, Light).
    pub ambient: Ambient,
    /// The roof stops the sun: it enters only through doorways and holes.
    pub covered: bool,
    /// Rain, snow and fog fall inside although it is covered: a ruin, a broken roof (design/weather.md).
    #[serde(default)]
    pub weather_inside: bool,
    /// Terrain atlas from the library drawn over the area's cells.
    pub roof: Option<LibraryId>,
    /// Roof not drawn for players.
    pub open: bool,
    /// Set for a room: it uses this area's ambient, roof and color (design/areas.md, Rooms).
    pub parent: Option<AreaId>,
    #[serde(default)]
    pub scene: Scene,
}

/// An area as the place of an investigation (design/prepare.md, Scene). GM only: never sent to players.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Scene {
    /// Read out when the scene begins.
    pub intro: String,
    pub mood: Mood,
    /// The clue for a good Recapitular.
    pub recap: String,
    /// The clue for a good Compartilhar.
    pub share: String,
    /// Files linked to the area (`Handout::file`).
    #[serde(default)]
    pub handouts: Vec<String>,
}

/// How hard a place weighs on whoever investigates it: sets the damage of sobrecarga mental.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Mood {
    #[default]
    Normal,
    Unpleasant,
    Disturbing,
    Abominable,
}

/// Overlay colors handed to new areas in turn.
const AREA_COLORS: [u32; 8] = [0xe6194b, 0x3cb44b, 0x4363d8, 0xf58231, 0x911eb4, 0x42d4f4, 0xf032e6, 0xbfef45];

impl Area {
    /// A building: covered, a quarter of the sky inside, no roof art.
    pub fn new(id: AreaId) -> Self {
        Self {
            id,
            name: format!("Area {id}"),
            color: AREA_COLORS[id as usize % AREA_COLORS.len()],
            ambient: Ambient::Sky { share: 0.25 },
            covered: true,
            weather_inside: false,
            roof: None,
            open: false,
            parent: None,
            scene: Scene::default(),
        }
    }
}

/// Which area each cell of a chunk belongs to.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(try_from = "Vec<Option<AreaId>>", into = "Vec<Option<AreaId>>")]
pub struct AreaChunk(Vec<Option<AreaId>>);

impl Default for AreaChunk {
    fn default() -> Self {
        Self(vec![None; CHUNK_CELLS])
    }
}

impl TryFrom<Vec<Option<AreaId>>> for AreaChunk {
    type Error = String;
    fn try_from(cells: Vec<Option<AreaId>>) -> Result<Self, String> {
        match cells.len() {
            CHUNK_CELLS => Ok(Self(cells)),
            n => Err(format!("area chunk has {n} cells, expected {CHUNK_CELLS}")),
        }
    }
}

impl From<AreaChunk> for Vec<Option<AreaId>> {
    fn from(chunk: AreaChunk) -> Self {
        chunk.0
    }
}

impl AreaChunk {
    pub fn cells(&self) -> &[Option<AreaId>] {
        &self.0
    }
}

/// Playable cells of one chunk: a bit per cell, a number per row (design/fog-barrier.md).
pub type PlayChunk = [u32; CHUNK_SIZE as usize];

/// Largest light radius, in tiles.
pub const MAX_LIGHT_RADIUS: f32 = 60.0;
/// Smallest and largest object scale.
pub const OBJECT_SCALE: (f32, f32) = (0.25, 8.0);

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Map {
    pub settings: MapSettings,
    pub layers: Vec<Layer>,
    next_layer_id: LayerId,
    /// Object ids are unique across the map, so an object keeps its id if it changes layer.
    next_object_id: ObjectId,
    /// Map-wide, since ambient is (design/areas.md).
    pub areas: Vec<Area>,
    #[serde(with = "chunk_list")]
    pub area_cells: HashMap<ChunkCoord, AreaChunk>,
    next_area_id: AreaId,
    /// Cells inside the fog barrier; empty = the map has no limit (design/fog-barrier.md).
    #[serde(default, with = "chunk_list")]
    pub play_area: HashMap<ChunkCoord, PlayChunk>,
    /// Files the GM can hand to players (design/prepare.md, Handouts). GM only.
    #[serde(default)]
    pub handouts: Vec<Handout>,
    /// PCs and NPCs, on the map or not placed yet (design/tokens.md).
    #[serde(default)]
    pub characters: Vec<Character>,
    /// Times, colors and weathers to go to in one click (design/play.md, Looks).
    #[serde(default)]
    pub looks: Vec<Look>,
    /// The GM's plan of the story (design/board.md). GM only.
    #[serde(default)]
    pub board: Board,
}

/// A file in the map's `handouts` folder (maps.rs). Points, tools and scenes link to it by `file`, which never changes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Handout {
    pub file: String,
    /// What the GM calls it.
    pub name: String,
}

/// Unique in the map; chosen by the view.
pub type LookId = u32;

/// A moment of the story, prepared: the part of `MapSettings` that changes during play (design/play.md, Looks).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Look {
    pub id: LookId,
    pub name: String,
    pub set: Moment,
}

/// The fields mean the same as in `MapSettings`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Moment {
    pub time: f32,
    pub custom_sky: bool,
    pub sun: u32,
    pub sun_level: f32,
    pub ambient: u32,
    pub ambient_level: f32,
    pub weather: Weather,
}

/// Unique in the map; chosen by the view, like board ids (board.rs, `CardId`).
pub type CharacterId = u32;

/// A PC or NPC, and its token on the map (design/tokens.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Character {
    pub id: CharacterId,
    pub name: String,
    pub kind: CharacterKind,
    /// What it is, in a few words.
    pub role: String,
    /// `None` = a placeholder with the name's first letter.
    pub picture: Option<Picture>,
    /// Ring and placeholder letter, 0xRRGGBB.
    pub color: u32,
    /// Tiles across, one of `TOKEN_SIZES`.
    pub size: f32,
    /// Center of its token, in tile units; `None` = not placed.
    pub at: Option<(f32, f32)>,
    /// Players don't see it.
    pub hidden: bool,
    /// What players see.
    pub description: String,
    /// Descrição contextual: GM only.
    pub notes: String,
    pub light: Option<ObjLight>,
    pub particles: Option<ObjParticles>,
    /// In a session (design/session.md): the map it stands on. In a map of the session, only set while that is another one.
    #[serde(default)]
    pub on: Option<SessionMapId>,
    /// A player's ficha; only in a session.
    #[serde(default)]
    pub sheet: Option<Sheet>,
}

/// Unique in the session; stays when the map is renamed.
pub type SessionMapId = u32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum CharacterKind {
    Pc,
    Npc,
}

/// The square of an image that fills a token.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    /// In the map's `characters` folder (maps.rs).
    pub file: String,
    /// Middle of the square, 0–1 across the image.
    pub center: (f32, f32),
    /// 1 = as large as fits in the image.
    pub zoom: f32,
    /// The character's colored ring around it.
    #[serde(default = "with_border")]
    pub border: bool,
}

fn with_border() -> bool {
    true
}

pub const TOKEN_SIZES: [f32; 5] = [0.5, 1.0, 2.0, 3.0, 4.0];
pub const PICTURE_ZOOM: (f32, f32) = (1.0, 8.0);

/// Not cryptographic; only needs to differ between maps.
pub fn random_seed() -> u32 {
    use std::hash::{BuildHasher, RandomState};
    RandomState::new().hash_one(std::time::SystemTime::now()) as u32
}

impl Map {
    /// Width and height in tiles of the painted cells on every layer; `None` if nothing is painted.
    /// Sizes the map's card in the home gallery (design/home.md).
    pub fn painted_size(&self) -> Option<(u32, u32)> {
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for layer in &self.layers {
            for (ChunkCoord(cx, cy), chunk) in &layer.tiles {
                for (i, cell) in chunk.0.iter().enumerate() {
                    if cell.is_none() {
                        continue;
                    }
                    let x = cx * CHUNK_SIZE + i as i32 % CHUNK_SIZE;
                    let y = cy * CHUNK_SIZE + i as i32 / CHUNK_SIZE;
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
                }
            }
        }
        (x0 <= x1).then(|| ((x1 - x0 + 1) as u32, (y1 - y0 + 1) as u32))
    }

    /// A new map with one layer using `terrains`.
    pub fn new(terrains: Vec<Terrain>) -> Self {
        Self {
            settings: MapSettings::default(),
            layers: vec![Layer::new(1, "Ground", terrains)],
            next_layer_id: 2,
            next_object_id: 1,
            areas: Vec::new(),
            area_cells: HashMap::new(),
            next_area_id: 1,
            play_area: HashMap::new(),
            handouts: Vec::new(),
            characters: Vec::new(),
            looks: Vec::new(),
            board: Board::default(),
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

    /// One past the highest point of interest's number (design/prepare.md).
    pub fn next_point_number(&self) -> u32 {
        self.layers.iter().flat_map(|l| &l.objects).filter_map(|o| o.point.as_ref()).map(|p| p.number).max().unwrap_or(0).saturating_add(1)
    }

    pub fn alloc_object_id(&mut self) -> ObjectId {
        self.next_object_id += 1;
        self.next_object_id - 1
    }

    /// The id the next added area gets.
    pub fn next_area_id(&self) -> AreaId {
        self.next_area_id
    }

    pub fn alloc_area_id(&mut self) -> AreaId {
        self.next_area_id += 1;
        self.next_area_id - 1
    }

    pub fn character(&self, id: CharacterId) -> Option<&Character> {
        self.characters.iter().find(|c| c.id == id)
    }

    pub fn area(&self, id: AreaId) -> Option<&Area> {
        self.areas.iter().find(|a| a.id == id)
    }

    /// Rooms of an area.
    pub fn rooms_of(&self, id: AreaId) -> impl Iterator<Item = &Area> {
        self.areas.iter().filter(move |a| a.parent == Some(id))
    }

    pub fn area_at(&self, pos: TileCoord) -> Option<AreaId> {
        let (chunk, i) = pos.split();
        self.area_cells.get(&chunk).and_then(|c| c.0[i])
    }

    /// Sets a cell's area, creating the chunk on first use and dropping it once empty.
    pub fn set_area_at(&mut self, pos: TileCoord, area: Option<AreaId>) {
        let (coord, i) = pos.split();
        if area.is_none() && !self.area_cells.contains_key(&coord) {
            return;
        }
        let chunk = self.area_cells.entry(coord).or_default();
        chunk.0[i] = area;
        if area.is_none() && chunk.0.iter().all(Option::is_none) {
            self.area_cells.remove(&coord);
        }
    }

    pub fn playable(&self, pos: TileCoord) -> bool {
        let (chunk, i) = pos.split();
        self.play_area.get(&chunk).is_some_and(|rows| rows[i / CHUNK_SIZE as usize] >> (i % CHUNK_SIZE as usize) & 1 == 1)
    }

    /// Adds a cell to the playable area or removes it, dropping its chunk once empty.
    pub fn set_playable(&mut self, pos: TileCoord, on: bool) {
        let (coord, i) = pos.split();
        let (row, bit) = (i / CHUNK_SIZE as usize, 1u32 << (i % CHUNK_SIZE as usize));
        if on {
            self.play_area.entry(coord).or_default()[row] |= bit;
        } else if let Some(rows) = self.play_area.get_mut(&coord) {
            rows[row] &= !bit;
            if rows.iter().all(|&r| r == 0) {
                self.play_area.remove(&coord);
            }
        }
    }

    /// Every cell of an area.
    pub fn area_cells_of(&self, id: AreaId) -> Vec<TileCoord> {
        let mut out = Vec::new();
        for (c, chunk) in &self.area_cells {
            for (i, a) in chunk.0.iter().enumerate() {
                if *a == Some(id) {
                    let i = i as i32;
                    out.push(TileCoord(c.0 * CHUNK_SIZE + i % CHUNK_SIZE, c.1 * CHUNK_SIZE + i / CHUNK_SIZE));
                }
            }
        }
        out
    }
}

/// Chunk maps serialize as `[[coord, tiles], ...]` so JSON (string-keyed maps only) can carry them.
mod chunk_list {
    use super::ChunkCoord;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    use std::collections::HashMap;

    pub fn serialize<S: Serializer, T: Serialize>(map: &HashMap<ChunkCoord, T>, s: S) -> Result<S::Ok, S::Error> {
        s.collect_seq(map.iter())
    }

    pub fn deserialize<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<HashMap<ChunkCoord, T>, D::Error> {
        Ok(Vec::<(ChunkCoord, T)>::deserialize(d)?.into_iter().collect())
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

/// Wall types for tests: ids 0 and 1.
#[cfg(test)]
pub fn test_wall_types() -> Vec<WallType> {
    (0..2).map(|id| WallType { id, name: format!("w{id}"), atlas: None, color: 0, tag: String::new() }).collect()
}

/// Opening types for tests: 0 a wooden door, 1 a window, 2 a wooden double door, 3 a wooden sliding door, 4 a glass door.
#[cfg(test)]
pub fn test_opening_types() -> Vec<OpeningType> {
    [(Motion::Swing, true), (Motion::Fixed, false), (Motion::Double, true), (Motion::Slide, true), (Motion::Swing, false)]
        .into_iter()
        .enumerate()
        .map(|(id, (motion, blocks_light))| OpeningType { id: id as u16, name: format!("o{id}"), atlas: None, color: 0, motion, blocks_light })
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

    #[test]
    fn edge_walls_set_and_drop() {
        let mut layer = Layer::new(1, "a", test_terrains());
        let wall = EdgeWall::new(0);
        layer.set_wall(EdgeCoord::top(-1, 0), Some(wall));
        layer.set_wall(EdgeCoord::left(-1, 0), Some(EdgeWall::new(1)));
        layer.set_wall(EdgeCoord::corner(-1, 0), Some(wall));
        assert_eq!(layer.walls.len(), 1, "edges and corner live in the owning cell's chunk");
        assert_eq!(layer.wall(EdgeCoord::corner(-1, 0)), Some(wall));
        assert_eq!(layer.wall(EdgeCoord::left(-1, 0)), Some(EdgeWall::new(1)));
        assert_eq!(layer.wall(EdgeCoord::top(-1, 0)), Some(wall));
        assert_eq!(layer.wall(EdgeCoord::top(-1, 1)), None);
        assert_eq!(EdgeCoord::left(-1, 0).vertices(), ((-1, 0), (-1, 1)));
        layer.set_wall(EdgeCoord::top(-1, 0), None);
        layer.set_wall(EdgeCoord::left(-1, 0), None);
        layer.set_wall(EdgeCoord::corner(-1, 0), None);
        assert!(layer.walls.is_empty());
    }
}
