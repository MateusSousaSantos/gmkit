//! Finding rooms enclosed by walls, to create areas from. See design/areas.md.

use crate::command::{AreaCell, Command};
use crate::map::{Area, AreaId, CHUNK_SIZE, EdgeCoord, Map, TileCoord};
use std::collections::{HashMap, HashSet, VecDeque};

/// Longest run of missing wall pieces between two wall ends on one line that detection treats as
/// closed: doorways, until doors exist.
const MAX_DOORWAY: i32 = 2;

/// Cells inside `min..=max` (inclusive) are where the map has content; a flood that leaves
/// them is not enclosed.
struct Bounds {
    min: (i32, i32),
    max: (i32, i32),
}

impl Bounds {
    /// Every chunk with tiles or walls, plus one cell around.
    fn of(map: &Map) -> Option<Self> {
        let chunks = map.layers.iter().flat_map(|l| l.tiles.keys().chain(l.walls.keys()));
        let mut b: Option<Self> = None;
        for c in chunks {
            let (x0, y0) = (c.0 * CHUNK_SIZE - 1, c.1 * CHUNK_SIZE - 1);
            let (x1, y1) = (x0 + CHUNK_SIZE + 1, y0 + CHUNK_SIZE + 1);
            b = Some(match b {
                None => Self { min: (x0, y0), max: (x1, y1) },
                Some(b) => Self { min: (b.min.0.min(x0), b.min.1.min(y0)), max: (b.max.0.max(x1), b.max.1.max(y1)) },
            });
        }
        b
    }

    fn contains(&self, TileCoord(x, y): TileCoord) -> bool {
        x >= self.min.0 && x <= self.max.0 && y >= self.min.1 && y <= self.max.1
    }
}

fn has_wall(map: &Map, edge: EdgeCoord) -> bool {
    map.layers.iter().any(|l| l.wall(edge).is_some())
}

/// A light-blocking terrain (thick wall) on any layer.
fn solid(map: &Map, pos: TileCoord) -> bool {
    map.layers.iter().any(|l| l.get(pos).and_then(|id| l.terrain(id)).is_some_and(|t| t.blocks_light))
}

fn has_floor(map: &Map, pos: TileCoord) -> bool {
    map.layers.iter().any(|l| l.get(pos).is_some())
}

/// True if detection may not cross `edge`: a wall, or a short gap between two wall ends on its line.
fn closed(map: &Map, edge: EdgeCoord) -> bool {
    if has_wall(map, edge) {
        return true;
    }
    // Neighbouring edge `k` steps along the line.
    let along = |k: i32| {
        let TileCoord(x, y) = edge.cell;
        match edge.side {
            crate::map::Side::Top => EdgeCoord::top(x + k, y),
            _ => EdgeCoord::left(x, y + k),
        }
    };
    // Missing pieces before the line's wall in direction `dir`, or None if no wall is close enough.
    let open_run = |dir: i32| (1..=MAX_DOORWAY).find(|&k| has_wall(map, along(dir * k))).map(|k| k - 1);
    match (open_run(-1), open_run(1)) {
        (Some(a), Some(b)) => a + b + 1 <= MAX_DOORWAY,
        _ => false,
    }
}

/// The 4 neighbours of a cell with the edge between them.
fn neighbours(TileCoord(x, y): TileCoord) -> [(TileCoord, EdgeCoord); 4] {
    [
        (TileCoord(x + 1, y), EdgeCoord::left(x + 1, y)),
        (TileCoord(x - 1, y), EdgeCoord::left(x, y)),
        (TileCoord(x, y + 1), EdgeCoord::top(x, y + 1)),
        (TileCoord(x, y - 1), EdgeCoord::top(x, y)),
    ]
}

/// Floods from `start` within `bounds`. Returns the cells reached and whether the flood is
/// enclosed (never reached the edge of `bounds`).
fn flood(map: &Map, bounds: &Bounds, start: TileCoord) -> (Vec<TileCoord>, bool) {
    let mut seen = HashSet::from([start]);
    let mut queue = VecDeque::from([start]);
    let mut cells = Vec::new();
    let mut enclosed = true;
    while let Some(pos) = queue.pop_front() {
        cells.push(pos);
        for (next, edge) in neighbours(pos) {
            if seen.contains(&next) || solid(map, next) || closed(map, edge) {
                continue;
            }
            if !bounds.contains(next) {
                enclosed = false;
                continue;
            }
            seen.insert(next);
            queue.push_back(next);
        }
    }
    (cells, enclosed)
}

