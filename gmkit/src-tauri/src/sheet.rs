//! A player's ficha, after the Playtest Gamma sheet (design/sheets.md).

use crate::map::CharacterId;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Die {
    #[default]
    D4,
    D6,
    D8,
    D10,
    D12,
    D20,
}

/// Points or boxes: what is left (or filled) now, and the most there can be.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Pool {
    pub now: u16,
    pub max: u16,
}

impl Pool {
    fn clean(self) -> Self {
        let max = self.max.min(MAX_POOL);
        Self { now: self.now.min(max), max }
    }
}

const MAX_POOL: u16 = 200;
/// Boxes of an ability.
const MAX_COUNTER: u16 = 12;
const MAX_RELATION: u8 = 3;
const CROP_ZOOM: (f32, f32) = (0.01, 8.0);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Profile {
    Executor,
    Analista,
    Vigilante,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sheet {
    /// Who plays it.
    pub player: String,
    pub concept: String,
    pub profile: Option<Profile>,
    pub vocation: String,
    pub age: String,
    pub level: u8,
    /// Físico, Mente, Emoção.
    pub attributes: [Die; 3],
    /// By the perícia's name; one that is missing is a d4.
    pub skills: BTreeMap<String, Die>,
    pub pv: Pool,
    pub pd: Pool,
    pub abilities: Vec<Ability>,
    pub items: Vec<Item>,
    pub story: String,
    pub sin: String,
    pub relations: Vec<Relation>,
    /// How the picture sits in its frame; `None` = around the token's face.
    #[serde(default)]
    pub portrait: Option<Crop>,
}

/// The square of one picture that is seen in the ficha's frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Crop {
    /// The picture it is for; with another one it does nothing.
    pub file: String,
    /// Middle of the square, 0–1 across the image.
    pub center: (f32, f32),
    /// 1 = as large as fits in the image; less shows more than that, up to the whole image.
    pub zoom: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ability {
    pub name: String,
    pub text: String,
    /// Boxes that fill as it is used; End scene empties them.
    pub counter: Option<Pool>,
    /// PD to use it.
    pub cost: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub name: String,
    pub spaces: u8,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Relation {
    pub to: CharacterId,
    pub points: u8,
    pub text: String,
}

impl Default for Sheet {
    fn default() -> Self {
        let pool = Pool { now: 10, max: 10 };
        Self {
            player: String::new(),
            concept: String::new(),
            profile: None,
            vocation: String::new(),
            age: String::new(),
            level: 1,
            attributes: [Die::D4; 3],
            skills: BTreeMap::new(),
            pv: pool,
            pd: pool,
            abilities: Vec::new(),
            items: Vec::new(),
            story: String::new(),
            sin: String::new(),
            relations: Vec::new(),
            portrait: None,
        }
    }
}

impl Sheet {
    /// Keeps numbers in range and drops what says nothing.
    pub fn clean(mut self) -> Self {
        self.pv = self.pv.clean();
        self.pd = self.pd.clean();
        self.skills.retain(|_, die| *die != Die::D4);
        for a in &mut self.abilities {
            a.counter = a.counter.map(|c| Pool { max: c.max.min(MAX_COUNTER), ..c }.clean()).filter(|c| c.max > 0);
            a.cost = a.cost.filter(|&c| c > 0);
        }
        for r in &mut self.relations {
            r.points = r.points.min(MAX_RELATION);
        }
        self.relations.retain(|r| r.points > 0 || !r.text.is_empty());
        self.portrait = self.portrait.filter(|c| [c.center.0, c.center.1, c.zoom].iter().all(|v| v.is_finite())).map(|c| Crop {
            center: (c.center.0.clamp(0.0, 1.0), c.center.1.clamp(0.0, 1.0)),
            zoom: c.zoom.clamp(CROP_ZOOM.0, CROP_ZOOM.1),
            ..c
        });
        self
    }
}
