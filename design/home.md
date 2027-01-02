# Home

The first screen: every map in the maps folder as a masonry gallery (Pinterest style) on the right, and a menu on the left. Clicking a map opens the editor; the editor's Home button comes back. A second gallery holds the [sessions](session.md).

## Maps folder

Every map lives in one folder the user picks the first time the app opens.

```
<maps folder>/
  Old Crypt/
    map.ron
    thumb.png      # gallery picture, written on save
    handouts/      # audio and images of its points of interest, prepare.md
  Harbor Town/
    ...
  sessions/        # one folder per session, session.md
  skills.json      # perícias shared by all maps, prepare.md
```

| Decision | Why |
|---|---|
| First launch shows a welcome screen whose only action is Choose folder | Maps are the user's files; they should know where they live (backups, cloud sync). |
| The path is saved in `<app config dir>/settings.json` by Rust | Rust owns disk and settings; the play server will need the same path later. |
| Home has a Change folder button; maps are not moved, the gallery just reads the new folder | Moving files behind the user's back is risky; they can move them in Explorer. |
| A map's folder is named after the map when it is created, and renamed when the map is renamed (`_2` suffix on a clash) | Folders stay recognisable in Explorer. |
| Save writes to the map's own folder: no folder dialog. Open button removed | Every map already has a home; Home replaces Open. |

## Gallery

```
Maps                  | [ crypt ] [ harbor        ]
Sessions              | [ tall  ] [ cave ] [ town ]
+ New map             | [       ]
Maps folder  [Change] |
```

| Decision | Why |
|---|---|
| Thumbnail = the whole painted map (bounds of all chunks and objects) rendered unlit, longest side 800 px | Shows the full map, and its true shape gives the cards their varied heights for free. Unlit so night maps still read. |
| Rendered by the editor's Pixi view when the map is saved (on the board, the last one taken: [board.md](board.md)), stored as `thumb.png` | The renderer is already there; listing stays a cheap file read. |
| Card aspect ratio = the thumbnail's, clamped to 1:2 … 2:1 (extra cropped) | Keeps a long corridor map from becoming one huge or one tiny card. |
| Card width follows map size (Mateus): a grid of ~160 px columns; a card spans 1, 2 or 3 of them when the map's longest painted side is ≤ 32, ≤ 80 or more tiles. Empty maps span 1 | Big maps read as big at a glance. Spans on a fine grid keep the masonry packed. |
| Masonry by JS: each card goes where its columns sit highest (leftmost on ties) | Keeps newest maps at the top-left reading order; CSS `columns` can't do spans. |
| `list_maps` parses each map for its painted size | Simple; revisit with a small header file if many big maps make Home slow. |
| Sorted by last saved, newest first | The map you worked on last is the one you open next. |
| Card: just the picture, name on its top edge over a dark fade (Mateus); "saved 2 days ago" over the picture on hover (Mateus); a ⋯ menu has Rename and Delete (Delete asks first, moves the folder to the OS trash) | The few things you do to a map without opening it. |
| An empty map (no thumbnail yet) shows a plain card with the name | New maps still look intentional. |

## Menu

Left side, 260 px, fixed (Mateus moved it from the right): Maps and Sessions switch the gallery; under them New map, or New session (name typed in place, Enter creates); and at the bottom the maps folder path with Change folder.

| Decision | Why |
|---|---|
| A menu, not cards or a header, holds app-level actions | Room for session hosting and more later without crowding the gallery. |
| A session's card is three columns wide and shows its first three maps side by side; how many it has and the last save show on hover | Told apart from a map at a glance. |
| New map lives only in the menu (no New map card) | One place for it. |

## Leaving the editor

| Decision | Why |
|---|---|
| Home saves the map, then shows the gallery | No dirty tracking yet; saving on leave can't lose work. |
| New map: asks for a name, creates the folder, saves, opens the editor | Every map has a folder from the start, so Save never needs a dialog. |

```mermaid
flowchart TD
  Start[App starts] --> Has{maps folder set?}
  Has -- no --> Welcome[Welcome: Choose folder] --> Save[(settings.json)] --> Home
  Has -- yes --> Home[Home: list_maps]
  Home -- click card --> Load[load_map] --> Editor
  Home -- New map --> New[new_map name] --> Editor
  Editor -- Save --> Write[save map.ron + thumb.png]
  Editor -- Home --> Write --> Home
```

## Rust commands

| Command | Does |
|---|---|
| `maps_dir() -> Option<Path>` / `set_maps_dir(path)` | Read / write settings.json |
| `list_maps() -> Vec<MapEntry { dir, name, saved, thumb: Option<(w, h)>, size: Option<(w, h)> }>` | One entry per subfolder with a `map.ron`; name and painted size (tiles) from the map, thumb size from the PNG header |
| `new_map(name) -> dir` | Fresh map in a new folder, saved |
| `save_map() -> dir` | Saves to the open map's folder (renaming it if the name changed) |
| `save_thumbnail(raw png)` / `read_thumbnail(dir)` | Raw bytes, no JSON; an empty body removes the picture (empty map) |
| `rename_map(dir, name)`, `delete_map(dir)` | Gallery menu actions; only map folders directly inside the maps folder, or in a session, are accepted |

Code: `src-tauri/src/maps.rs`, `src/home/` (Root picks the screen, Welcome, Home, Gallery), `MapView.thumbnail()`.
