//! Image library shared by all maps. See design/library.md.
//!
//! Two sources: built-in images shipped with the app (`src-tauri/library/`,
//! read-only) and images the user imports into the app data folder (id =
//! content hash). Built-in terrains are listed in `terrain/terrains.json`,
//! built-in wall types in `wall/walls.json`, doors and windows in
//! `openings/openings.json` (design/openings.md), built-in props in `props/<category>/props.json`,
//! particle effect presets in `effects/effects.json` (design/particles.md),
//! grass types in `grass/grass.json` (design/grass.md), tree types in
//! `trees/trees.json` (design/trees.md).

use crate::map::{LibraryId, LightAnim, ObjLight, ObjParticles, Motion as OpeningMotion, OpeningType, PlantType, Terrain, WallType, MAX_SLOT_TYPES, MAX_PARTICLE_RADIUS};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::{fs, path::Path, path::PathBuf};

const INDEX_FILE: &str = "library.ron";
const TERRAIN_MANIFEST: &str = "terrain/terrains.json";
const WALL_MANIFEST: &str = "wall/walls.json";
const OPENING_MANIFEST: &str = "openings/openings.json";
/// One folder per prop category, each with its own manifest.
const PROPS_DIR: &str = "props";
const PROP_MANIFEST: &str = "props.json";
/// Prop sizes are given in px; this many are one tile.
const TILE_PX: f32 = 32.0;
const MAX_PROP_PX: u32 = 2048;
const EFFECT_MANIFEST: &str = "effects/effects.json";
const GRASS_MANIFEST: &str = "grass/grass.json";
const TREE_MANIFEST: &str = "trees/trees.json";
/// Doors and windows are rows of 32×32 cells: the frame, then for doors the shut leaf (design/openings.md).
const OPENING_PX: u32 = 32;
/// A grass sheet is a strip of 32×32 tuft drawings.
const TUFT_PX: u32 = 32;
/// Crown drawings are square, whole tiles on a side, up to this.
const MAX_CROWN_PX: u32 = 256;
/// A tree's trunk image.
const TRUNK_PX: u32 = 32;
/// A wall atlas is 4×4 sprites of 32, one per vertex mask (design/walls.md).
const WALL_ATLAS_PX: (u32, u32) = (128, 128);
/// A terrain atlas is a 4×4 sheet of 32×32 sprites.
const ATLAS_PX: u32 = 128;
/// `<atlas>_variants.png`: a 3×3 sheet of alternate full tiles (design/tile-variety.md).
const VARIANTS_PX: u32 = 96;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum AssetKind {
    #[default]
    TerrainAtlas,
    WallAtlas,
    /// A door or window: one row of its sheet (design/openings.md).
    Opening,
    Prop,
    /// A prop image's `_n.png` (design/normal-maps.md); not listed as a prop.
    NormalMap,
    /// A particle effect preset; `file` is its particle sprite (design/particles.md).
    Effect,
    /// A strip of still tuft drawings (design/grass.md).
    Grass,
    /// A strip of tree crowns seen from above (design/trees.md).
    Tree,
    /// A tree's trunk, drawn under its crown.
    Trunk,
}

/// How a tree type stands (design/trees.md, Look).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TreeShape {
    /// Room it keeps around its trunk, tiles.
    pub space: f32,
    /// Tiles: its shadow's length, and taller crowns are drawn over lower ones.
    pub height: f32,
    /// Narrows to a tip like a fir, and so does its shadow; else the crown is round.
    #[serde(default)]
    pub cone: bool,
    /// Library id of the trunk image, if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trunk: Option<LibraryId>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct LibraryEntry {
    pub name: String,
    pub kind: AssetKind,
    pub file: String,
    #[serde(default)]
    pub tag: String,
    /// Terrain atlases: library id of the `_variants` sheet, if there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variants: Option<LibraryId>,
    /// Terrain atlases: pick weight of each variant, row by row. Empty = all equal.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variant_weights: Vec<u32>,
    /// Terrain atlases: full tiles may be mirrored horizontally.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub flip: bool,
    /// Props: 0xRRGGBB shown while the image is missing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<u32>,
    /// Props: light copied onto the object when it is placed (design/hierarchy.md, Library defaults).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub light: Option<ObjLight>,
    /// Props: `blocks_light` copied onto the object when it is placed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub blocks_light: bool,
    /// Built-in props: their manifest's `category`, `theme` and `tags`, for filtering (design/library.md, Prop manifests).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub category: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub theme: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Props: library id of the image's `_n.png` normal map, if there is one (design/normal-maps.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal: Option<LibraryId>,
    /// Props: `[w, h]` on the map in tiles; `None` = the PNG's size at 32 px per tile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<(f32, f32)>,
    /// Props with variants: the variant entries in picker order, first = default.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub prop_variants: Vec<LibraryId>,
    /// Prop variants: the prop they are a look of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_of: Option<LibraryId>,
    /// Prop variants: the variant's own name, e.g. "Blue" (`name` is the prop's).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    /// Props: particles copied onto the object when it is placed (design/particles.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub particles: Option<ObjParticles>,
    /// Effects: the recipe the renderer runs (design/particles.md, Effects manifest).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect: Option<EffectRecipe>,
    /// Doors and windows: their row in the sheet, 0 = top.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row: Option<u32>,
    /// Trees: spacing, height and trunk (design/trees.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree: Option<TreeShape>,
}

/// How an effect's particles move besides their speed, gravity and wind.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    #[default]
    Straight,
    /// Turns at random: fireflies, magic motes.
    Wander,
    /// Swings side to side: leaves, ash.
    Sway,
}

/// Everything about an effect the GM does not tune; read by the renderer (design/particles.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EffectRecipe {
    /// Particles per second at full density: per tile of area for an emitter with a radius.
    pub rate: f32,
    /// Particles born together each spawn (sparks).
    #[serde(default = "one")]
    pub burst: u32,
    /// Seconds, random in range.
    pub life: (f32, f32),
    /// Tiles per second at birth, random in range.
    #[serde(default)]
    pub speed: (f32, f32),
    /// Start direction in degrees, screen space: -90 = up the map.
    #[serde(default = "up")]
    pub dir: f32,
    /// Degrees of randomness around `dir`; 360 = any way.
    #[serde(default)]
    pub spread: f32,
    /// Tiles per second², down the map (negative = rises).
    #[serde(default)]
    pub gravity: f32,
    /// 0–1: how much map wind pushes the particles.
    #[serde(default)]
    pub wind: f32,
    /// Per second, 0–1: speed lost to drag.
    #[serde(default)]
    pub drag: f32,
    #[serde(default)]
    pub motion: Motion,
    /// Scale of the sprite at birth (1 = art size), random in range.
    #[serde(default = "unit_range")]
    pub size: (f32, f32),
    /// Scale multiplier reached at the end of life.
    #[serde(default = "unit")]
    pub grow: f32,
    /// Spins, degrees per second, random ±.
    #[serde(default)]
    pub spin: f32,
    /// 0–1: random brightness flicker (fireflies blinking).
    #[serde(default)]
    pub flicker: f32,
    /// `#rrggbb` or `#rrggbbaa` stops spread evenly over life.
    pub colors: Vec<String>,
    /// Drawn above the light pass, unlit, additive.
    #[serde(default)]
    pub glow: bool,
    /// The GM may set a tint.
    #[serde(default)]
    pub tintable: bool,
    /// Most live particles for one emitter.
    #[serde(default = "default_cap")]
    pub cap: u32,
    /// Frames side by side in the sprite, picked at random per particle.
    #[serde(default = "one")]
    pub frames: u32,
    /// Defaults for a new emitter: radius in tiles and density.
    #[serde(default)]
    pub radius: f32,
    #[serde(default = "half")]
    pub density: f32,
}

