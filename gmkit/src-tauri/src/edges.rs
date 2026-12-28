//! Blocking edges from wall terrains and edge walls. See design/walls.md;
//! light edges for shadows: design/lighting.md; doors and windows: design/openings.md.

use crate::map::{CHUNK_SIZE, ChunkCoord, EdgeCoord, EdgeWall, Layer, MAX_OPEN, Map, Motion, Opening, OpeningType, TileCoord};
use serde::Serialize;
use std::collections::BTreeSet;

/// A segment between grid vertices where light and/or movement is blocked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Edge {
    pub a: (i32, i32),
    pub b: (i32, i32),
    pub blocks_light: bool,
    pub blocks_move: bool,
}

/// (blocks_light, blocks_move) for a cell: blocking on any layer counts, but hidden layers don't stop light.
fn blocking(map: &Map, pos: TileCoord) -> (bool, bool) {
    map.layers.iter().fold((false, false), |(light, mv), layer| {
        match layer.get(pos).and_then(|id| layer.terrain(id)) {
            Some(t) => (light || (layer.visible && t.blocks_light), mv || t.blocks_move),
            None => (light, mv),
        }
    })
}

/// (blocks_light, blocks_move) from edge walls on that edge: any layer counts, but hidden layers don't stop light.
/// An open door blocks neither along the edge, a window or a shut glass door only movement.
fn wall_blocking(map: &Map, edge: EdgeCoord) -> (bool, bool) {
    map.layers.iter().fold((false, false), |(light, mv), l| {
        let Some(wall) = l.wall(edge) else { return (light, mv) };
        let (stops_light, stops_move) = match opening_of(l, wall) {
            Some((o, t)) => (t.blocks_light && o.open == 0, o.open == 0),
            None => (true, true),
        };
        (light || (l.visible && stops_light), mv || stops_move)
    })
}

fn opening_of(layer: &Layer, wall: EdgeWall) -> Option<(Opening, &OpeningType)> {
    let o = wall.opening?;
    Some((o, layer.opening_type(o.ty)?))
}

/// What still stops light where a door or window of a visible layer lets it through, in the chunk at (x0, y0):
/// the leaves of an open solid door.
fn opening_segs(map: &Map, x0: i32, y0: i32, out: &mut Vec<Seg>) {
    let chunk = ChunkCoord(x0.div_euclid(CHUNK_SIZE), y0.div_euclid(CHUNK_SIZE));
    for layer in map.layers.iter().filter(|l| l.visible && l.walls.contains_key(&chunk)) {
        for i in 0..CHUNK_SIZE * CHUNK_SIZE {
            let (x, y) = (x0 + i % CHUNK_SIZE, y0 + i / CHUNK_SIZE);
            for (edge, along, inward) in [(EdgeCoord::top(x, y), (1.0, 0.0), (0.0, 1.0)), (EdgeCoord::left(x, y), (0.0, 1.0), (1.0, 0.0))] {
                let Some((o, ty)) = layer.wall(edge).and_then(|w| opening_of(layer, w)) else { continue };
                if !ty.blocks_light || o.open == 0 {
                    continue; // glass, or a whole wall, in the merged runs
                }
                // `s` tiles along the edge, `d` tiles to the owning cell's side.
                let at = |s: f32, d: f32| (x as f32 + along.0 * s + inward.0 * d, y as f32 + along.1 * s + inward.1 * d);
                let side = if o.outward { -1.0 } else { 1.0 };
                let (sin, cos) = (o.open as f32).to_radians().sin_cos();
                let mut leaf = |end: bool, len: f32| {
                    let (hinge, dir) = if end { (1.0, -1.0) } else { (0.0, 1.0) };
                    out.push(Seg { a: at(hinge, 0.0), b: at(hinge + dir * cos * len, side * sin * len) });
                };
                match ty.motion {
                    Motion::Fixed => {}
                    Motion::Swing => leaf(o.hinge_end, 1.0),
                    Motion::Double => {
                        leaf(false, 0.5);
                        leaf(true, 0.5);
                    }
                    // The part not yet inside the wall it slides into.
                    Motion::Slide if o.open < MAX_OPEN => {
                        let left = 1.0 - o.open as f32 / MAX_OPEN as f32;
                        let (s, e) = if o.hinge_end { (1.0 - left, 1.0) } else { (0.0, left) };
                        out.push(Seg { a: at(s, 0.0), b: at(e, 0.0) });
                    }
                    Motion::Slide => {}
                }
            }
        }
    }
}

