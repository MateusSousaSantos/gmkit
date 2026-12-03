//! Every map change is a `Command`. See design/commands.md.

use crate::map::{Layer, LayerId, Map, Terrain, TerrainId, TileCoord};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Cell {
    pub pos: TileCoord,
    pub old: Option<TerrainId>,
    pub new: Option<TerrainId>,
}

/// Undoable layer properties (visibility and lock are view state, see design/layers-ui.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LayerProps {
    pub name: String,
    pub opacity: f32,
    pub variation: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum Command {
    PaintCells { layer: LayerId, cells: Vec<Cell> },
    AddLayer { index: usize, layer: Layer },
    RemoveLayer { index: usize, layer: Layer },
    ReorderLayer { from: usize, to: usize },
    /// Replaces the terrain with `new.id` in a layer (e.g. to assign an atlas).
    EditTerrain { layer: LayerId, old: Terrain, new: Terrain },
    EditLayer { layer: LayerId, old: LayerProps, new: LayerProps },
}

impl Command {
    /// Validates a command from a view and fills in authoritative old state
    /// (old cell values, removed layer contents, old terrain, new layer id).
    /// Returns `None` when the command would change nothing.
    pub fn prepare(self, map: &mut Map) -> Result<Option<Self>, String> {
        let count = map.layers.len();
        let cmd = match self {
            Self::PaintCells { layer, cells } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                if target.locked {
                    return Err("layer is locked".into());
                }
                let mut index: HashMap<TileCoord, usize> = HashMap::new();
                let mut merged: Vec<Cell> = Vec::with_capacity(cells.len());
                for Cell { pos, new, .. } in cells {
                    if let Some(id) = new {
                        target.terrain(id).ok_or("unknown terrain")?;
                    }
                    match index.get(&pos) {
                        Some(&i) => merged[i].new = new,
                        None => {
                            index.insert(pos, merged.len());
                            merged.push(Cell { pos, old: target.get(pos), new });
                        }
                    }
                }
                merged.retain(|c| c.old != c.new);
                if merged.is_empty() {
                    return Ok(None);
                }
                Self::PaintCells { layer, cells: merged }
            }
            Self::AddLayer { index, mut layer } => {
                if index > count {
                    return Err("layer index out of range".into());
                }
                layer.id = map.alloc_layer_id();
                Self::AddLayer { index, layer }
            }
            Self::RemoveLayer { index, layer } => match map.layers.get(index) {
                Some(l) if l.locked => return Err("layer is locked".into()),
                Some(l) if l.id == layer.id && count > 1 => Self::RemoveLayer { index, layer: l.clone() },
                Some(_) if count == 1 => return Err("cannot remove the last layer".into()),
                _ => return Err("layer not found at index".into()),
            },
            Self::ReorderLayer { from, to } => {
                if from >= count || to >= count {
                    return Err("layer index out of range".into());
                }
                if from == to {
                    return Ok(None);
                }
                if map.layers[from].locked {
                    return Err("layer is locked".into());
                }
                Self::ReorderLayer { from, to }
            }
            Self::EditTerrain { layer, new, .. } => {
                if let Some(w) = &new.variant_weights {
                    if w.iter().all(|&w| w == 0) {
                        return Err("at least one variant needs a chance above 0".into());
                    }
                }
                let old = map.layer(layer).ok_or("unknown layer")?.terrain(new.id).ok_or("unknown terrain")?.clone();
                if old == new {
                    return Ok(None);
                }
                Self::EditTerrain { layer, old, new }
            }
            Self::EditLayer { layer, new, .. } => {
                let l = map.layer(layer).ok_or("unknown layer")?;
                let new = LayerProps {
                    name: new.name.trim().to_owned(),
                    opacity: new.opacity.clamp(0.0, 1.0),
                    variation: new.variation.clamp(0.0, 1.0),
                };
                if new.name.is_empty() {
                    return Err("layer name is empty".into());
                }
                let old = LayerProps { name: l.name.clone(), opacity: l.opacity, variation: l.variation };
                if old == new {
                    return Ok(None);
                }
                Self::EditLayer { layer, old, new }
            }
        };
        Ok(Some(cmd))
    }

    /// Applies a prepared command. Infallible: `prepare` already validated it.
    pub fn apply(&self, map: &mut Map) {
        match self {
            Self::PaintCells { layer, cells } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                for c in cells {
                    layer.set(c.pos, c.new);
                }
            }
            Self::AddLayer { index, layer } => map.layers.insert(*index, layer.clone()),
            Self::RemoveLayer { index, .. } => {
                map.layers.remove(*index);
            }
            Self::ReorderLayer { from, to } => {
                let layer = map.layers.remove(*from);
                map.layers.insert(*to, layer);
            }
            Self::EditTerrain { layer, new, .. } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                let slot = layer.terrains.iter_mut().find(|t| t.id == new.id).expect("prepared command");
                *slot = new.clone();
            }
            Self::EditLayer { layer, new, .. } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                layer.name = new.name.clone();
                layer.opacity = new.opacity;
                layer.variation = new.variation;
            }
        }
    }

    /// The command that undoes this one. Undo is applying the inverse.
    pub fn inverse(&self) -> Self {
        match self.clone() {
            Self::PaintCells { layer, cells } => Self::PaintCells {
                layer,
                cells: cells.into_iter().map(|c| Cell { pos: c.pos, old: c.new, new: c.old }).collect(),
            },
            Self::AddLayer { index, layer } => Self::RemoveLayer { index, layer },
            Self::RemoveLayer { index, layer } => Self::AddLayer { index, layer },
            Self::ReorderLayer { from, to } => Self::ReorderLayer { from: to, to: from },
            Self::EditTerrain { layer, old, new } => Self::EditTerrain { layer, old: new, new: old },
            Self::EditLayer { layer, old, new } => Self::EditLayer { layer, old: new, new: old },
        }
    }
}