fn one() -> u32 {
    1
}
fn up() -> f32 {
    -90.0
}
fn unit() -> f32 {
    1.0
}
fn half() -> f32 {
    0.5
}
fn unit_range() -> (f32, f32) {
    (1.0, 1.0)
}
fn default_cap() -> u32 {
    200
}

/// One entry of `effects/effects.json`: id, name, tag, card color, sprite, then the recipe's fields.
#[derive(Deserialize)]
struct EffectDef {
    /// Stable slug; the library id is `builtin:effects/<id>`.
    id: String,
    name: String,
    #[serde(default)]
    tag: String,
    /// `#rrggbb` of the card.
    color: Option<String>,
    /// Particle sprite PNG next to the manifest.
    sprite: String,
    #[serde(flatten)]
    recipe: EffectRecipe,
}

/// A prop's default particles.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PropParticlesDef {
    /// Slug of an effect in the effects manifest.
    effect: String,
    #[serde(default)]
    offset: (f32, f32),
    radius: Option<f32>,
    density: Option<f32>,
}

/// One entry of `terrain/terrains.json`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerrainDef {
    /// Stable slug; the library id is `builtin:terrain/<id>`.
    id: String,
    name: String,
    /// PNG next to the manifest.
    file: String,
    #[serde(default)]
    tag: String,
    /// `#rrggbb`, shown while the atlas is missing.
    color: Option<String>,
    #[serde(default)]
    blocks_light: bool,
    #[serde(default)]
    blocks_move: bool,
    #[serde(default)]
    variant_weights: Vec<u32>,
    #[serde(default)]
    flip: bool,
}

/// One entry of `grass/grass.json`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GrassDef {
    /// Stable slug; the library id is `builtin:grass/<id>`.
    id: String,
    name: String,
    /// PNG next to the manifest: 32×32 drawings side by side, the tuft's base at each one's bottom center.
    file: String,
    /// `#rrggbb`, shown while the sheet is missing.
    color: Option<String>,
}

/// One entry of `trees/trees.json`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TreeDef {
    /// Stable slug; the library id is `builtin:trees/<id>`.
    id: String,
    name: String,
    /// PNG next to the manifest: square crown drawings side by side, the trunk at each one's center.
    file: String,
    /// 32×32 PNG next to the manifest; none for bushes.
    trunk: Option<String>,
    space: f32,
    height: f32,
    #[serde(default)]
    cone: bool,
    /// `#rrggbb`, shown while the sheet is missing.
    color: Option<String>,
}

/// One entry of `wall/walls.json`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WallDef {
    /// Stable slug; the library id is `builtin:wall/<id>`.
    id: String,
    name: String,
    /// PNG next to the manifest.
    file: String,
    #[serde(default)]
    tag: String,
    /// `#rrggbb`, shown while the atlas is missing.
    color: Option<String>,
}

/// One entry of `openings/openings.json`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpeningDef {
    /// Stable slug; the library id is `builtin:openings/<id>`.
    id: String,
    name: String,
    /// Sheet PNG next to the manifest; several entries share one.
    file: String,
    /// Row in the sheet, 0 = top.
    row: u32,
    motion: OpeningMotion,
    /// False for glass.
    blocks_light: bool,
    /// `#rrggbb`, shown while the sheet is missing.
    color: Option<String>,
}

/// A category's `props/<category>/props.json`: what its props share, then the props.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PropManifest {
    /// Heading in the Props tab.
    group: String,
    /// `#rrggbb`, shown while an image is missing.
    group_color: Option<String>,
    #[serde(default)]
    category: String,
    #[serde(default)]
    theme: String,
    #[serde(default)]
    tags: Vec<String>,
    /// Placed objects cast a shadow (design/hierarchy.md, Prop shadows).
    #[serde(default = "yes")]
    casts_shadows: bool,
    props: Vec<PropDef>,
}

/// One entry of a prop manifest.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PropDef {
    /// Stable slug, unique across categories; the library id is `builtin:props/<id>`.
    id: String,
    name: String,
    /// PNG next to the manifest. Exactly one of `file` (with its size) and `variants`.
    file: Option<String>,
    /// Size on the map in px, 32 = 1 tile.
    width: Option<u32>,
    height: Option<u32>,
    light: Option<PropLightDef>,
    /// Default: the category's.
    casts_shadows: Option<bool>,
    /// Looks of the prop, first = default (design/library.md, Prop manifest).
    #[serde(default)]
    variants: Vec<PropVariantDef>,
    /// Default particle effect (design/particles.md).
    particles: Option<PropParticlesDef>,
}

/// One look of a prop with variants; the library id is `builtin:props/<prop>/<id>`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PropVariantDef {
    id: String,
    name: String,
    file: String,
    width: u32,
    height: u32,
}

/// A prop's default light.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PropLightDef {
    /// Tiles from the prop's center, e.g. `[0, -0.3]` for a flame near the top.
    #[serde(default)]
    offset: (f32, f32),
    bright: f32,
    dim: f32,
    /// `#rrggbb`; default warm white.
    color: Option<String>,
    /// 0–1; default full.
    #[serde(default = "crate::map::full_intensity")]
    intensity: f32,
    #[serde(default = "no_anim")]
    anim: LightAnim,
    #[serde(default = "yes")]
    shadows: bool,
}

fn no_anim() -> LightAnim {
    LightAnim::None
}

fn yes() -> bool {
    true
}

