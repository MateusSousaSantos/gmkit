//! The GM's planning board: cards for areas, points, handouts, characters and notes, joined by lines (design/board.md).
//! GM only: never sent to players.

use crate::command::Command;
use crate::map::{AreaId, CharacterId, Map, ObjectId, Point};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Unique on the board; chosen by the view, so one step can add a card and a line to it.
/// Free ids may come back: undo history is linear, so an id never means two cards at once.
pub type CardId = u32;
pub type LineId = u32;
/// Marks a check or tool of a point that a line is attached to; unique within the point, 0 = no line has needed it.
pub type ClueId = u32;

/// `Of` is what a card can stand for: a session's board has more kinds (sessions.rs).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Board<Of = CardOf> {
    pub cards: Vec<Card<Of>>,
    pub lines: Vec<Line>,
}

impl<Of> Default for Board<Of> {
    fn default() -> Self {
        Self { cards: Vec::new(), lines: Vec::new() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Card<Of = CardOf> {
    pub id: CardId,
    /// Top left corner, px at zoom 1.
    pub pos: (f32, f32),
    /// `None` = the card's own size. The height counts only for areas; the others are as tall as what is in them.
    pub size: Option<(f32, f32)>,
    pub of: Of,
}

/// What a card stands for. All but a note only point to it, so its text is in one place.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum CardOf {
    Area(AreaId),
    /// An object with a point part.
    Point(ObjectId),
    /// `Handout::file`
    Handout(String),
    /// A PC or NPC (design/tokens.md).
    Character(CharacterId),
    /// The picture of the whole map.
    Map,
    Note(String),
}

/// An arrow drawn by the GM.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub id: LineId,
    pub from: End,
    pub to: End,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct End {
    pub card: CardId,
    /// The row it is attached to; `None` = the card itself.
    pub clue: Option<Clue>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub enum Clue {
    /// A check or tool of a point.
    Row(ClueId),
    /// The Recapitular and Compartilhar clues of an area.
    Recap,
    Share,
}

const CARD_SIZE: (f32, f32) = (80.0, 10_000.0);

impl<Of> Board<Of> {
    pub fn card(&self, id: CardId) -> Option<&Card<Of>> {
        self.cards.iter().find(|c| c.id == id)
    }

    pub fn line(&self, id: LineId) -> Option<&Line> {
        self.lines.iter().find(|l| l.id == id)
    }
}

/// Checks a card from a view and clamps its size.
pub fn clean_card(map: &Map, card: Card) -> Result<Card, String> {
    let card = clean_place(card)?;
    if !shows_something(map, &card.of) {
        return Err("a card needs something to show".into());
    }
    let twin = |c: &Card| c.id != card.id && c.of == card.of;
    if !matches!(card.of, CardOf::Note(_)) && map.board.cards.iter().any(twin) {
        return Err("it is on the board already".into());
    }
    Ok(card)
}

/// Checks where a card is and clamps its size.
pub fn clean_place<Of>(mut card: Card<Of>) -> Result<Card<Of>, String> {
    let (w, h) = card.size.unwrap_or_default();
    if ![card.pos.0, card.pos.1, w, h].iter().all(|v| v.is_finite()) {
        return Err("card has a bad position or size".into());
    }
    let clamp = |v: f32| v.clamp(CARD_SIZE.0, CARD_SIZE.1);
    card.size = card.size.map(|(w, h)| (clamp(w), clamp(h)));
    Ok(card)
}

/// Checks a line from a view.
pub fn clean_line(map: &Map, mut line: Line) -> Result<Line, String> {
    line.label = line.label.trim().to_owned();
    if line.from.card == line.to.card {
        return Err("a line joins two cards".into());
    }
    if !attached(map, &line.from) || !attached(map, &line.to) {
        return Err("a line needs a card at both ends".into());
    }
    Ok(line)
}

/// Clue ids of a point must tell its rows apart.
pub fn clue_ids_unique(point: &Point) -> bool {
    let mut seen = HashSet::new();
    clue_ids(point).all(|id| seen.insert(id))
}

/// Commands that take off the board what lost its area, point, handout, character, card or clue. Run after every edit,
/// so no command has to know what else might be on the board.
pub fn loose_ends(map: &mut Map) -> Vec<Command> {
    let cards: Vec<Card> = map.board.cards.iter().filter(|c| !shows_something(map, &c.of)).cloned().collect();
    let mut commands: Vec<Command> = cards.into_iter().map(|c| Command::EditCard { old: Some(c), new: None }).collect();
    commands.iter().for_each(|c| c.apply(map));
    let lines: Vec<Line> = map.board.lines.iter().filter(|l| !attached(map, &l.from) || !attached(map, &l.to)).cloned().collect();
    for l in lines {
        let cmd = Command::EditLine { old: Some(l), new: None };
        cmd.apply(map);
        commands.push(cmd);
    }
    commands
}

fn point(map: &Map, id: ObjectId) -> Option<&Point> {
    map.layers.iter().flat_map(|l| &l.objects).find(|o| o.id == id)?.point.as_ref()
}

fn clue_ids(point: &Point) -> impl Iterator<Item = ClueId> {
    let checks = point.skills.iter().flat_map(|s| &s.checks).map(|c| c.id);
    checks.chain(point.tools.iter().map(|t| t.id)).filter(|&id| id != 0)
}

fn shows_something(map: &Map, of: &CardOf) -> bool {
    match of {
        CardOf::Area(id) => map.area(*id).is_some(),
        CardOf::Point(id) => point(map, *id).is_some(),
        CardOf::Handout(file) => map.handouts.iter().any(|h| h.file == *file),
        CardOf::Character(id) => map.character(*id).is_some(),
        CardOf::Map | CardOf::Note(_) => true,
    }
}

fn attached(map: &Map, end: &End) -> bool {
    let Some(card) = map.board.card(end.card) else { return false };
    match (end.clue, &card.of) {
        (None, _) | (Some(Clue::Recap | Clue::Share), CardOf::Area(_)) => true,
        (Some(Clue::Row(id)), CardOf::Point(o)) => point(map, *o).is_some_and(|p| clue_ids(p).any(|have| have == id)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editor::Editor;
    use crate::map::{Area, Check, Handout, MapObject, PointSkill, PointTool, test_terrains};

    fn card(id: CardId, of: CardOf) -> Command {
        Command::EditCard { old: None, new: Some(Card { id, pos: (0.0, 0.0), size: None, of }) }
    }

    fn line(id: LineId, from: (CardId, Option<Clue>), to: (CardId, Option<Clue>)) -> Command {
        let end = |(card, clue)| End { card, clue };
        Command::EditLine { old: None, new: Some(Line { id, from: end(from), to: end(to), label: " a ".into() }) }
    }

    fn object(point: Option<Point>) -> MapObject {
        MapObject { id: 1, name: None, pos: (0.0, 0.0), rotation: 0.0, scale: 1.0, hidden: false, sprite: Some("x".into()), light: None, particles: None, point, blocks_light: false }
    }

    /// Area 1, point 1 with a check (id 1) and a tool (id 2), a handout, each on the board as cards 1, 2, 3, and note 4.
    fn board() -> Editor {
        let mut ed = Editor::new(test_terrains());
        ed.apply(Command::EditArea { old: None, new: Some(Area::new(0)) }).unwrap();
        let check = Check { id: 1, dt: Some(8), info: "a".into() };
        let tool = PointTool { id: 2, name: "x".into(), info: String::new(), files: vec![], setup: None };
        let point = Point { skills: vec![PointSkill { name: "Percepção".into(), checks: vec![check] }], tools: vec![tool], ..Point::default() };
        ed.apply(Command::EditObject { layer: 1, index: 0, old: None, new: Some(object(Some(point))) }).unwrap();
        ed.apply(Command::EditHandout { old: None, new: Some(Handout { file: "a.png".into(), name: "a".into() }) }).unwrap();
        for (id, of) in [(1, CardOf::Area(1)), (2, CardOf::Point(1)), (3, CardOf::Handout("a.png".into())), (4, CardOf::Note("n".into()))] {
            ed.apply(card(id, of)).unwrap();
        }
        ed
    }

    #[test]
    fn cards_and_lines_are_checked() {
        let mut ed = board();
        assert!(ed.apply(card(4, CardOf::Map)).is_err(), "id taken");
        assert!(ed.apply(card(5, CardOf::Point(1))).is_err(), "already on the board");
        assert!(ed.apply(card(5, CardOf::Area(9))).is_err(), "no such area");
        ed.apply(card(5, CardOf::Note("n".into()))).unwrap();
        assert!(ed.apply(line(1, (2, None), (2, Some(Clue::Row(1))))).is_err(), "same card");
        assert!(ed.apply(line(1, (2, Some(Clue::Row(7))), (3, None))).is_err(), "no such clue");
        assert!(ed.apply(line(1, (3, Some(Clue::Recap)), (2, None))).is_err(), "only areas recap");
        assert!(ed.apply(line(1, (9, None), (2, None))).is_err(), "no such card");
        ed.apply(line(1, (2, Some(Clue::Row(1))), (3, None))).unwrap();
        assert_eq!(ed.map.board.line(1).unwrap().label, "a");
        // A note and the line to it, in one step.
        ed.apply(Command::Batch { commands: vec![card(6, CardOf::Note(String::new())), line(2, (3, None), (6, None))] }).unwrap();
        ed.undo();
        assert_eq!((ed.map.board.cards.len(), ed.map.board.lines.len()), (5, 1));

        let old = ed.map.board.card(1).cloned().unwrap();
        let new = Card { size: Some((1.0, 500.0)), pos: (3.0, 4.0), ..old.clone() };
        ed.apply(Command::EditCard { old: Some(old.clone()), new: Some(new) }).unwrap();
        assert_eq!(ed.map.board.card(1).unwrap().size, Some((80.0, 500.0)));
        ed.undo();
        assert_eq!(ed.map.board.card(1), Some(&old));
        let text = ron::to_string(&ed.map).unwrap();
        assert_eq!(ron::from_str::<Map>(&text).unwrap().board, ed.map.board);
    }

    #[test]
    fn what_goes_takes_its_card_and_lines_in_one_step() {
        let mut ed = board();
        ed.apply(line(1, (1, Some(Clue::Share)), (4, None))).unwrap();
        ed.apply(line(2, (2, Some(Clue::Row(1))), (4, None))).unwrap();
        ed.apply(line(3, (2, Some(Clue::Row(2))), (3, None))).unwrap();
        let full = ed.map.board.clone();
        let ids = |ed: &Editor| {
            let b = &ed.map.board;
            let (mut c, mut l): (Vec<_>, Vec<_>) = (b.cards.iter().map(|c| c.id).collect(), b.lines.iter().map(|l| l.id).collect());
            c.sort();
            l.sort();
            (c, l)
        };
        let o = ed.map.layers[0].objects[0].clone();
        let edit = |new: Option<MapObject>| Command::EditObject { layer: 1, index: 0, old: Some(o.clone()), new };
        let mut fewer = o.clone();
        fewer.point.as_mut().unwrap().skills.clear();
        let cases = [
            (Command::EditArea { old: Some(ed.map.areas[0].clone()), new: None }, (vec![2, 3, 4], vec![2, 3])),
            (edit(None), (vec![1, 3, 4], vec![1])),
            (edit(Some(object(None))), (vec![1, 3, 4], vec![1])),
            (edit(Some(fewer)), (vec![1, 2, 3, 4], vec![1, 3])),
            (Command::EditHandout { old: Some(ed.map.handouts[0].clone()), new: None }, (vec![1, 2, 4], vec![1, 2])),
            (Command::EditCard { old: full.card(4).cloned(), new: None }, (vec![1, 2, 3], vec![3])),
        ];
        for (cmd, left) in cases {
            ed.apply(cmd).unwrap();
            assert_eq!(ids(&ed), left);
            ed.undo();
            assert_eq!(ids(&ed), (vec![1, 2, 3, 4], vec![1, 2, 3]));
            ed.redo();
            assert_eq!(ids(&ed), left);
            ed.undo();
        }
        let mut twins = o.clone();
        twins.point.as_mut().unwrap().tools[0].id = 1;
        assert!(ed.apply(edit(Some(twins))).is_err(), "two rows with one id");
    }
}
