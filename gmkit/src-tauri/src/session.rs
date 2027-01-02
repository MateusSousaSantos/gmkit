//! What a session holds, and its edits (design/session.md). Its folder is sessions.rs.

use crate::board::{self, Board, Card, CardId, CardOf, Line};
use crate::command::{clean_character, put, swap_by_id};
use crate::map::{AreaId, Character, CharacterId, CharacterKind, Handout, Map, ObjectId, SessionMapId};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Session {
    pub name: String,
    /// In the order they were added.
    pub maps: Vec<SessionMap>,
    #[serde(default)]
    pub characters: Vec<Character>,
    /// The session's own; a map's stay in the map.
    #[serde(default)]
    pub handouts: Vec<Handout>,
    #[serde(default)]
    pub board: Board<SessionCardOf>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionMap {
    pub id: SessionMapId,
    /// Its folder in `maps/`; follows the map's name.
    pub dir: String,
}

/// What a card of the session's board stands for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum SessionCardOf {
    Character(CharacterId),
    Map(SessionMapId),
    /// `map: None` = the session's own.
    Handout { map: Option<SessionMapId>, file: String },
    Area { map: SessionMapId, id: AreaId },
    Point { map: SessionMapId, id: ObjectId },
    Note(String),
    /// A titled box; what is inside moves with it.
    Frame(String),
}

type SessionCard = Card<SessionCardOf>;

/// An edit of the session, like `Command` is of a map: `old: None` adds, `new: None` removes.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum SessionCommand {
    EditCharacter { old: Option<Character>, new: Option<Character> },
    EditHandout { old: Option<Handout>, new: Option<Handout> },
    EditCard { old: Option<SessionCard>, new: Option<SessionCard> },
    EditLine { old: Option<Line>, new: Option<Line> },
}
use SessionCommand::*;

impl SessionCommand {
    pub fn apply(&self, s: &mut Session) {
        match self {
            EditCharacter { old, new } => put(&mut s.characters, old, new, |c| c.id),
            EditHandout { old, new } => match (old, new) {
                (_, Some(n)) => match s.handouts.iter_mut().find(|h| h.file == n.file) {
                    Some(h) => *h = n.clone(),
                    None => s.handouts.push(n.clone()),
                },
                (Some(o), None) => s.handouts.retain(|h| h.file != o.file),
                (None, None) => {}
            },
            EditCard { old, new } => put(&mut s.board.cards, old, new, |c| c.id),
            EditLine { old, new } => put(&mut s.board.lines, old, new, |l| l.id),
        }
    }

    pub fn inverse(self) -> Self {
        match self {
            EditCharacter { old, new } => EditCharacter { old: new, new: old },
            EditHandout { old, new } => EditHandout { old: new, new: old },
            EditCard { old, new } => EditCard { old: new, new: old },
            EditLine { old, new } => EditLine { old: new, new: old },
        }
    }

    /// Checks an edit from a view and fills in what is there now; `None` if it changes nothing.
    fn prepare(self, s: &Session) -> Result<Option<Self>, String> {
        Ok(match self {
            EditCharacter { old, new } => {
                let new = new.map(clean_character).transpose()?.map(with_sheet);
                let old = swap_by_id(old, new.as_ref(), |c| c.id, |id| s.characters.iter().find(|c| c.id == id))?;
                (old != new).then_some(EditCharacter { old, new })
            }
            EditHandout { old, new } => {
                let Some(file) = new.as_ref().or(old.as_ref()).map(|h| h.file.clone()) else { return Ok(None) };
                let current = s.handouts.iter().find(|h| h.file == file).cloned();
                let new = new.map(|h| Handout { name: h.name.trim().into(), ..h });
                if new.as_ref().is_some_and(|h| h.name.is_empty() || !crate::maps::plain_file_name(&h.file)) {
                    return Err("a handout needs a name and a file".into());
                }
                // The same file added again keeps the name it has.
                (current != new && (old.is_some() || current.is_none())).then_some(EditHandout { old: current, new })
            }
            EditCard { old, new } => {
                let new = new.map(|c| clean_card(s, c)).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |c| c.id, |id| s.board.card(id))?;
                (old != new).then_some(EditCard { old, new })
            }
            EditLine { old, new } => {
                let new = new.map(|l| clean_line(s, l)).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |l| l.id, |id| s.board.line(id))?;
                (old != new).then_some(EditLine { old, new })
            }
        })
    }
}