/// Edges owned by chunks in `min..=max`, merged into straight runs.
/// Each cell owns its left and top edge, so every edge belongs to exactly one chunk.
pub fn blocking_edges(map: &Map, min: ChunkCoord, max: ChunkCoord) -> Vec<Edge> {
    let mut edges = Vec::new();
    for (cx, cy) in owning_chunks(map, min, max) {
        chunk_edges(map, cx * CHUNK_SIZE, cy * CHUNK_SIZE, &mut edges);
    }
    edges
}

/// Chunks in `min..=max` that can own edges: they have edge walls, or they or the chunk
/// left of or above them have cells.
fn owning_chunks(map: &Map, min: ChunkCoord, max: ChunkCoord) -> BTreeSet<(i32, i32)> {
    map
        .layers
        .iter()
        .flat_map(|l| {
            let walls = l.walls.keys().map(|c| (c.0, c.1));
            l.tiles.keys().flat_map(|c| [(c.0, c.1), (c.0 + 1, c.1), (c.0, c.1 + 1)]).chain(walls)
        })
        .filter(|&(x, y)| x >= min.0 && x <= max.0 && y >= min.1 && y <= max.1)
        .collect()
}

/// A segment that stops light, in tile units.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Seg {
    pub a: (f32, f32),
    pub b: (f32, f32),
}

/// Light edges of chunks in `min..=max`, grouped by owning chunk; chunks without any are left out.
/// Edge walls block on their grid line, except where a door or window lets light through. Light-blocking terrain blocks half a tile inside its
/// cells, so the rim of a thick wall is lit (design/lighting.md).
pub fn light_edges(map: &Map, min: ChunkCoord, max: ChunkCoord) -> Vec<(ChunkCoord, Vec<Seg>)> {
    owning_chunks(map, min, max)
        .into_iter()
        .filter_map(|(cx, cy)| {
            let segs = chunk_light_edges(map, cx * CHUNK_SIZE, cy * CHUNK_SIZE);
            (!segs.is_empty()).then_some((ChunkCoord(cx, cy), segs))
        })
        .collect()
}

/// What casts sun shadows in one chunk (design/lighting.md, Sun), in tiles.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct SunShadows {
    /// Outline of light-blocking terrain (not eroded) and edge walls, merged into runs.
    pub segs: Vec<Seg>,
    /// Light-blocking cells as row runs `(y, x_start, x_end)`, end exclusive: wall tops stay lit.
    pub solid: Vec<(i32, i32, i32)>,
}

/// Sun shadow casters of chunks in `min..=max`, grouped by owning chunk; chunks without any are left out.
pub fn sun_shadows(map: &Map, min: ChunkCoord, max: ChunkCoord) -> Vec<(ChunkCoord, SunShadows)> {
    owning_chunks(map, min, max)
        .into_iter()
        .filter_map(|(cx, cy)| {
            let (x0, y0) = (cx * CHUNK_SIZE, cy * CHUNK_SIZE);
            let mut edges = Vec::new();
            chunk_edges(map, x0, y0, &mut edges);
            let mut segs: Vec<Seg> = edges
                .into_iter()
                .filter(|e| e.blocks_light)
                .map(|e| Seg { a: (e.a.0 as f32, e.a.1 as f32), b: (e.b.0 as f32, e.b.1 as f32) })
                .collect();
            opening_segs(map, x0, y0, &mut segs);
            let mut solid = Vec::new();
            runs(CHUNK_SIZE, |y, x| blocking(map, TileCoord(x0 + x, y0 + y)).0, |y, a, b| solid.push((y0 + y, x0 + a, x0 + b)));
            (!segs.is_empty() || !solid.is_empty()).then_some((ChunkCoord(cx, cy), SunShadows { segs, solid }))
        })
        .collect()
}