pub struct Library {
    dir: PathBuf,
    entries: BTreeMap<LibraryId, LibraryEntry>,
    /// Built-in entries; `file` is an absolute path into the app's resources.
    builtin: BTreeMap<LibraryId, LibraryEntry>,
    /// Manifest terrains in order (bottom to top): the stack for new layers.
    terrains: Vec<Terrain>,
    /// Manifest wall types in order (bottom to top): the wall types for new layers.
    walls: Vec<WallType>,
    /// Manifest door and window types in order: the opening types for new layers.
    openings: Vec<OpeningType>,
    /// Manifest grass types in order: the grass types for new layers.
    grass: Vec<PlantType>,
    /// Manifest tree types in order: the tree types for new layers.
    trees: Vec<PlantType>,
}

impl Library {
    /// `dir`: user library (created if missing). `builtin_dir`: shipped images, may be absent.
    pub fn open(dir: PathBuf, builtin_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let entries = match fs::read_to_string(dir.join(INDEX_FILE)) {
            Ok(text) => ron::from_str(&text).map_err(|e| e.to_string())?,
            Err(_) => BTreeMap::new(),
        };
        let mut builtin = BTreeMap::new();
        let terrains = load_manifest(builtin_dir, &mut builtin)?;
        let walls = load_wall_manifest(builtin_dir, &mut builtin)?;
        let openings = load_opening_manifest(builtin_dir, &mut builtin)?;
        let grass = load_grass_manifest(builtin_dir, &mut builtin)?;
        let trees = load_tree_manifest(builtin_dir, &mut builtin)?;
        load_effect_manifest(builtin_dir, &mut builtin)?;
        load_prop_manifests(builtin_dir, &mut builtin)?;
        Ok(Self { dir, entries, builtin, terrains, walls, openings, grass, trees })
    }

    pub fn default_terrains(&self) -> Vec<Terrain> {
        self.terrains.clone()
    }

    pub fn default_walls(&self) -> Vec<WallType> {
        self.walls.clone()
    }

    pub fn default_openings(&self) -> Vec<OpeningType> {
        self.openings.clone()
    }

    pub fn default_grass(&self) -> Vec<PlantType> {
        self.grass.clone()
    }

    pub fn default_trees(&self) -> Vec<PlantType> {
        self.trees.clone()
    }

    pub fn entries(&self) -> BTreeMap<LibraryId, LibraryEntry> {
        self.builtin.iter().chain(&self.entries).map(|(k, v)| (k.clone(), v.clone())).collect()
    }

    /// Copies a PNG into the library. Importing the same image again returns the same id.
    pub fn import(&mut self, path: &Path, kind: AssetKind) -> Result<LibraryId, String> {
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        let (w, h) = png_size(&bytes).ok_or("not a PNG file")?;
        if kind == AssetKind::TerrainAtlas && (w, h) != (ATLAS_PX, ATLAS_PX) {
            return Err(format!("terrain atlas must be {ATLAS_PX}×{ATLAS_PX} px (4×4 tiles of 32), got {w}×{h}"));
        }
        if kind == AssetKind::WallAtlas && (w, h) != WALL_ATLAS_PX {
            let (aw, ah) = WALL_ATLAS_PX;
            return Err(format!("wall atlas must be {aw}×{ah} px (4×4 tiles of 32), got {w}×{h}"));
        }
        let id = format!("{:x}", Sha256::digest(&bytes));
        if self.entries.contains_key(&id) {
            return Ok(id);
        }
        let file = format!("{id}.png");
        fs::write(self.dir.join(&file), &bytes).map_err(|e| e.to_string())?;
        let name = path.file_stem().map_or("image".into(), |s| s.to_string_lossy().into_owned());
        self.entries.insert(id.clone(), LibraryEntry { name, kind, file, ..LibraryEntry::default() });
        self.save_index()?;
        Ok(id)
    }

    pub fn read(&self, id: &str) -> Result<Vec<u8>, String> {
        let path = match (self.builtin.get(id), self.entries.get(id)) {
            (Some(e), _) => PathBuf::from(&e.file),
            (None, Some(e)) => self.dir.join(&e.file),
            (None, None) => return Err(format!("{id} is not in the library")),
        };
        fs::read(path).map_err(|e| e.to_string())
    }

    fn save_index(&self) -> Result<(), String> {
        let text = ron::ser::to_string_pretty(&self.entries, Default::default()).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!("{INDEX_FILE}.tmp"));
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, self.dir.join(INDEX_FILE)).map_err(|e| e.to_string())
    }
}