/// The enclosed space around `start`, minus cells already in another area.
pub fn room_at(map: &Map, start: TileCoord, keep: Option<AreaId>) -> Result<Vec<TileCoord>, String> {
    let bounds = Bounds::of(map).ok_or("the map is empty")?;
    if !bounds.contains(start) || solid(map, start) {
        return Err("not a floor cell".into());
    }
    let (cells, enclosed) = flood(map, &bounds, start);
    if !enclosed {
        return Err("not enclosed: close the walls around it".into());
    }
    Ok(cells.into_iter().filter(|&c| map.area_at(c).is_none_or(|a| Some(a) == keep)).collect())
}

/// Every enclosed space with floor that touches no area yet.
pub fn rooms(map: &Map) -> Vec<Vec<TileCoord>> {
    let Some(bounds) = Bounds::of(map) else { return Vec::new() };
    let mut seen: HashSet<TileCoord> = HashSet::new();
    let mut out = Vec::new();
    let mut chunks: Vec<_> = map.layers.iter().flat_map(|l| l.tiles.keys().copied()).collect();
    chunks.sort_by_key(|c| (c.1, c.0));
    chunks.dedup();
    for c in chunks {
        for i in 0..CHUNK_SIZE * CHUNK_SIZE {
            let pos = TileCoord(c.0 * CHUNK_SIZE + i % CHUNK_SIZE, c.1 * CHUNK_SIZE + i / CHUNK_SIZE);
            if seen.contains(&pos) || !has_floor(map, pos) || solid(map, pos) {
                continue;
            }
            let (cells, enclosed) = flood(map, &bounds, pos);
            seen.extend(cells.iter().copied());
            if enclosed && cells.iter().all(|&c| map.area_at(c).is_none()) {
                out.push(cells);
            }
        }
    }
    out
}

/// Commands that add `cells` to `area`, or to a new area (one undo step).
pub fn fill_command(map: &Map, cells: Vec<TileCoord>, area: Option<AreaId>) -> (Command, AreaId) {
    let (id, add) = match area {
        Some(id) => (id, None),
        // `prepare` gives the added area the next id.
        None => (map.next_area_id(), Some(Command::EditArea { old: None, new: Some(Area::new(map.next_area_id())) })),
    };
    let paint = Command::PaintAreas { cells: cells.into_iter().map(|pos| AreaCell { pos, old: None, new: Some(id) }).collect() };
    match add {
        Some(add) => (Command::Batch { commands: vec![add, paint] }, id),
        None => (paint, id),
    }
}

/// Rooms grouped into buildings: rooms that touch across a wall share a group.
pub fn buildings(rooms: Vec<Vec<TileCoord>>) -> Vec<Vec<Vec<TileCoord>>> {
    let owner: HashMap<TileCoord, usize> = rooms.iter().enumerate().flat_map(|(i, cells)| cells.iter().map(move |&c| (c, i))).collect();
    let mut group: Vec<usize> = (0..rooms.len()).collect();
    fn find(group: &mut [usize], i: usize) -> usize {
        let mut r = i;
        while group[r] != r {
            r = group[r];
        }
        group[i] = r;
        r
    }
    for (i, cells) in rooms.iter().enumerate() {
        for &c in cells {
            for (next, _) in neighbours(c) {
                if let Some(&j) = owner.get(&next) {
                    let (a, b) = (find(&mut group, i), find(&mut group, j));
                    group[a.max(b)] = a.min(b);
                }
            }
        }
    }
    let mut out: Vec<Vec<Vec<TileCoord>>> = Vec::new();
    let mut slot: HashMap<usize, usize> = HashMap::new();
    for (i, cells) in rooms.into_iter().enumerate() {
        let root = find(&mut group, i);
        let k = *slot.entry(root).or_insert_with(|| {
            out.push(Vec::new());
            out.len() - 1
        });
        out[k].push(cells);
    }
    out
}