/// Calls `emit(line, start, end)` for each run of steps `0..len` on lines `0..len` where `on` holds.
fn runs(len: i32, on: impl Fn(i32, i32) -> bool, mut emit: impl FnMut(i32, i32, i32)) {
    for line in 0..len {
        let mut start = None;
        for step in 0..=len {
            match (step < len && on(line, step), start) {
                (true, None) => start = Some(step),
                (false, Some(s)) => {
                    emit(line, s, step);
                    start = None;
                }
                _ => {}
            }
        }
    }
}

fn chunk_light_edges(map: &Map, x0: i32, y0: i32) -> Vec<Seg> {
    let mut out = Vec::new();
    let seg = |a: (i32, i32), b: (i32, i32), unit: f32| Seg {
        a: (a.0 as f32 * unit, a.1 as f32 * unit),
        b: (b.0 as f32 * unit, b.1 as f32 * unit),
    };

    // Light-blocking terrain on the half-tile grid. Blocking areas are eroded by half a tile
    // (a half-cell is solid when its cell and the three cells toward its corner all block),
    // and parts too thin to keep a solid core block along their center line instead.
    let n = CHUNK_SIZE + 3;
    let cells: Vec<bool> = (0..n * n).map(|i| blocking(map, TileCoord(x0 - 2 + i % n, y0 - 2 + i / n)).0).collect();
    let cell = |x: i32, y: i32| cells[((y - y0 + 2) * n + (x - x0 + 2)) as usize];
    let solid = |sx: i32, sy: i32| {
        let (x, y) = (sx.div_euclid(2), sy.div_euclid(2));
        let dx = if sx.rem_euclid(2) == 0 { -1 } else { 1 };
        let dy = if sy.rem_euclid(2) == 0 { -1 } else { 1 };
        cell(x, y) && cell(x + dx, y) && cell(x, y + dy) && cell(x + dx, y + dy)
    };
    let isolated = |x: i32, y: i32| !(cell(x - 1, y) || cell(x + 1, y) || cell(x, y - 1) || cell(x, y + 1));
    // Half of a blocking cell's center line, along `line` (odd = through cell centers):
    // drawn toward a blocking neighbor, and both ways for a cell on its own.
    let center = |horizontal: bool, line: i32, step: i32| {
        if line.rem_euclid(2) == 0 {
            return false;
        }
        let across = (line - 1).div_euclid(2);
        let along = step.div_euclid(2);
        let d = if step.rem_euclid(2) == 1 { 1 } else { -1 };
        let at = |a: i32| if horizontal { cell(a, across) } else { cell(across, a) };
        let alone = if horizontal { isolated(along, across) } else { isolated(across, along) };
        at(along) && (at(along + d) || alone)
    };
    let blocks = |a: bool, b: bool, center: bool| a != b || (!a && !b && center);
    let (sx0, sy0) = (2 * x0, 2 * y0);
    runs(
        2 * CHUNK_SIZE,
        |line, step| {
            let (sx, sy) = (sx0 + step, sy0 + line);
            blocks(solid(sx, sy), solid(sx, sy - 1), center(true, sy, sx))
        },
        |line, a, b| out.push(seg((sx0 + a, sy0 + line), (sx0 + b, sy0 + line), 0.5)),
    );
    runs(
        2 * CHUNK_SIZE,
        |line, step| {
            let (sx, sy) = (sx0 + line, sy0 + step);
            blocks(solid(sx, sy), solid(sx - 1, sy), center(false, sx, sy))
        },
        |line, a, b| out.push(seg((sx0 + line, sy0 + a), (sx0 + line, sy0 + b), 0.5)),
    );

    // Edge walls, on their grid lines.
    let wall = |edge| wall_blocking(map, edge).0;
    runs(
        CHUNK_SIZE,
        |line, step| wall(EdgeCoord::top(x0 + step, y0 + line)),
        |line, a, b| out.push(seg((x0 + a, y0 + line), (x0 + b, y0 + line), 1.0)),
    );
    runs(
        CHUNK_SIZE,
        |line, step| wall(EdgeCoord::left(x0 + line, y0 + step)),
        |line, a, b| out.push(seg((x0 + line, y0 + a), (x0 + line, y0 + b), 1.0)),
    );
    opening_segs(map, x0, y0, &mut out);
    out
}

