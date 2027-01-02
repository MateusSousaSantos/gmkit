# GM Kit — Design Overview

Desktop virtual tabletop: build maps, then run them for players on a second screen or over the network.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Shell | Tauri | Small native app; Rust backend; can open multiple windows. |
| UI | React | Panels, menus, inspectors. Reuses the existing prototype. |
| Map canvas | PixiJS (WebGL2) | Fast 2D batching plus custom shaders for lighting. |
| Core | Rust | Single source of truth for state, undo, save/load, server. |

React and Pixi never own map state. They hold a mirror that Rust updates through events.

```mermaid
flowchart LR
  subgraph Tauri app
    UI[React UI] -- invoke --> Core[Rust core]
    Canvas[Pixi canvas] -- invoke --> Core
    Core -- events --> UI
    Core -- events --> Canvas
    Core <--> Disk[(Map files)]
    Core --> Server[axum + WebSocket]
  end
  Server <--> Browser[Player browser<br/>React + Pixi player view]
  Core -- events --> Second[Second window<br/>player view]
```

## Product flow

```mermaid
flowchart LR
  Home[Homepage: list / create maps] --> Editor[Map editor: tiles, props, lighting]
  Editor <--> Prepare[Prepare: points of interest]
  Home <--> Session[Session: a game's maps, players, board]
  Session <--> Editor
  Session --> Play{Play mode}
  Play --> Screen[Second screen]
  Play --> Host[Host server]
```

## Docs

| Doc | Covers |
|---|---|
| [home.md](home.md) | Home gallery, maps folder, first launch |
| [map-data.md](map-data.md) | Data model, infinite chunks, save format |
| [map-settings.md](map-settings.md) | Map-wide settings (name, seed, noise strength, time of day, ambient light) and their panel |
| [dual-grid.md](dual-grid.md) | Terrain tiles: data grid vs display grid, 16-tile atlases |
| [library.md](library.md) | Shared tile/image library: built-in and imported art, ids, loading |
| [modes.md](modes.md) | Map modes (Edit, Prepare, more later): the shared shell and how to add one |
| [editor-tools.md](editor-tools.md) | Top bar, toolbar tools, no-tool state, sidebar layout |
| [editor-state.md](editor-state.md) | Editor state machine: tool, draw target, tab, selections, shortcuts |
| [walls.md](walls.md) | Thick wall terrains, edge walls and singles, blocking edges |
| [openings.md](openings.md) | Doors and windows in edge walls: types, sheets, opening and turning them |
| [commands.md](commands.md) | Edit pipeline, undo/redo, sync messages |
| [layers.md](layers.md) | Layer order, visibility, GM-only layers |
| [layers-ui.md](layers-ui.md) | Layers panel: cards, drag reorder, opacity, lock, rename |
| [hierarchy.md](hierarchy.md) | Map objects (props, lights, props with lights) and the layer tree, prop shadows |
| [rendering.md](rendering.md) | Pixi scene graph, chunk culling, camera |
| [lighting.md](lighting.md) | Sun and sky, lights, banded light pass, shadows, light editing; play mode TBD |
| [normal-maps.md](normal-maps.md) | Prop normal maps: art convention, normal buffer, shading |
| [particles.md](particles.md) | Placed particle effects (embers, smoke, fireflies…): presets, emitter part, rendering |
| [weather.md](weather.md) | Map-wide rain, snow, fog and wind |
| [fog-barrier.md](fog-barrier.md) | Optional playable area with fog outside it |
| [plants.md](plants.md) | Plant brush: grass and trees painted with one mix, size and density |
| [grass.md](grass.md) | Grass: slots, wind, rendering |
| [trees.md](trees.md) | Trees: spacing, crowns and trunks, shadows |
| [areas.md](areas.md) | Areas: indoor ambient, roofs, room detection |
| [tile-variety.md](tile-variety.md) | Breaking up repeated tiles: noise tint, tile variants |
| [prepare.md](prepare.md) | Prepare mode: points of interest, skills, handout files |
| [board.md](board.md) | Prepare's second canvas: cards for areas, points, clues, characters and handouts, joined by lines |
| [tokens.md](tokens.md) | PCs and NPCs prepared on a map: picture, light, effect, description, placing |
| [session.md](session.md) | Sessions: a game's own maps, players, handouts and board |
| [sheets.md](sheets.md) | Players' character sheets (fichas) |
| [play-mode.md](play-mode.md) | Tokens, GM vs player view, movement |
| [networking.md](networking.md) | Second screen window, local server, join flow |