/// One `Batch` adding an area per building: a lone room is a plain area, several become rooms of a
/// new area. Ids follow the map's next id, in the order `prepare` assigns them.
pub fn rooms_command(map: &Map, buildings: Vec<Vec<Vec<TileCoord>>>) -> Command {
    let mut id = map.next_area_id();
    let mut commands = Vec::new();
    let mut paint = |commands: &mut Vec<Command>, cells: Vec<TileCoord>, area: AreaId| {
        commands.push(Command::PaintAreas { cells: cells.into_iter().map(|pos| AreaCell { pos, old: None, new: Some(area) }).collect() });
    };
    for mut rooms in buildings {
        let building = id;
        id += 1;
        commands.push(Command::EditArea { old: None, new: Some(Area::new(building)) });
        if rooms.len() == 1 {
            paint(&mut commands, rooms.pop().unwrap(), building);
            continue;
        }
        for (n, cells) in rooms.into_iter().enumerate() {
            let room = Area { name: format!("Room {}", n + 1), parent: Some(building), ..Area::new(id) };
            id += 1;
            commands.push(Command::EditArea { old: None, new: Some(room) });
            paint(&mut commands, cells, id - 1);
        }
    }
    Command::Batch { commands }
}

/// Edge-connected pieces of an area's own cells, largest first.
pub fn pieces(map: &Map, id: AreaId) -> Vec<Vec<TileCoord>> {
    let cells: HashSet<TileCoord> = map.area_cells_of(id).into_iter().collect();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut sorted: Vec<TileCoord> = cells.iter().copied().collect();
    sorted.sort_by_key(|c| (c.1, c.0));
    for start in sorted {
        if !seen.insert(start) {
            continue;
        }
        let mut piece = vec![start];
        let mut i = 0;
        while i < piece.len() {
            for (next, _) in neighbours(piece[i]) {
                if cells.contains(&next) && seen.insert(next) {
                    piece.push(next);
                }
            }
            i += 1;
        }
        out.push(piece);
    }
    out.sort_by_key(|p| std::cmp::Reverse(p.len()));
    out
}

