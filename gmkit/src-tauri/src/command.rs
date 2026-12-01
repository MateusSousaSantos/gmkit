//! Every map change is a `Command`. See design/commands.md.

use crate::map::{Layer, LayerId, Map, TileCoord, TileId};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Cell {
    pub pos: TileCoord,
    pub old: Option<TileId>,
    pub new: Option<TileId>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum Command {
    PaintTiles { layer: LayerId, cells: Vec<Cell> },
    AddLayer { index: usize, layer: Layer },
    RemoveLayer { index: usize, layer: Layer },
    ReorderLayer { from: usize, to: usize },
}

impl Command {
    /// Validates a command from a view and fills in authoritative old state
    /// (old tile values, removed layer contents, new layer id).
    /// Returns `None` when the command would change nothing.
    pub fn prepare(self, map: &mut Map) -> Result<Option<Self>, String> {
        let count = map.layers.len();
        let cmd = match self {
            Self::PaintTiles { layer, cells } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                let mut index: HashMap<TileCoord, usize> = HashMap::new();
                let mut merged: Vec<Cell> = Vec::with_capacity(cells.len());
                for Cell { pos, new, .. } in cells {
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
                Self::PaintTiles { layer, cells: merged }
            }
            Self::AddLayer { index, mut layer } => {
                if index > count {
                    return Err("layer index out of range".into());
                }
                layer.id = map.alloc_layer_id();
                Self::AddLayer { index, layer }
            }
            Self::RemoveLayer { index, layer } => match map.layers.get(index) {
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
                Self::ReorderLayer { from, to }
            }
        };
        Ok(Some(cmd))
    }

    /// Applies a prepared command. Infallible: `prepare` already validated it.
    pub fn apply(&self, map: &mut Map) {
        match self {
            Self::PaintTiles { layer, cells } => {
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
        }
    }

    /// The command that undoes this one. Undo is applying the inverse.
    pub fn inverse(&self) -> Self {
        match self.clone() {
            Self::PaintTiles { layer, cells } => Self::PaintTiles {
                layer,
                cells: cells.into_iter().map(|c| Cell { pos: c.pos, old: c.new, new: c.old }).collect(),
            },
            Self::AddLayer { index, layer } => Self::RemoveLayer { index, layer },
            Self::RemoveLayer { index, layer } => Self::AddLayer { index, layer },
            Self::ReorderLayer { from, to } => Self::ReorderLayer { from: to, to: from },
        }
    }
}
