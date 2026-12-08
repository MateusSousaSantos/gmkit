//! Blocking edges from wall terrains and edge walls. See design/walls.md.

use crate::map::{CHUNK_SIZE, ChunkCoord, EdgeCoord, Map, TileCoord};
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

/// (blocks_light, blocks_move) for a cell: blocking on any layer counts.
fn blocking(map: &Map, pos: TileCoord) -> (bool, bool) {
    map.layers.iter().fold((false, false), |(light, mv), layer| {
        match layer.get(pos).and_then(|id| layer.terrain(id)) {
            Some(t) => (light || t.blocks_light, mv || t.blocks_move),
            None => (light, mv),
        }
    })
}

/// (blocks_light, blocks_move) from edge walls on that edge: any layer counts.
fn wall_blocking(map: &Map, edge: EdgeCoord) -> (bool, bool) {
    let wall = map.layers.iter().any(|l| l.wall(edge).is_some());
    (wall, wall)
}

/// Edges owned by chunks in `min..=max`, merged into straight runs.
/// Each cell owns its left and top edge, so every edge belongs to exactly one chunk.
pub fn blocking_edges(map: &Map, min: ChunkCoord, max: ChunkCoord) -> Vec<Edge> {
    // A chunk can own edges only if it has edge walls, or it or the chunk left of or above it has cells.
    let chunks: BTreeSet<(i32, i32)> = map
        .layers
        .iter()
        .flat_map(|l| {
            let walls = l.walls.keys().map(|c| (c.0, c.1));
            l.tiles.keys().flat_map(|c| [(c.0, c.1), (c.0 + 1, c.1), (c.0, c.1 + 1)]).chain(walls)
        })
        .filter(|&(x, y)| x >= min.0 && x <= max.0 && y >= min.1 && y <= max.1)
        .collect();
    let mut edges = Vec::new();
    for (cx, cy) in chunks {
        chunk_edges(map, cx * CHUNK_SIZE, cy * CHUNK_SIZE, &mut edges);
    }
    edges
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
    fn edge_walls_block() {
        use crate::map::EdgeWall;
        let mut map = Map::new(crate::map::test_terrains());
        let layer = map.layer_mut(1).unwrap();
        layer.wall_types = crate::map::test_wall_types();
        let w = |ty| Some(EdgeWall { ty });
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
}