fn chunk_edges(map: &Map, x0: i32, y0: i32, out: &mut Vec<Edge>) {
    let n = CHUNK_SIZE + 1;
    // Flags for cells x0-1..x0+31, y0-1..y0+31.
    let grid: Vec<(bool, bool)> =
        (0..n * n).map(|i| blocking(map, TileCoord(x0 - 1 + i % n, y0 - 1 + i / n))).collect();
    let at = |x: i32, y: i32| grid[((y - y0 + 1) * n + (x - x0 + 1)) as usize];
    let diff = |p: (bool, bool), q: (bool, bool)| (p.0 != q.0, p.1 != q.1);

    // Top edges, merged along each row; then left edges, merged along each column.
    for horizontal in [true, false] {
        for line in 0..CHUNK_SIZE {
            let mut run: Option<(i32, (bool, bool))> = None;
            for step in 0..=CHUNK_SIZE {
                // One step past the end closes the last run.
                let flags = if step == CHUNK_SIZE {
                    (false, false)
                } else {
                    let (x, y) = if horizontal { (x0 + step, y0 + line) } else { (x0 + line, y0 + step) };
                    let (other, edge) =
                        if horizontal { (at(x, y - 1), EdgeCoord::top(x, y)) } else { (at(x - 1, y), EdgeCoord::left(x, y)) };
                    let (light, mv) = diff(at(x, y), other);
                    let (wall_light, wall_mv) = wall_blocking(map, edge);
                    (light || wall_light, mv || wall_mv)
                };
                if run.is_some_and(|(_, f)| f == flags) {
                    continue;
                }
                if let Some((start, (light, mv))) = run.take().filter(|(_, f)| *f != (false, false)) {
                    let (a, b) = if horizontal {
                        ((x0 + start, y0 + line), (x0 + step, y0 + line))
                    } else {
                        ((x0 + line, y0 + start), (x0 + line, y0 + step))
                    };
                    out.push(Edge { a, b, blocks_light: light, blocks_move: mv });
                }
                run = Some((step, flags));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WALL: u16 = 4;

    #[test]
    fn wall_outline_is_merged() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.set(TileCoord(-1, 0), Some(WALL)); // straddles a chunk border
        layer.set(TileCoord(0, 0), Some(WALL));
        layer.set(TileCoord(5, 5), Some(2)); // grass: no edges
        let all = ChunkCoord(-10, -10);
        let mut edges = blocking_edges(&map, all, ChunkCoord(10, 10));
        edges.sort_by_key(|e| (e.a, e.b));
        let e = |a, b| Edge { a, b, blocks_light: true, blocks_move: true };
        // Chunk borders split runs: each chunk owns its own part of the outline.
        assert_eq!(
            edges,
            vec![
                e((-1, 0), (-1, 1)),
                e((-1, 0), (0, 0)),
                e((-1, 1), (0, 1)),
                e((0, 0), (1, 0)),
                e((0, 1), (1, 1)),
                e((1, 0), (1, 1)),
            ]
        );
    }

    #[test]
    fn light_stops_half_a_tile_inside_thick_walls() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        // A 3×2 block of wall at (2..5, 2..4).
        for x in 2..5 {
            for y in 2..4 {
                layer.set(TileCoord(x, y), Some(WALL));
            }
        }
        let chunks = light_edges(&map, ChunkCoord(-1, -1), ChunkCoord(1, 1));
        assert_eq!(chunks.len(), 1);
        let mut segs = chunks[0].1.clone();
        segs.sort_by(|p, q| (p.a, p.b).partial_cmp(&(q.a, q.b)).unwrap());
        let s = |a, b| Seg { a, b };
        assert_eq!(
            segs,
            vec![
                s((2.5, 2.5), (2.5, 3.5)),
                s((2.5, 2.5), (4.5, 2.5)),
                s((2.5, 3.5), (4.5, 3.5)),
                s((4.5, 2.5), (4.5, 3.5)),
            ]
        );
    }

    #[test]
    fn light_edges_keep_inner_corners_closed() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        // An L of wall: (0..3, 0) and (0, 1..3). The inner corner at (1, 1) must stay sealed.
        for i in 0..3 {
            layer.set(TileCoord(i, 0), Some(WALL));
            layer.set(TileCoord(0, i), Some(WALL));
        }
        let segs: Vec<Seg> = light_edges(&map, ChunkCoord(-1, -1), ChunkCoord(1, 1)).into_iter().flat_map(|c| c.1).collect();
        let touches = |p: (f32, f32)| segs.iter().filter(|s| s.a == p || s.b == p).count();
        assert_eq!(touches((0.5, 0.5)), 2, "the inner outline turns at (0.5, 0.5)");
        assert!(segs.contains(&Seg { a: (0.5, 0.5), b: (2.5, 0.5) }));
        assert!(segs.contains(&Seg { a: (0.5, 0.5), b: (0.5, 2.5) }));
    }

    #[test]
    fn single_wall_cell_blocks_with_a_cross() {
        let mut map = Map::new(crate::map::test_terrains());
        map.layer_mut(1).unwrap().set(TileCoord(5, 5), Some(WALL));
        let mut segs: Vec<Seg> = light_edges(&map, ChunkCoord(0, 0), ChunkCoord(0, 0)).into_iter().flat_map(|c| c.1).collect();
        segs.sort_by(|p, q| (p.a, p.b).partial_cmp(&(q.a, q.b)).unwrap());
        assert_eq!(segs, vec![Seg { a: (5.0, 5.5), b: (6.0, 5.5) }, Seg { a: (5.5, 5.0), b: (5.5, 6.0) }]);
    }

    #[test]
    fn edge_walls_block_light_on_the_grid_line() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.wall_types = crate::map::test_wall_types();
        layer.set_wall(EdgeCoord::top(3, 3), Some(EdgeWall::new(0)));
        layer.set_wall(EdgeCoord::top(4, 3), Some(EdgeWall::new(1)));
        layer.set_wall(EdgeCoord::corner(8, 8), Some(EdgeWall::new(0)));
        let segs: Vec<Seg> = light_edges(&map, ChunkCoord(0, 0), ChunkCoord(0, 0)).into_iter().flat_map(|c| c.1).collect();
        assert_eq!(segs, vec![Seg { a: (3.0, 3.0), b: (5.0, 3.0) }], "singles block nothing");
    }

    #[test]
    fn hidden_layers_stop_movement_but_not_light() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.wall_types = crate::map::test_wall_types();
        layer.set(TileCoord(2, 3), Some(WALL));
        layer.set_wall(EdgeCoord::top(8, 8), Some(EdgeWall::new(0)));
        layer.visible = false;
        let (min, max) = (ChunkCoord(-1, -1), ChunkCoord(1, 1));
        assert!(light_edges(&map, min, max).is_empty());
        assert!(sun_shadows(&map, min, max).is_empty());
        let edges = blocking_edges(&map, min, max);
        assert_eq!(edges.len(), 5);
        assert!(edges.iter().all(|e| e.blocks_move && !e.blocks_light));
    }

    #[test]
    fn edge_walls_block() {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.wall_types = crate::map::test_wall_types();
        let w = |ty| Some(EdgeWall::new(ty));
        // An L of two wall types, plus a single corner piece that blocks nothing.
        layer.set_wall(EdgeCoord::top(40, 3), w(0));
        layer.set_wall(EdgeCoord::top(41, 3), w(1));
        layer.set_wall(EdgeCoord::left(40, 3), w(0));
        layer.set_wall(EdgeCoord::left(40, 4), w(1));
        layer.set_wall(EdgeCoord::corner(45, 5), w(0));
        let mut edges = blocking_edges(&map, ChunkCoord(0, 0), ChunkCoord(5, 5));
        edges.sort_by_key(|e| (e.a, e.b));
        let e = |a, b| Edge { a, b, blocks_light: true, blocks_move: true };
        assert_eq!(edges, vec![e((40, 3), (40, 5)), e((40, 3), (42, 3))], "runs merge across wall types");
    }

    /// One wall on the top edge of (3, 3) with an opening of type `ty`.
    fn with_opening(ty: u16, hinge_end: bool, outward: bool, open: u8) -> Map {
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.wall_types = crate::map::test_wall_types();
        layer.opening_types = crate::map::test_opening_types();
        layer.set_wall(EdgeCoord::top(3, 3), Some(EdgeWall { ty: 0, opening: Some(Opening { ty, hinge_end, outward, open }) }));
        map
    }

    fn light_of(map: &Map) -> Vec<Seg> {
        light_edges(map, ChunkCoord(0, 0), ChunkCoord(0, 0)).into_iter().flat_map(|c| c.1).collect()
    }

    #[test]
    fn shut_doors_and_windows_block_what_they_should() {
        let c = ChunkCoord(0, 0);
        // (light, move) along the edge
        for (ty, open, expect) in [(0, 0, Some((true, true))), (0, 90, None), (1, 0, Some((false, true))), (4, 0, Some((false, true))), (3, 15, None)] {
            let edges = blocking_edges(&with_opening(ty, false, false, open), c, c);
            assert_eq!(edges.first().map(|e| (e.blocks_light, e.blocks_move)), expect, "type {ty} open {open}");
        }
        assert_eq!(light_of(&with_opening(0, false, false, 0)), vec![Seg { a: (3.0, 3.0), b: (4.0, 3.0) }], "a shut door is a wall");
        for (ty, open, why) in [(1, 0, "a window lets light through its whole tile"), (4, 90, "a glass leaf casts nothing"), (3, 90, "a sliding door is gone into the wall")] {
            assert_eq!(light_of(&with_opening(ty, false, false, open)), vec![], "{why}");
        }
        assert!(sun_shadows(&with_opening(1, false, false, 0), c, c).iter().all(|s| s.1.segs.is_empty()));
    }

    #[test]
    fn open_leaves_block_light_where_they_stand() {
        let near = |p: (f32, f32), q: (f32, f32)| (p.0 - q.0).abs() < 1e-4 && (p.1 - q.1).abs() < 1e-4;
        let leaf = |hinge_end, outward| light_of(&with_opening(0, hinge_end, outward, 90))[0];
        for (hinge_end, outward, a, b) in [
            (false, false, (3.0, 3.0), (3.0, 4.0)),
            (false, true, (3.0, 3.0), (3.0, 2.0)),
            (true, false, (4.0, 3.0), (4.0, 4.0)),
        ] {
            let s = leaf(hinge_end, outward);
            assert!(near(s.a, a) && near(s.b, b), "{s:?}");
        }
        assert_eq!(light_of(&with_opening(2, false, false, 90)).len(), 2, "two leaves");
        let half = light_of(&with_opening(3, true, false, 45))[0];
        assert!(near(half.a, (3.5, 3.0)) && near(half.b, (4.0, 3.0)), "{half:?}");
    }

    #[test]
    fn sun_shadows_use_the_full_outline_and_cells() {
        let mut map = Map::new(crate::map::test_terrains());
        map.layer_mut(1).unwrap().set(TileCoord(2, 3), Some(WALL));
        let all = ChunkCoord(-10, -10);
        let s = sun_shadows(&map, all, ChunkCoord(10, 10));
        assert_eq!(s.len(), 1);
        let s = &s[0].1;
        assert_eq!(s.solid, vec![(3, 2, 3)]);
        assert_eq!(s.segs.len(), 4);
        assert!(s.segs.contains(&Seg { a: (2.0, 3.0), b: (3.0, 3.0) }));
    }
}