/// Every player has a ficha.
fn with_sheet(mut c: Character) -> Character {
    if c.kind == CharacterKind::Pc && c.sheet.is_none() {
        c.sheet = Some(Default::default());
    }
    c
}

fn clean_card(s: &Session, card: SessionCard) -> Result<SessionCard, String> {
    let card = board::clean_place(card)?;
    if !shows_something(s, &card.of) {
        return Err("a card needs something to show".into());
    }
    let free = matches!(card.of, SessionCardOf::Note(_) | SessionCardOf::Frame(_));
    if !free && s.board.cards.iter().any(|c| c.id != card.id && c.of == card.of) {
        return Err("it is on the board already".into());
    }
    Ok(card)
}

fn clean_line(s: &Session, mut line: Line) -> Result<Line, String> {
    line.label = line.label.trim().to_owned();
    if line.from.card == line.to.card || !attached(s, &line) {
        return Err("a line joins two cards".into());
    }
    Ok(line)
}

fn attached(s: &Session, line: &Line) -> bool {
    s.board.card(line.from.card).is_some() && s.board.card(line.to.card).is_some()
}

/// Areas, points and handouts of a map are not looked up: one that was deleted there is just not drawn.
fn shows_something(s: &Session, of: &SessionCardOf) -> bool {
    use SessionCardOf::*;
    match of {
        Character(id) => s.characters.iter().any(|c| c.id == *id),
        Handout { map: None, file } => s.handouts.iter().any(|h| h.file == *file),
        Map(map) | Handout { map: Some(map), .. } | Area { map, .. } | Point { map, .. } => s.maps.iter().any(|m| m.id == *map),
        Note(_) | Frame(_) => true,
    }
}

impl Session {
    /// Applies edits in order as one step; returns what really changed. On an error the session may be half changed:
    /// the caller works on a copy.
    pub fn edit(&mut self, commands: Vec<SessionCommand>) -> Result<Vec<SessionCommand>, String> {
        let mut done = Vec::new();
        for cmd in commands {
            if let Some(cmd) = cmd.prepare(self)? {
                cmd.apply(self);
                done.push(cmd);
            }
        }
        done.extend(self.loose_ends());
        Ok(done)
    }

    /// Takes away what pointed to something that is gone: relations, cards and lines.
    fn loose_ends(&mut self) -> Vec<SessionCommand> {
        let mut done = Vec::new();
        let mut run = |s: &mut Self, commands: Vec<SessionCommand>| {
            commands.iter().for_each(|c| c.apply(s));
            done.extend(commands);
        };
        let there = |id| self.characters.iter().any(|c| c.id == id);
        // A new character may get the id of a deleted one: it must not inherit its relations.
        let friendless = self.characters.iter().filter(|c| c.sheet.as_ref().is_some_and(|s| s.relations.iter().any(|r| !there(r.to))));
        let friendless = friendless.map(|c| {
            let mut new = c.clone();
            new.sheet.as_mut().unwrap().relations.retain(|r| there(r.to));
            EditCharacter { old: Some(c.clone()), new: Some(new) }
        });
        let commands = friendless.collect();
        run(self, commands);
        let cards = self.board.cards.iter().filter(|c| !shows_something(self, &c.of));
        let commands = cards.map(|c| EditCard { old: Some(c.clone()), new: None }).collect();
        run(self, commands);
        let lines = self.board.lines.iter().filter(|l| !attached(self, l));
        let commands = lines.map(|l| EditLine { old: Some(l.clone()), new: None }).collect();
        run(self, commands);
        done
    }