/// One `Batch` that keeps the largest piece of `id` and moves every other piece to a new area with the
/// same settings (design/areas.md, Editor: Split). Areas with rooms can't be split.
pub fn split_command(map: &Map, id: AreaId) -> Result<Option<Command>, String> {
    let area = map.area(id).ok_or("unknown area")?;
    if map.rooms_of(id).next().is_some() {
        return Err("split the rooms instead".into());
    }
    let pieces = pieces(map, id);
    if pieces.len() < 2 {
        return Ok(None);
    }
    let mut next = map.next_area_id();
    let mut commands = Vec::new();
    for (n, cells) in pieces.into_iter().enumerate().skip(1) {
        let new = Area { id: next, name: format!("{} {}", area.name, n + 1), ..Area::new(next) };
        let new = Area { ambient: area.ambient, covered: area.covered, weather_inside: area.weather_inside, roof: area.roof.clone(), open: area.open, parent: area.parent, ..new };
        commands.push(Command::EditArea { old: None, new: Some(new) });
        commands.push(Command::PaintAreas { cells: cells.into_iter().map(|pos| AreaCell { pos, old: Some(id), new: Some(next) }).collect() });
        next += 1;
    }
    Ok(Some(Command::Batch { commands }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editor::Editor;
    use crate::map::{EdgeWall, test_terrains, test_wall_types};

    /// Floor on (0,0)..(n+2,n+2) and a box of edge walls around the n×n cells from (1,1), minus `skip`.
    fn room(n: i32, skip: &[EdgeCoord]) -> Editor {
        let mut ed = Editor::new(test_terrains());
        let layer = &mut ed.map.layers[0];
        layer.wall_types = test_wall_types();
        for y in 0..n + 3 {
            for x in 0..n + 3 {
                layer.set(TileCoord(x, y), Some(0));
            }
        }
        for i in 1..=n {
            for e in [EdgeCoord::top(i, 1), EdgeCoord::top(i, n + 1), EdgeCoord::left(1, i), EdgeCoord::left(n + 1, i)] {
                if !skip.contains(&e) {
                    layer.set_wall(e, Some(EdgeWall { ty: 0 }));
                }
            }
        }
        ed
    }

    #[test]
    fn closed_room_is_found() {
        let ed = room(4, &[]);
        let cells = room_at(&ed.map, TileCoord(2, 2), None).unwrap();
        assert_eq!(cells.len(), 16);
        assert!(room_at(&ed.map, TileCoord(0, 0), None).is_err(), "outside leaks");
        assert_eq!(rooms(&ed.map).len(), 1);
    }

    #[test]
    fn doorways_up_to_two_tiles_count_as_closed() {
        let two = room(6, &[EdgeCoord::top(3, 1), EdgeCoord::top(4, 1)]);
        assert_eq!(room_at(&two.map, TileCoord(3, 3), None).unwrap().len(), 36);
        let three = room(6, &[EdgeCoord::top(3, 1), EdgeCoord::top(4, 1), EdgeCoord::top(5, 1)]);
        assert!(room_at(&three.map, TileCoord(3, 3), None).is_err());
        // A gap at a corner has a wall on one side only.
        let corner = room(6, &[EdgeCoord::top(1, 1)]);
        assert!(room_at(&corner.map, TileCoord(3, 3), None).is_err());
    }

    #[test]
    fn detect_rooms_adds_areas_once_and_undoes() {
        let mut ed = room(3, &[]);
        let cmd = rooms_command(&ed.map, buildings(rooms(&ed.map)));
        ed.apply(cmd).unwrap();
        assert_eq!(ed.map.areas.len(), 1);
        let id = ed.map.areas[0].id;
        assert_eq!(ed.map.area_at(TileCoord(2, 2)), Some(id));
        assert_eq!(ed.map.area_at(TileCoord(0, 0)), None);
        assert!(rooms(&ed.map).is_empty(), "a room already in an area is skipped");
        ed.undo();
        assert!(ed.map.areas.is_empty() && ed.map.area_cells.is_empty());
    }

    #[test]
    fn bucket_fills_the_selected_area_and_skips_other_areas() {
        let mut ed = room(3, &[]);
        let (cmd, a) = fill_command(&ed.map, vec![TileCoord(2, 2)], None);
        ed.apply(cmd).unwrap();
        let (cmd, b) = fill_command(&ed.map, room_at(&ed.map, TileCoord(3, 3), None).unwrap(), None);
        assert_ne!(a, b);
        ed.apply(cmd).unwrap();
        assert_eq!(ed.map.area_at(TileCoord(2, 2)), Some(a), "cell already in an area stays there");
        assert_eq!(ed.map.area_cells_of(b).len(), 8);
        let (cmd, _) = fill_command(&ed.map, room_at(&ed.map, TileCoord(3, 3), Some(a)).unwrap(), Some(a));
        ed.apply(cmd).unwrap();
        assert_eq!(ed.map.area_cells_of(a).len(), 1, "cells of b stay with b");
    }

    #[test]
    fn removing_an_area_clears_its_cells_and_undo_restores_them() {
        let mut ed = room(3, &[]);
        ed.apply(rooms_command(&ed.map, buildings(rooms(&ed.map)))).unwrap();
        let area = ed.map.areas[0].clone();
        let renamed = Area { name: "  Tavern ".into(), ..area.clone() };
        ed.apply(Command::EditArea { old: Some(area.clone()), new: Some(renamed) }).unwrap();
        assert_eq!(ed.map.areas[0].name, "Tavern");
        ed.apply(Command::EditArea { old: Some(area.clone()), new: None }).unwrap();
        assert!(ed.map.areas.is_empty() && ed.map.area_cells.is_empty());
        ed.undo();
        assert_eq!(ed.map.area_cells_of(area.id).len(), 9);
        let bad = Command::PaintAreas { cells: vec![AreaCell { pos: TileCoord(0, 0), old: None, new: Some(99) }] };
        assert!(ed.apply(bad).is_err(), "unknown area");
    }

    #[test]
    fn rooms_touching_across_a_wall_become_one_building() {
        // A 6×6 box split by a wall at x = 4 (with a doorway at y = 3), plus a separate 1-room hut.
        let mut ed = room(6, &[]);
        let layer = &mut ed.map.layers[0];
        for y in 1..=6 {
            if y != 3 {
                layer.set_wall(EdgeCoord::left(4, y), Some(EdgeWall { ty: 0 }));
            }
        }
        for y in 0..12 {
            for x in 0..14 {
                layer.set(TileCoord(x, y), Some(0));
            }
        }
        for i in 10..12 {
            for e in [EdgeCoord::top(i, 9), EdgeCoord::top(i, 11), EdgeCoord::left(10, i - 1), EdgeCoord::left(12, i - 1)] {
                layer.set_wall(e, Some(EdgeWall { ty: 0 }));
            }
        }
        let groups = buildings(rooms(&ed.map));
        let mut sizes: Vec<usize> = groups.iter().map(Vec::len).collect();
        sizes.sort();
        assert_eq!(sizes, [1, 2], "the split house is one building of 2 rooms; the hut stands alone");
        ed.apply(rooms_command(&ed.map, groups)).unwrap();
        assert_eq!(ed.map.areas.len(), 4, "house, its 2 rooms, hut");
        let house = ed.map.areas.iter().find(|a| ed.map.rooms_of(a.id).count() == 2).unwrap().id;
        let left = ed.map.area_at(TileCoord(2, 2)).unwrap();
        assert_eq!(ed.map.area(left).unwrap().parent, Some(house));
        assert!(ed.map.area_cells_of(house).is_empty(), "the building's cells are its rooms'");

        // Nesting rules.
        let hut = ed.map.areas.iter().find(|a| a.parent.is_none() && a.id != house).unwrap().clone();
        let room = ed.map.area(left).unwrap().clone();
        let under = |a: &Area, p| Command::EditArea { old: Some(a.clone()), new: Some(Area { parent: Some(p), ..a.clone() }) };
        assert!(ed.apply(under(&hut, left)).is_err(), "no rooms in rooms");
        let house_area = ed.map.area(house).unwrap().clone();
        assert!(ed.apply(under(&house_area, hut.id)).is_err(), "an area with rooms can't become a room");
        ed.apply(under(&hut, house)).unwrap();
        assert_eq!(ed.map.rooms_of(house).count(), 3);
        assert!(ed.apply(under(&room, room.id)).is_err());

        // Deleting the building takes its rooms and cells, in one undo step.
        let before = ed.map.areas.clone();
        ed.apply(Command::EditArea { old: Some(house_area), new: None }).unwrap();
        assert!(ed.map.areas.is_empty() && ed.map.area_cells.is_empty());
        ed.undo();
        assert_eq!(ed.map.areas.len(), before.len());
        assert_eq!(ed.map.area_at(TileCoord(2, 2)), Some(left));
    }

    #[test]
    fn areas_save_and_load() {
        let mut ed = room(3, &[]);
        ed.apply(rooms_command(&ed.map, buildings(rooms(&ed.map)))).unwrap();
        let dir = std::env::temp_dir().join("gmkit-test-areas");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.areas, ed.map.areas);
        assert_eq!(loaded.map.area_cells_of(ed.map.areas[0].id).len(), 9);
        let json = serde_json::to_string(&loaded.map).unwrap();
        assert!(serde_json::from_str::<Map>(&json).is_ok());
        let (cmd, _) = fill_command(&loaded.map, vec![TileCoord(0, 0)], None);
        loaded.apply(cmd).unwrap();
        assert_eq!(loaded.map.areas.last().unwrap().id, 2, "next id survives a save");
    }

    #[test]
    fn split_keeps_the_largest_piece_and_undoes() {
        let mut ed = room(3, &[]);
        let id = areas_test_add(&mut ed, &[TileCoord(1, 1), TileCoord(2, 1), TileCoord(5, 5)]);
        let cmd = split_command(&ed.map, id).unwrap().unwrap();
        ed.apply(cmd).unwrap();
        assert_eq!(ed.map.areas.len(), 2);
        assert_eq!(ed.map.area_cells_of(id).len(), 2);
        let other = ed.map.area_at(TileCoord(5, 5)).unwrap();
        assert_ne!(other, id);
        assert!(split_command(&ed.map, id).unwrap().is_none());
        ed.undo().unwrap();
        assert_eq!(ed.map.areas.len(), 1);
        assert_eq!(ed.map.area_at(TileCoord(5, 5)), Some(id));
    }

    fn areas_test_add(ed: &mut Editor, cells: &[TileCoord]) -> AreaId {
        let (cmd, id) = fill_command(&ed.map, cells.to_vec(), None);
        ed.apply(cmd).unwrap();
        id
    }
}