/// Reads the terrain manifest into library entries and the default terrain stack.
/// A missing manifest means no built-in terrains.
fn load_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<Vec<Terrain>, String> {
    let path = builtin_dir.join(TERRAIN_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(Vec::new()) };
    let defs: Vec<TerrainDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut terrains = Vec::with_capacity(defs.len());
    for (index, d) in defs.into_iter().enumerate() {
        let bad = |why: &str| format!("{}: terrain \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("terrain", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        let file = path.parent().unwrap().join(&d.file).to_string_lossy().into_owned();
        if !d.variant_weights.is_empty() && d.variant_weights.iter().all(|&w| w == 0) {
            return Err(bad("has variant_weights that are all 0"));
        }
        let variants = variants_sheet(Path::new(&file)).map_err(|e| bad(&e))?.map(|file| {
            let vid = format!("{id}_variants");
            let entry = LibraryEntry { name: format!("{} variants", d.name), kind: AssetKind::TerrainAtlas, file, ..LibraryEntry::default() };
            out.insert(vid.clone(), entry);
            vid
        });
        let entry = LibraryEntry {
            name: d.name.clone(),
            kind: AssetKind::TerrainAtlas,
            file,
            tag: d.tag.clone(),
            variants,
            variant_weights: d.variant_weights,
            flip: d.flip,
            ..LibraryEntry::default()
        };
        out.insert(id.clone(), entry);
        terrains.push(Terrain {
            id: index as u16,
            name: d.name,
            atlas: Some(id),
            color,
            blocks_light: d.blocks_light,
            blocks_move: d.blocks_move,
            tag: d.tag,
            variant_weights: None,
        });
    }
    Ok(terrains)
}

/// Reads the wall manifest into library entries and the default wall types.
/// A missing manifest means no built-in wall types.
fn load_wall_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<Vec<WallType>, String> {
    let path = builtin_dir.join(WALL_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(Vec::new()) };
    let defs: Vec<WallDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut walls = Vec::with_capacity(defs.len());
    for (index, d) in defs.into_iter().enumerate() {
        let bad = |why: &str| format!("{}: wall \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("wall", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        let file = path.parent().unwrap().join(&d.file).to_string_lossy().into_owned();
        let entry = LibraryEntry { name: d.name.clone(), kind: AssetKind::WallAtlas, file, tag: d.tag.clone(), ..LibraryEntry::default() };
        out.insert(id.clone(), entry);
        walls.push(WallType { id: index as u16, name: d.name, atlas: Some(id), color, tag: d.tag });
    }
    Ok(walls)
}

/// Reads the door and window manifest into library entries and the default opening types.
/// A missing manifest means no built-in doors or windows.
fn load_opening_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<Vec<OpeningType>, String> {
    let path = builtin_dir.join(OPENING_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(Vec::new()) };
    let defs: Vec<OpeningDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut openings = Vec::with_capacity(defs.len());
    for (index, d) in defs.into_iter().enumerate() {
        let bad = |why: &str| format!("{}: opening \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("openings", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        let file = path.parent().unwrap().join(&d.file);
        let cells = if d.motion == OpeningMotion::Fixed { 1 } else { 2 };
        // A missing sheet falls back to the color, like other art in progress.
        if let Ok(bytes) = fs::read(&file) {
            if !matches!(png_size(&bytes), Some((w, h)) if w == cells * OPENING_PX && h % OPENING_PX == 0 && d.row < h / OPENING_PX) {
                return Err(bad(&format!("needs a PNG {} px wide with a row {} of 32 px", cells * OPENING_PX, d.row)));
            }
        }
        let entry = LibraryEntry { name: d.name.clone(), kind: AssetKind::Opening, file: file.to_string_lossy().into_owned(), color: Some(color), row: Some(d.row), ..LibraryEntry::default() };
        out.insert(id.clone(), entry);
        openings.push(OpeningType { id: index as u16, name: d.name, atlas: Some(id), color, motion: d.motion, blocks_light: d.blocks_light });
    }
    Ok(openings)
}

/// Reads the grass manifest into library entries and the default grass types.
/// A missing manifest means no built-in grass.
fn load_grass_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<Vec<PlantType>, String> {
    let path = builtin_dir.join(GRASS_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(Vec::new()) };
    let defs: Vec<GrassDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    if defs.len() > MAX_SLOT_TYPES {
        return Err(format!("{}: at most {MAX_SLOT_TYPES} grass types", path.display()));
    }
    let mut grass = Vec::with_capacity(defs.len());
    for (index, d) in defs.into_iter().enumerate() {
        let bad = |why: &str| format!("{}: grass \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("grass", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        let file = path.parent().unwrap().join(&d.file);
        // A missing sheet falls back to the color, like other art in progress.
        if let Ok(bytes) = fs::read(&file) {
            if !matches!(png_size(&bytes), Some((w, TUFT_PX)) if w > 0 && w % TUFT_PX == 0) {
                return Err(bad("needs a PNG strip of 32×32 drawings (32 px high)"));
            }
        }
        let entry = LibraryEntry { name: d.name.clone(), kind: AssetKind::Grass, file: file.to_string_lossy().into_owned(), color: Some(color), ..LibraryEntry::default() };
        out.insert(id.clone(), entry);
        grass.push(PlantType { id: index as u8 + 1, name: d.name, atlas: Some(id), color });
    }
    Ok(grass)
}

/// Reads the tree manifest into library entries (crowns, and trunks as `<id>_trunk`) and the default tree
/// types. A missing manifest means no built-in trees.
fn load_tree_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<Vec<PlantType>, String> {
    let path = builtin_dir.join(TREE_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(Vec::new()) };
    let defs: Vec<TreeDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    if defs.len() > MAX_SLOT_TYPES {
        return Err(format!("{}: at most {MAX_SLOT_TYPES} tree types", path.display()));
    }
    let mut trees = Vec::with_capacity(defs.len());
    for (index, d) in defs.into_iter().enumerate() {
        let bad = |why: &str| format!("{}: tree \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("trees", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        if !(d.space > 0.0 && d.space <= 4.0 && d.height > 0.0 && d.height <= 4.0) {
            return Err(bad("has a bad space or height (0 < tiles ≤ 4)"));
        }
        let file = path.parent().unwrap().join(&d.file);
        // Missing images are left out, like other art in progress.
        if let Ok(bytes) = fs::read(&file) {
            if !matches!(png_size(&bytes), Some((w, h)) if h > 0 && h <= MAX_CROWN_PX && h % 32 == 0 && w > 0 && w % h == 0) {
                return Err(bad("needs a PNG strip of square drawings (32–256 px, whole tiles)"));
            }
        }
        let trunk = match &d.trunk {
            Some(name) => {
                let file = path.parent().unwrap().join(name);
                if fs::read(&file).is_ok_and(|bytes| png_size(&bytes) != Some((TRUNK_PX, TRUNK_PX))) {
                    return Err(bad("needs a 32×32 PNG trunk"));
                }
                let tid = format!("{id}_trunk");
                let entry = LibraryEntry { name: format!("{} trunk", d.name), kind: AssetKind::Trunk, file: file.to_string_lossy().into_owned(), ..LibraryEntry::default() };
                out.insert(tid.clone(), entry);
                Some(tid)
            }
            None => None,
        };
        let entry = LibraryEntry {
            name: d.name.clone(),
            kind: AssetKind::Tree,
            file: file.to_string_lossy().into_owned(),
            color: Some(color),
            tree: Some(TreeShape { space: d.space, height: d.height, cone: d.cone, trunk }),
            ..LibraryEntry::default()
        };
        out.insert(id.clone(), entry);
        trees.push(PlantType { id: index as u8 + 1, name: d.name, atlas: Some(id), color });
    }
    Ok(trees)
}

/// Reads every category folder's prop manifest into library entries. Folders without one are skipped.
fn load_prop_manifests(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<(), String> {
    let Ok(dirs) = fs::read_dir(builtin_dir.join(PROPS_DIR)) else { return Ok(()) };
    let mut paths: Vec<PathBuf> = dirs.flatten().map(|d| d.path().join(PROP_MANIFEST)).filter(|p| p.is_file()).collect();
    paths.sort(); // the same error every run when several are bad
    paths.iter().try_for_each(|p| load_prop_manifest(p, out))
}

fn load_prop_manifest(path: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<(), String> {
    let text = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let m: PropManifest = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let color = parse_color(m.group_color.as_deref()).map_err(|e| format!("{}: groupColor {e}", path.display()))?;
    for d in m.props {
        let bad = |why: &str| format!("{}: prop \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("props", &d.id, out).map_err(&bad)?;
        let light = match d.light {
            Some(l) => {
                if !(0.0 <= l.bright && l.bright <= l.dim && l.dim <= crate::map::MAX_LIGHT_RADIUS) {
                    return Err(bad("has a light with bad radii (0 ≤ bright ≤ dim ≤ 60)"));
                }
                let color = match l.color {
                    Some(c) => parse_color(Some(&c)).map_err(&bad)?,
                    None => 0xffb060,
                };
                Some(ObjLight { offset: l.offset, bright: l.bright, dim: l.dim, color, intensity: l.intensity.clamp(0.0, 1.0), anim: l.anim, shadows: l.shadows, on: true })
            }
            None => None,
        };
        let size_of = |w: u32, h: u32| {
            if !(1..=MAX_PROP_PX).contains(&w) || !(1..=MAX_PROP_PX).contains(&h) {
                return Err(bad(&format!("has a bad width or height (1 to {MAX_PROP_PX} px)")));
            }
            Ok(Some((w as f32 / TILE_PX, h as f32 / TILE_PX)))
        };
        let particles = match d.particles {
            Some(p) => {
                let effect = format!("builtin:effects/{}", p.effect);
                let Some(recipe) = out.get(&effect).and_then(|e| e.effect.as_ref()) else {
                    return Err(bad(&format!("has particles with unknown effect \"{}\"", p.effect)));
                };
                let radius = p.radius.unwrap_or(recipe.radius).clamp(0.0, MAX_PARTICLE_RADIUS);
                let density = p.density.unwrap_or(recipe.density).clamp(0.0, 1.0);
                Some(ObjParticles { effect, offset: p.offset, radius, density, tint: None, on: true })
            }
            None => None,
        };
        let dir = path.parent().unwrap();
        let file_of = |f: &str| dir.join(f).to_string_lossy().into_owned();
        let base = LibraryEntry {
            name: d.name.clone(),
            kind: AssetKind::Prop,
            tag: m.group.clone(),
            category: m.category.clone(),
            theme: m.theme.clone(),
            tags: m.tags.clone(),
            color: Some(color),
            light,
            blocks_light: d.casts_shadows.unwrap_or(m.casts_shadows),
            particles,
            ..LibraryEntry::default()
        };
        let entry = match (&d.file, d.width, d.height, d.variants.is_empty()) {
            (Some(file), Some(w), Some(h), true) => LibraryEntry { size: size_of(w, h)?, normal: prop_normal(&id, &file_of(file), out), file: file_of(file), ..base },
            (None, None, None, false) => {
                let mut ids = Vec::new();
                for v in &d.variants {
                    if !builtin_slug_ok(&v.id) {
                        return Err(bad(&format!("has variant \"{}\": id must be lowercase letters, digits, dashes and underscores", v.id)));
                    }
                    let vid = format!("{id}/{}", v.id);
                    if out.contains_key(&vid) {
                        return Err(bad(&format!("lists variant \"{}\" twice", v.id)));
                    }
                    let ventry = LibraryEntry {
                        normal: prop_normal(&vid, &file_of(&v.file), out),
                        file: file_of(&v.file),
                        size: size_of(v.width, v.height)?,
                        variant_of: Some(id.clone()),
                        variant: Some(v.name.clone()),
                        ..base.clone()
                    };
                    out.insert(vid.clone(), ventry);
                    ids.push(vid);
                }
                // The prop itself shows its first look wherever one image is needed.
                let first = &out[&ids[0]];
                LibraryEntry { file: first.file.clone(), size: first.size, normal: first.normal.clone(), prop_variants: ids, ..base }
            }
            _ => return Err(bad("needs either \"file\", \"width\" and \"height\", or \"variants\"")),
        };
        out.insert(id, entry);
    }
    Ok(())
}

/// Reads the effects manifest into library entries. A missing manifest means no built-in effects.
fn load_effect_manifest(builtin_dir: &Path, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Result<(), String> {
    let path = builtin_dir.join(EFFECT_MANIFEST);
    let Ok(text) = fs::read_to_string(&path) else { return Ok(()) };
    let defs: Vec<EffectDef> = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    for d in defs {
        let bad = |why: &str| format!("{}: effect \"{}\" {why}", path.display(), d.id);
        let id = builtin_id("effects", &d.id, out).map_err(&bad)?;
        let color = parse_color(d.color.as_deref()).map_err(&bad)?;
        check_recipe(&d.recipe).map_err(|e| bad(&e))?;
        let file = path.parent().unwrap().join(&d.sprite).to_string_lossy().into_owned();
        let entry = LibraryEntry { name: d.name, kind: AssetKind::Effect, file, tag: d.tag, color: Some(color), effect: Some(d.recipe), ..LibraryEntry::default() };
        out.insert(id, entry);
    }
    Ok(())
}

fn check_recipe(r: &EffectRecipe) -> Result<(), String> {
    let nums = [r.rate, r.life.0, r.life.1, r.speed.0, r.speed.1, r.dir, r.spread, r.gravity, r.wind, r.drag, r.size.0, r.size.1, r.grow, r.spin, r.flicker, r.radius, r.density];
    if !nums.iter().all(|v| v.is_finite()) {
        return Err("has a value that is not a number".into());
    }
    if !(r.rate > 0.0 && 0.0 < r.life.0 && r.life.0 <= r.life.1 && r.speed.0 <= r.speed.1 && 0.0 < r.size.0 && r.size.0 <= r.size.1) {
        return Err("needs rate > 0 and ranges low ≤ high (life and size above 0)".into());
    }
    if r.burst == 0 || r.frames == 0 || r.cap == 0 {
        return Err("needs burst, frames and cap of at least 1".into());
    }
    if r.colors.is_empty() {
        return Err("needs at least one color".into());
    }
    for c in &r.colors {
        let hex = c.trim_start_matches('#');
        if !(c.starts_with('#') && (hex.len() == 6 || hex.len() == 8) && u32::from_str_radix(hex, 16).is_ok()) {
            return Err(format!("has bad color \"{c}\" (#rrggbb or #rrggbbaa)"));
        }
    }
    Ok(())
}

/// `builtin:<kind>/<slug>`, checking the slug and that it is not taken.
fn builtin_id(kind: &str, slug: &str, out: &BTreeMap<LibraryId, LibraryEntry>) -> Result<LibraryId, &'static str> {
    if !builtin_slug_ok(slug) {
        return Err("id must be lowercase letters, digits, dashes and underscores");
    }
    let id = format!("builtin:{kind}/{slug}");
    if out.contains_key(&id) {
        return Err("is listed twice");
    }
    Ok(id)
}

fn builtin_slug_ok(slug: &str) -> bool {
    !slug.is_empty() && slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

/// `#rrggbb` → 0xRRGGBB; missing = gray.
fn parse_color(hex: Option<&str>) -> Result<u32, &'static str> {
    match hex {
        Some(hex) => u32::from_str_radix(hex.trim_start_matches('#'), 16).map_err(|_| "has a bad color"),
        None => Ok(0x808080),
    }
}

/// Registers `normals/<stem>_n.png` beside a prop image as `<id>_n`, if present. A normal map that is not a
/// PNG the image's size is ignored with a warning: it is cosmetic (design/normal-maps.md).
fn prop_normal(id: &str, image: &str, out: &mut BTreeMap<LibraryId, LibraryEntry>) -> Option<LibraryId> {
    let image = Path::new(image);
    let stem = image.file_stem()?.to_string_lossy();
    let path = image.parent()?.join("normals").join(format!("{stem}_n.png"));
    let size = png_size(&fs::read(&path).ok()?);
    if size.is_none() || size != fs::read(image).ok().and_then(|b| png_size(&b)) {
        eprintln!("{}: normal map ignored, not a PNG the size of {}", path.display(), image.display());
        return None;
    }
    let nid = format!("{id}_n");
    let entry = LibraryEntry { name: format!("{stem} normal map"), kind: AssetKind::NormalMap, file: path.to_string_lossy().into_owned(), ..LibraryEntry::default() };
    out.insert(nid.clone(), entry);
    Some(nid)
}

/// `<stem>_variants.png` next to an atlas, if present; must be 96×96 (3×3 tiles of 32).
fn variants_sheet(atlas: &Path) -> Result<Option<String>, String> {
    let stem = atlas.file_stem().unwrap_or_default().to_string_lossy();
    let path = atlas.with_file_name(format!("{stem}_variants.png"));
    let Ok(bytes) = fs::read(&path) else { return Ok(None) };
    match png_size(&bytes) {
        Some((VARIANTS_PX, VARIANTS_PX)) => Ok(Some(path.to_string_lossy().into_owned())),
        Some((w, h)) => Err(format!("variants sheet must be {VARIANTS_PX}×{VARIANTS_PX} px (3×3 tiles of 32), got {w}×{h}")),
        None => Err("variants sheet is not a PNG".into()),
    }
}

/// Width and height from a PNG's IHDR chunk.
fn png_size(bytes: &[u8]) -> Option<(u32, u32)> {
    const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || &bytes[..8] != SIGNATURE || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let be = |i: usize| u32::from_be_bytes(bytes[i..i + 4].try_into().unwrap());
    Some((be(16), be(20)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_header(w: u32, h: u32) -> Vec<u8> {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        b.extend(w.to_be_bytes());
        b.extend(h.to_be_bytes());
        b
    }

    /// Writes `props/<category>/props.json` with the given `props` list.
    fn write_props(root: &Path, category: &str, props: &str) {
        let dir = root.join("props").join(category);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("props.json"), format!(r##"{{ "group": "Group {category}", "groupColor": "#8a6a40", "props": {props} }}"##)).unwrap();
    }

    #[test]
    fn shipped_manifest_is_valid() {
        let lib = Library::open(std::env::temp_dir().join("gmkit-test-lib-shipped"), Path::new("library")).unwrap();
        assert!(!lib.default_terrains().is_empty());
        assert!(!lib.default_walls().is_empty());
        assert!(lib.default_openings().iter().any(|o| o.motion == OpeningMotion::Fixed));
        assert!(lib.default_openings().iter().any(|o| o.motion == OpeningMotion::Swing));
        assert!(!lib.default_grass().is_empty());
        assert!(!lib.default_trees().is_empty());
        assert!(lib.entries().values().any(|e| e.kind == AssetKind::Prop));
        assert!(lib.entries().values().any(|e| e.kind == AssetKind::Effect));
    }

    #[test]
    fn opening_sheets_are_checked() {
        let root = std::env::temp_dir().join("gmkit-test-openings");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("openings")).unwrap();
        let open = |row: u32, w: u32| {
            let json = format!(r##"[{{ "id": "door", "name": "Door", "file": "doors.png", "row": {row}, "motion": "swing", "blocks_light": true }}]"##);
            fs::write(root.join("openings/openings.json"), json).unwrap();
            fs::write(root.join("openings/doors.png"), png_header(w, 64)).unwrap();
            Library::open(root.join("lib"), &root)
        };
        assert_eq!(open(1, 64).unwrap().entries()["builtin:openings/door"].row, Some(1));
        assert!(open(2, 64).is_err(), "no such row");
        assert!(open(0, 32).is_err(), "a door needs its leaf");
    }

    #[test]
    fn bad_prop_light_is_rejected() {
        let root = std::env::temp_dir().join("gmkit-test-bad-prop");
        let _ = fs::remove_dir_all(&root);
        let props = r##"[{ "id": "lamp", "name": "Lamp", "file": "lamp.png", "width": 32, "height": 32, "light": { "bright": 6, "dim": 3 } }]"##;
        write_props(&root, "misc", props);
        assert!(Library::open(root.join("lib"), &root).is_err());
    }

    #[test]
    fn prop_normal_maps_are_found_by_name() {
        let root = std::env::temp_dir().join("gmkit-test-prop-normals");
        let _ = fs::remove_dir_all(&root);
        let props = r##"[
            { "id": "crate", "name": "Crate", "file": "crate.png", "width": 32, "height": 32 },
            { "id": "rug", "name": "Rug", "file": "rug.png", "width": 32, "height": 32 },
            { "id": "bad", "name": "Bad", "file": "bad.png", "width": 32, "height": 32 },
            { "id": "bed", "name": "Bed", "variants": [{ "id": "blue", "name": "Blue", "file": "Bed - Blue.png", "width": 32, "height": 32 }] }
        ]"##;
        write_props(&root, "misc", props);
        fs::create_dir_all(root.join("props/misc/normals")).unwrap();
        for (f, w) in [("crate.png", 32), ("normals/crate_n.png", 32), ("rug.png", 32), ("rug_n.png", 32), ("bad.png", 32), ("normals/bad_n.png", 64), ("Bed - Blue.png", 32), ("normals/Bed - Blue_n.png", 32)] {
            fs::write(root.join("props/misc").join(f), png_header(w, 32)).unwrap();
        }
        let e = Library::open(root.join("lib"), &root).unwrap().entries();
        assert_eq!(e["builtin:props/crate"].normal.as_deref(), Some("builtin:props/crate_n"));
        assert_eq!(e["builtin:props/crate_n"].kind, AssetKind::NormalMap);
        assert!(e["builtin:props/rug"].normal.is_none(), "_n next to the image, not in normals/, is not used");
        assert!(e["builtin:props/bad"].normal.is_none(), "wrong size is ignored");
        assert_eq!(e["builtin:props/bed/blue"].normal.as_deref(), Some("builtin:props/bed/blue_n"));
        assert_eq!(e["builtin:props/bed"].normal.as_deref(), Some("builtin:props/bed/blue_n"), "prop shows its first look");
    }

    #[test]
    fn prop_variants_become_entries() {
        let root = std::env::temp_dir().join("gmkit-test-prop-variants");
        let _ = fs::remove_dir_all(&root);
        let props = r##"[{ "id": "bed", "name": "Bed", "variants": [
            { "id": "blue", "name": "Blue", "file": "bed-blue.png", "width": 32, "height": 64 },
            { "id": "red", "name": "Red", "file": "bed-red.png", "width": 48, "height": 64 }
        ] }]"##;
        write_props(&root, "misc", props);
        let e = Library::open(root.join("lib"), &root).unwrap().entries();
        let bed = &e["builtin:props/bed"];
        assert_eq!(bed.prop_variants, ["builtin:props/bed/blue", "builtin:props/bed/red"]);
        assert_eq!(bed.size, Some((1.0, 2.0)), "the first look's");
        let (blue, red) = (&e["builtin:props/bed/blue"], &e["builtin:props/bed/red"]);
        assert_eq!((blue.variant.as_deref(), blue.size), (Some("Blue"), Some((1.0, 2.0))));
        assert_eq!((red.variant_of.as_deref(), red.size, red.name.as_str()), (Some("builtin:props/bed"), Some((1.5, 2.0)), "Bed"));

        for bad in [
            r##"[{ "id": "bed", "name": "Bed" }]"##,
            r##"[{ "id": "bed", "name": "Bed", "file": "b.png" }]"##,
            r##"[{ "id": "bed", "name": "Bed", "file": "b.png", "width": 32, "height": 32, "variants": [{ "id": "a", "name": "A", "file": "a.png", "width": 32, "height": 32 }] }]"##,
            r##"[{ "id": "bed", "name": "Bed", "variants": [{ "id": "a", "name": "A", "file": "a.png", "width": 32, "height": 32 }, { "id": "a", "name": "A", "file": "a.png", "width": 32, "height": 32 }] }]"##,
            r##"[{ "id": "bed", "name": "Bed", "file": "b.png", "width": 0, "height": 32 }]"##,
        ] {
            write_props(&root, "misc", bad);
            assert!(Library::open(root.join("lib"), &root).is_err(), "{bad}");
        }
    }

    #[test]
    fn prop_categories_have_their_own_manifests() {
        let root = std::env::temp_dir().join("gmkit-test-prop-categories");
        let _ = fs::remove_dir_all(&root);
        let prop = |id: &str| format!(r##"[{{ "id": "{id}", "name": "Prop", "file": "p.png", "width": 32, "height": 32 }}]"##);
        write_props(&root, "tables", &prop("table"));
        fs::create_dir_all(root.join("props/decor")).unwrap();
        let decor = format!(
            r##"{{ "category": "furniture", "group": "Decor", "groupColor": "#c4b5fd", "theme": "indoor", "tags": ["furniture"], "castsShadows": false, "props": {} }}"##,
            prop("rug")
        );
        fs::write(root.join("props/decor/props.json"), decor).unwrap();
        fs::create_dir_all(root.join("props/unfinished")).unwrap();
        let e = Library::open(root.join("lib"), &root).unwrap().entries();
        assert_eq!(e.len(), 2, "a folder without a manifest is skipped");
        let (table, rug) = (&e["builtin:props/table"], &e["builtin:props/rug"]);
        assert_eq!((table.tag.as_str(), table.color, table.blocks_light), ("Group tables", Some(0x8a6a40), true));
        assert_eq!((rug.tag.as_str(), rug.color, rug.blocks_light), ("Decor", Some(0xc4b5fd), false));
        assert_eq!((rug.category.as_str(), rug.theme.as_str(), rug.tags.as_slice()), ("furniture", "indoor", ["furniture".to_string()].as_slice()));
        assert!(Path::new(&rug.file).ends_with("props/decor/p.png"));

        write_props(&root, "tables", &prop("rug"));
        assert!(Library::open(root.join("lib"), &root).is_err(), "ids are unique across categories");
    }

    #[test]
    fn effects_load_and_props_reference_them() {
        let root = std::env::temp_dir().join("gmkit-test-effects");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("effects")).unwrap();
        let effects = r##"[{ "id": "embers", "name": "Embers", "tag": "fire", "sprite": "spark.png", "glow": true,
            "rate": 6, "life": [1, 2], "speed": [0.4, 1], "colors": ["#ffd070", "#ff602000"], "radius": 0.3 }]"##;
        fs::write(root.join("effects/effects.json"), effects).unwrap();
        let props = r##"[{ "id": "brazier", "name": "Brazier", "file": "b.png", "width": 32, "height": 32, "particles": { "effect": "embers", "offset": [0, -0.2] } }]"##;
        write_props(&root, "misc", props);
        let e = Library::open(root.join("lib"), &root).unwrap().entries();
        let fx = &e["builtin:effects/embers"];
        let r = fx.effect.as_ref().unwrap();
        assert_eq!((fx.kind, r.glow, r.dir, r.cap, r.density), (AssetKind::Effect, true, -90.0, 200, 0.5), "defaults");
        let p = e["builtin:props/brazier"].particles.as_ref().unwrap();
        assert_eq!((p.effect.as_str(), p.offset, p.radius, p.density, p.on), ("builtin:effects/embers", (0.0, -0.2), 0.3, 0.5, true));

        let unknown = r##"[{ "id": "brazier", "name": "Brazier", "file": "b.png", "width": 32, "height": 32, "particles": { "effect": "smoke" } }]"##;
        write_props(&root, "misc", unknown);
        assert!(Library::open(root.join("lib"), &root).is_err(), "unknown effect");
        write_props(&root, "misc", "[]");
        for bad in [
            r##"[{ "id": "a", "name": "A", "sprite": "a.png", "rate": 0, "life": [1, 2], "colors": ["#ffffff"] }]"##,
            r##"[{ "id": "a", "name": "A", "sprite": "a.png", "rate": 1, "life": [2, 1], "colors": ["#ffffff"] }]"##,
            r##"[{ "id": "a", "name": "A", "sprite": "a.png", "rate": 1, "life": [1, 2], "colors": ["red"] }]"##,
            r##"[{ "id": "a", "name": "A", "sprite": "a.png", "rate": 1, "life": [1, 2], "colors": [] }]"##,
        ] {
            fs::write(root.join("effects/effects.json"), bad).unwrap();
            assert!(Library::open(root.join("lib"), &root).is_err(), "{bad}");
        }
    }

    #[test]
    fn grass_sheets_are_checked() {
        let root = std::env::temp_dir().join("gmkit-test-grass-manifest");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("grass")).unwrap();
        let manifest = r##"[{ "id": "short", "name": "Short", "file": "short.png", "color": "#5f6414" }, { "id": "tall", "name": "Tall", "file": "missing.png" }]"##;
        fs::write(root.join("grass/grass.json"), manifest).unwrap();
        fs::write(root.join("grass/short.png"), png_header(128, 32)).unwrap();
        let lib = Library::open(root.join("lib"), &root).unwrap();
        let ids: Vec<_> = lib.default_grass().into_iter().map(|g| (g.id, g.atlas.unwrap(), g.color)).collect();
        assert_eq!(ids, [(1, "builtin:grass/short".into(), 0x5f6414), (2, "builtin:grass/tall".into(), 0x808080)]);
        assert_eq!(lib.entries()["builtin:grass/short"].kind, AssetKind::Grass);
        fs::write(root.join("grass/short.png"), png_header(100, 32)).unwrap();
        assert!(Library::open(root.join("lib"), &root).is_err(), "not whole drawings");
    }

    #[test]
    fn tree_sheets_are_checked() {
        let root = std::env::temp_dir().join("gmkit-test-tree-manifest");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("trees")).unwrap();
        let manifest = |space: f32| {
            format!(r##"[{{ "id": "oak", "name": "Oak", "file": "oak.png", "trunk": "oak_trunk.png", "space": {space}, "height": 0.7, "color": "#37541a" }},
                {{ "id": "bush", "name": "Bush", "file": "missing.png", "space": 0.4, "height": 0.2 }}]"##)
        };
        let open = || Library::open(root.join("lib"), &root);
        fs::write(root.join("trees/trees.json"), manifest(1.1)).unwrap();
        fs::write(root.join("trees/oak.png"), png_header(768, 128)).unwrap();
        fs::write(root.join("trees/oak_trunk.png"), png_header(32, 32)).unwrap();
        let lib = open().unwrap();
        let ids: Vec<_> = lib.default_trees().into_iter().map(|t| (t.id, t.atlas.unwrap(), t.color)).collect();
        assert_eq!(ids, [(1, "builtin:trees/oak".into(), 0x37541a), (2, "builtin:trees/bush".into(), 0x808080)]);
        let e = lib.entries();
        assert_eq!(e["builtin:trees/oak"].tree, Some(TreeShape { space: 1.1, height: 0.7, cone: false, trunk: Some("builtin:trees/oak_trunk".into()) }));
        assert_eq!(e["builtin:trees/oak_trunk"].kind, AssetKind::Trunk);
        assert_eq!(e["builtin:trees/bush"].tree.as_ref().unwrap().trunk, None);

        fs::write(root.join("trees/oak.png"), png_header(700, 128)).unwrap();
        assert!(open().is_err(), "not whole drawings");
        fs::write(root.join("trees/oak.png"), png_header(768, 128)).unwrap();
        fs::write(root.join("trees/oak_trunk.png"), png_header(64, 64)).unwrap();
        assert!(open().is_err(), "trunk size");
        fs::write(root.join("trees/oak_trunk.png"), png_header(32, 32)).unwrap();
        fs::write(root.join("trees/trees.json"), manifest(0.0)).unwrap();
        assert!(open().is_err(), "no space");
    }

    #[test]
    fn import_dedupes_and_validates() {
        let root = std::env::temp_dir().join("gmkit-test-library");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let good = root.join("grass.png");
        let bad = root.join("big.png");

        fs::write(&good, png_header(128, 128)).unwrap();
        fs::write(&bad, png_header(256, 256)).unwrap();

        fs::create_dir_all(root.join("builtin/terrain")).unwrap();
        fs::write(root.join("builtin/terrain/grass.png"), png_header(128, 128)).unwrap();
        fs::write(root.join("builtin/terrain/grass_variants.png"), png_header(96, 96)).unwrap();
        let manifest = r##"[
            { "id": "grass", "name": "Grass", "file": "grass.png", "tag": "natural", "color": "#4f9a48", "variant_weights": [6, 1], "flip": true },
            { "id": "wall", "name": "Wall", "file": "wall.png", "tag": "house", "blocks_light": true, "blocks_move": true }
        ]"##;
        fs::write(root.join("builtin/terrain/terrains.json"), manifest).unwrap();
        fs::create_dir_all(root.join("builtin/wall")).unwrap();
        let walls = r##"[{ "id": "stone", "name": "Stone", "file": "stone.png", "color": "#555555" }]"##;
        fs::write(root.join("builtin/wall/walls.json"), walls).unwrap();
        let props = r##"[
            { "id": "crate", "name": "Crate", "file": "crate.png", "width": 32, "height": 32 },
            { "id": "torch", "name": "Torch", "file": "torch.png", "width": 32, "height": 32, "castsShadows": false, "light": { "offset": [0, -0.25], "bright": 2, "dim": 5, "anim": "Flicker" } }
        ]"##;
        write_props(&root.join("builtin"), "misc", props);

        let mut lib = Library::open(root.join("lib"), &root.join("builtin")).unwrap();
        assert_eq!(lib.read("builtin:terrain/grass").unwrap(), png_header(128, 128));
        let terrains = lib.default_terrains();
        assert_eq!((terrains[0].color, terrains[1].id, terrains[1].blocks_move), (0x4f9a48, 1, true));
        assert_eq!(terrains[1].tag, "house");
        let grass = &lib.entries()["builtin:terrain/grass"];
        assert_eq!((grass.variant_weights.as_slice(), grass.flip), ([6, 1].as_slice(), true));
        assert_eq!(grass.variants.as_deref(), Some("builtin:terrain/grass_variants"));
        assert_eq!(lib.read("builtin:terrain/grass_variants").unwrap(), png_header(96, 96));
        assert!(lib.entries()["builtin:terrain/wall"].variants.is_none());
        let id = lib.import(&good, AssetKind::TerrainAtlas).unwrap();
        assert_eq!(lib.import(&good, AssetKind::TerrainAtlas).unwrap(), id);
        assert!(lib.import(&bad, AssetKind::TerrainAtlas).is_err());

        assert_eq!(lib.read(&id).unwrap(), png_header(128, 128));

        let reopened = Library::open(root.join("lib"), &root.join("builtin")).unwrap();
        assert_eq!(reopened.entries()[&id].name, "grass");
        assert_eq!(reopened.entries().len(), 7, "grass, grass variants, wall terrain, stone wall, 2 props, import");
        let entries = reopened.entries();
        let (crate_, torch) = (&entries["builtin:props/crate"], &entries["builtin:props/torch"]);
        assert_eq!((crate_.kind, crate_.color, crate_.light.is_none(), crate_.blocks_light), (AssetKind::Prop, Some(0x8a6a40), true, true));
        assert!(!torch.blocks_light, "castsShadows: false on the prop");
        let light = torch.light.as_ref().unwrap();
        assert_eq!((light.offset, light.dim, light.color, light.anim, light.shadows), ((0.0, -0.25), 5.0, 0xffb060, LightAnim::Flicker, true));
        let stone = &reopened.default_walls()[0];
        assert_eq!((stone.atlas.as_deref(), stone.color), (Some("builtin:wall/stone"), 0x555555));

        let tall = root.join("tall.png");
        fs::write(&tall, png_header(128, 160)).unwrap();
        assert!(lib.import(&good, AssetKind::WallAtlas).is_ok());
        assert!(lib.import(&tall, AssetKind::WallAtlas).is_err(), "128×160 is not a wall atlas");
    }
}