    /// Moves a new map's characters in, standing where they were placed; the map's board follows their new ids.
    /// `picture` copies a picture's file into the session and returns its name there.
    pub fn move_in(&mut self, map: &mut Map, id: SessionMapId, picture: impl Fn(&str) -> Option<String>) {
        let mut ids = HashMap::new();
        for mut c in std::mem::take(&mut map.characters) {
            let old = c.id;
            c.on = c.at.map(|_| id);
            c.picture = c.picture.and_then(|p| Some(crate::map::Picture { file: picture(&p.file)?, ..p }));
            // Preparing Raven on three maps must not make three Ravens.
            let same = |k: &&mut Character| k.kind == CharacterKind::Pc && c.kind == k.kind && !c.name.is_empty() && k.name.to_lowercase() == c.name.to_lowercase();
            if let Some(known) = self.characters.iter_mut().find(same) {
                if known.at.is_none() {
                    (known.at, known.on) = (c.at, c.on);
                }
                known.picture = known.picture.take().or(c.picture);
                ids.insert(old, known.id);
                continue;
            }
            c.id = self.characters.iter().map(|k| k.id).max().unwrap_or(0) + 1;
            ids.insert(old, c.id);
            self.join(c);
        }
        for card in &mut map.board.cards {
            if let CardOf::Character(c) = &mut card.of {
                *c = ids.get(c).copied().unwrap_or(*c);
            }
        }
    }

    /// The characters as a map of the session sees them: all of them, but only those standing on it are placed.
    pub fn cast(&self, map: SessionMapId) -> Vec<Character> {
        let seen = |c: &Character| {
            let here = c.on == Some(map);
            Character { at: c.at.filter(|_| here), on: c.on.filter(|_| !here), ..c.clone() }
        };
        self.characters.iter().map(seen).collect()
    }

    /// Takes the characters back from a map that was open, as they are there now.
    pub fn keep(&mut self, map: SessionMapId, cast: &[Character]) {
        let before = std::mem::take(&mut self.characters);
        for c in cast {
            let mut c = c.clone();
            let known = before.iter().find(|k| k.id == c.id);
            (c.at, c.on) = match known {
                _ if c.at.is_some() => (c.at, Some(map)),
                // Not placed here, but it still stands on another map.
                Some(k) if k.on != Some(map) => (k.at, k.on),
                _ => (None, None),
            };
            if known.is_some() {
                self.characters.push(with_sheet(c));
            } else {
                self.join(c);
            }
        }
        self.loose_ends();
    }

    /// Adds a character. A player gets a ficha, and a card beside the other players'.
    fn join(&mut self, c: Character) {
        let (id, player) = (c.id, c.kind == CharacterKind::Pc);
        self.characters.push(with_sheet(c));
        if !player {
            return;
        }
        let is_player = |of: &SessionCardOf| matches!(of, SessionCardOf::Character(id) if self.characters.iter().any(|c| c.id == *id && c.kind == CharacterKind::Pc));
        let last = self.board.cards.iter().filter(|c| is_player(&c.of)).max_by(|a, b| a.pos.0.total_cmp(&b.pos.0));
        let top = self.board.cards.iter().map(|c| c.pos).min_by(|a, b| a.1.total_cmp(&b.1));
        let pos = match (last, top) {
            (Some(c), _) => (c.pos.0 + PLAYER_STEP.0, c.pos.1),
            (None, Some(p)) => (p.0, p.1 - PLAYER_STEP.1),
            (None, None) => (0.0, 0.0),
        };
        self.place(pos, PLAYER_STEP, SessionCardOf::Character(id));
    }

    /// Adds a map's folder to the list, with a card beside the other maps'. Returns its id.
    pub fn add_map(&mut self, dir: String) -> SessionMapId {
        let id = self.maps.iter().map(|m| m.id + 1).max().unwrap_or(0);
        self.maps.push(SessionMap { id, dir });
        let last = self.board.cards.iter().filter(|c| matches!(c.of, SessionCardOf::Map(_))).max_by(|a, b| a.pos.0.total_cmp(&b.pos.0));
        let left = self.board.cards.iter().map(|c| c.pos.0).min_by(f32::total_cmp);
        let bottom = self.board.cards.iter().map(|c| c.pos.1).max_by(f32::total_cmp);
        let pos = match (last, left, bottom) {
            (Some(c), ..) => (c.pos.0 + MAP_STEP.0, c.pos.1),
            (None, Some(x), Some(y)) => (x, y + MAP_STEP.1),
            _ => (0.0, 0.0),
        };
        self.place(pos, MAP_STEP, SessionCardOf::Map(id));
        id
    }

