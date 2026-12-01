# Lighting & Fog

```rust
struct Light { id, pos: Vec2, radius, color, intensity, flicker: Option<Flicker>, casts_shadows: bool }
```

## Pipeline (per frame)

```mermaid
flowchart LR
  Scene[Map layers + tokens] --> RT1[Scene texture]
  Occ[Occluder polygons] --> Vis[Visibility polygon per light]
  Vis --> LT[Light texture: additive radial falloff, masked by visibility]
  Amb[Ambient color] --> LT
  RT1 --> Mul[Multiply scene × light]
  LT --> Mul
  Mul --> Fog[Apply fog mask] --> Out[Screen]
```

| Decision | Why |
|---|---|
| Lights drawn into an offscreen light texture, then multiplied | Cost scales with lights, not with tiles. Ambient sets base darkness. |
| Radial falloff and flicker in a fragment shader | Cheap, tunable per light; flicker is a time uniform, no CPU work. |
| Shadows from 2D visibility polygons (ray casting against occluder edges) | Crisp, grid-free shadows; standard VTT approach; runs on CPU, drawn as a mask. |
| Occluders = wall tiles (tile flag) + props with `blocks_light` shape | Walls come for free from painting; props opt in. |
| Occluder edges merged per chunk and cached | Recompute only when a chunk or blocking prop changes. |
| Normal maps optional, off by default | Nice depth, but needs per-asset normal textures; not prototype-critical. |

## Fog of war

The same visibility math drives what players see.

```mermaid
flowchart TD
  PC[Player tokens] --> Vis[Visibility polygon from each token]
  Vis --> Now[Currently visible]
  Now --> Seen[Union into explored mask]
  Now --> Render
  Seen --> Render[Player view: visible = lit, explored = dimmed, else black]
```

| Decision | Why |
|---|---|
| Visibility computed in Rust for fog, in JS for lights | Fog decides what players may *receive*; it must not be client-trusted. Lighting is cosmetic and local. |
| Explored mask stored per map, chunked like tiles | Persists between sessions; scales with infinite maps. |
| GM sees fog as a tint, not black | GM must see everything. |

## Open questions

- Is a token's sight limited by light (darkvision etc.) in the prototype, or only by walls?
- Do players receive map data outside their visibility, or is it stripped server-side? (Stripping = no cheating, but more work.)