    /// Puts a card at `pos`, or further right where nothing is in its way.
    fn place(&mut self, mut pos: (f32, f32), room: (f32, f32), of: SessionCardOf) {
        while let Some(x) = self.board.cards.iter().filter_map(|c| {
            let size = room_of(c);
            let over = pos.0 < c.pos.0 + size.0 && c.pos.0 < pos.0 + room.0 && pos.1 < c.pos.1 + size.1 && c.pos.1 < pos.1 + room.1;
            over.then_some(c.pos.0 + size.0)
        }).max_by(f32::total_cmp) {
            pos.0 = x;
        }
        let id: CardId = self.board.cards.iter().map(|c| c.id).max().unwrap_or(0) + 1;
        self.board.cards.push(Card { id, pos, size: None, of });
    }

    /// Takes a map off the list, with its cards; characters on it stay in the session, not placed.
    pub fn forget_map(&mut self, id: SessionMapId) {
        self.maps.retain(|m| m.id != id);
        for c in self.characters.iter_mut().filter(|c| c.on == Some(id)) {
            (c.at, c.on) = (None, None);
        }
        self.loose_ends();
    }
}

/// From one player's card to the next, or up from the topmost card; the view has the same (session/edits.ts).
const PLAYER_STEP: (f32, f32) = (340.0, 300.0);
/// From one map's card to the next, or down from the lowest card.
const MAP_STEP: (f32, f32) = (292.0, 260.0);

/// The room a card takes, gap included. The view knows the true heights; this is close enough to stay clear.
fn room_of(c: &Card<SessionCardOf>) -> (f32, f32) {
    let (w, h) = match c.of {
        SessionCardOf::Character(_) => PLAYER_STEP,
        SessionCardOf::Map(_) => MAP_STEP,
        SessionCardOf::Handout { .. } => (220.0, 200.0),
        SessionCardOf::Area { .. } => (350.0, 240.0),
        SessionCardOf::Point { .. } => (310.0, 160.0),
        SessionCardOf::Note(_) => (280.0, 100.0),
        SessionCardOf::Frame(_) => (380.0, 260.0),
    };
    c.size.map_or((w, h), |s| (s.0 + 20.0, s.1.max(h - 20.0) + 20.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::End;
    use crate::sheet::{Relation, Sheet};

    fn character(id: CharacterId, name: &str, kind: CharacterKind, at: Option<(f32, f32)>) -> Character {
        Character { id, name: name.into(), kind, role: String::new(), picture: None, color: 0, size: 1.0, at, hidden: false, description: String::new(), notes: String::new(), light: None, particles: None, on: None, sheet: None }
    }
    use CharacterKind::{Npc, Pc};

    fn add(c: Character) -> SessionCommand {
        EditCharacter { old: None, new: Some(c) }
    }

    fn card(id: CardId, of: SessionCardOf) -> SessionCommand {
        EditCard { old: None, new: Some(Card { id, pos: (0.0, 0.0), size: None, of }) }
    }

    fn map(characters: Vec<Character>) -> Map {
        let mut map = Map::new(crate::map::test_terrains());
        map.characters = characters;
        map
    }

    #[test]
    fn deleting_a_character_takes_its_card_lines_and_relations_in_one_step() {
        let mut s = Session::default();
        let ana = Character { sheet: Some(Sheet { relations: vec![Relation { to: 2, points: 9, text: String::new() }], ..Sheet::default() }), ..character(1, "Ana", Pc, None) };
        let end = |card| End { card, clue: None };
        s.edit(vec![
            add(character(2, "Lia", Pc, None)),
            add(ana),
            card(1, SessionCardOf::Character(2)),
            card(2, SessionCardOf::Note("n".into())),
            EditLine { old: None, new: Some(Line { id: 1, from: end(1), to: end(2), label: String::new() }) },
        ])
        .unwrap();
        assert!(s.characters[0].sheet.is_some(), "every player has a ficha");
        assert_eq!(s.characters[1].sheet.as_ref().unwrap().relations[0].points, 3, "clamped");
        assert!(s.clone().edit(vec![card(3, SessionCardOf::Character(2))]).is_err(), "already there");
        assert!(s.clone().edit(vec![card(3, SessionCardOf::Map(0))]).is_err(), "no such map");

        let full = s.clone();
        let done = s.edit(vec![EditCharacter { old: Some(s.characters[0].clone()), new: None }]).unwrap();
        assert_eq!((s.characters.len(), s.board.cards.len(), s.board.lines.len()), (1, 1, 0));
        assert!(s.characters[0].sheet.as_ref().unwrap().relations.is_empty());
        done.into_iter().rev().for_each(|c| c.inverse().apply(&mut s));
        assert_eq!((s.characters.len(), s.board.cards.len(), s.board.lines.len()), (2, 2, 1));
        assert_eq!(s.characters.iter().find(|c| c.id == 1), full.characters.iter().find(|c| c.id == 1));
    }

    #[test]
    fn a_maps_characters_move_in_and_a_pc_stays_one() {
        let mut s = Session::default();
        let mut casa = map(vec![character(1, "Raven", Pc, None), character(2, "Bruno", Npc, Some((1.0, 1.0)))]);
        casa.board.cards.push(Card { id: 1, pos: (0.0, 0.0), size: None, of: CardOf::Character(2) });
        s.move_in(&mut casa, 0, |_| None);
        let mut igreja = map(vec![character(1, "Bruno", Npc, None), character(2, "raven", Pc, Some((5.0, 5.0)))]);
        igreja.board.cards.push(Card { id: 1, pos: (0.0, 0.0), size: None, of: CardOf::Character(2) });
        s.move_in(&mut igreja, 1, |_| None);
        assert!(casa.characters.is_empty() && igreja.characters.is_empty());
        let names: Vec<_> = s.characters.iter().map(|c| (c.id, c.name.as_str(), c.on)).collect();
        assert_eq!(names, [(1, "Raven", Some(1)), (2, "Bruno", Some(0)), (3, "Bruno", None)]);
        assert_eq!(igreja.board.cards[0].of, CardOf::Character(1), "the map's board knows the new id");
        assert_eq!(s.board.cards.len(), 1, "only the player gets a card");
        s.move_in(&mut igreja, 1, |_| None);
        assert_eq!(s.characters.len(), 3, "nothing left to move");
    }

    #[test]
    fn added_maps_do_not_cover_other_cards() {
        let mut s = Session::default();
        s.add_map("a".into());
        s.edit(vec![add(character(1, "Raven", Pc, None)), EditCard { old: None, new: Some(Card { id: 9, pos: (300.0, 0.0), size: None, of: SessionCardOf::Character(1) }) }]).unwrap();
        s.add_map("b".into());
        assert_eq!(s.board.cards.last().unwrap().pos, (640.0, 0.0));
    }

    #[test]
    fn a_map_gives_the_characters_back() {
        let mut s = Session::default();
        s.edit(vec![add(character(1, "Raven", Pc, None)), add(character(2, "Bruno", Npc, None)), add(character(3, "Krampus", Npc, None))]).unwrap();
        (s.characters[0].at, s.characters[0].on) = (Some((1.0, 1.0)), Some(0));
        (s.characters[1].at, s.characters[1].on) = (Some((2.0, 2.0)), Some(1));
        let mut cast = s.cast(1);
        assert_eq!(cast.iter().map(|c| c.at.is_some()).collect::<Vec<_>>(), [false, true, false]);
        cast[1].at = None;
        cast[2].at = Some((3.0, 3.0));
        cast.push(character(4, "Lia", Pc, None));
        s.keep(1, &cast);
        let on: Vec<_> = s.characters.iter().map(|c| (c.on, c.at.is_some())).collect();
        assert_eq!(on, [(Some(0), true), (None, false), (Some(1), true), (None, false)]);
        assert_eq!(s.board.cards.len(), 1, "a new player gets a card");
        // Walks over from the other map; another is deleted.
        let mut cast = s.cast(1);
        cast[0].at = Some((9.0, 9.0));
        cast.remove(1);
        s.keep(1, &cast);
        assert_eq!((s.characters.len(), s.characters[0].on), (3, Some(1)));
        s.forget_map(1);
        assert!(s.characters.iter().all(|c| c.on.is_none() && c.at.is_none()));
    }
}
