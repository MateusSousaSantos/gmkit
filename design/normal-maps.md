# Normal maps

Built 2026-12-16. Props can carry a normal map so lights shade them by direction: the side of a barrel facing a torch is brighter, the far side darker. Ground, walls and props without a map stay flat and look exactly as today.

## Art

A prop's normal map is a PNG in a `normals/` folder beside its image, named with `_n` added: `props/barrel.png` + `props/normals/barrel_n.png`, `props/Edo Bed - Blue.png` + `props/normals/Edo Bed - Blue_n.png`. Same size as the image; RGB = normal with green pointing up the image (x right, y up, z toward the camera), the usual tangent-space format that Laigter and SpriteIlluminator export. The normal shader flips y to match the map's y-down axis.

| Decision | Why |
|---|---|
| Found by file name in `normals/`, no manifest field | Keeps the props folder readable (Mateus 2026-12-16); like terrain `_variants` sheets ([tile-variety.md](tile-variety.md)), adding one is dropping in a file. |
| Each variant has its own `_n.png`; a missing one means flat | Looks can differ in shape (a bed with a pillow vs without). |
| Library entry gets `normal: Option<LibraryId>` (`<prop id>_n`), set by Rust at startup | TS loads it like any library image; placed objects don't change. |
| Built-in props only at first; Import picks up a matching `normals/` file later | Keeps the first step small. |
| Wrong size = warning and flat, not a startup error | A bad normal map is cosmetic; the prop still works. |

## Pipeline

```mermaid
flowchart LR
  P[Props on visible layers, in draw order] --> N[Normal buffer: screen-sized, cleared to flat]
  N --> M[Each light mesh samples it at its pixel]
  M --> T[Light texture] --> X[Multiply over map layers]
```

| Decision | Why |
|---|---|
| Normal buffer drawn each frame from the same props, same transforms, in layer and object order | One extra draw of the props; the light meshes read it with one texture sample per pixel. |
| A prop without a map draws its silhouette as flat | A plain crate on top of a rug with a normal map hides the rug's normals, like it hides its colors. |
| The normal's x/y are turned by the object's rotation | A turned barrel stays lit on the side facing the light. |
| Only built while lighting preview is on, and only when some visible prop has a map or blocks light | Costs nothing otherwise. |
| Blue marks the pixels of blocking props and what stands on them; z is worked out from x and y | They read their own shadow channel, the floor beside them the floor's ([hierarchy.md](hierarchy.md#prop-shadows)). |
| The silhouette is the prop image's alpha, on whole screen pixels like the sprite | The marked pixels are exactly the drawn ones, whatever the normal map's alpha holds. |
| Higher layers' tiles don't cover lower props in the buffer | Props sit on top of their layer and rarely under another layer's tiles; covering them needs the tiles drawn twice. |

## Shading

Per light and pixel: `k = dot(n, L) / dot(flat, L)`, clamped to `0 … 1.5`, where `L` points from the pixel to the light raised `LIGHT_HEIGHT` above the ground and `flat` = straight up. The light's banded level is multiplied by `k` and cut back into 10 % steps with the same Bayer dither ([lighting.md](lighting.md#look)). Pixels whose normal is flat skip this, so they keep today's exact level.

| Decision | Why |
|---|---|
| Divide by the flat value | A flat pixel gets `k = 1` exactly, so maps without normals look the same as today. |
| Re-cut into 10 % steps | Shading follows the same steps and dither as the falloff; no smooth gradients on pixel art. |
| Faces toward the light up to 1.5×, capped at full light | Gives relief without blowing out; one constant to tune. |
| One fixed `LIGHT_HEIGHT` (1 tile) for every light, in the shader | Torches and braziers sit around that height. A per-light height later is one field on `ObjLight` and one uniform. |
| The sun is shaded by its direction and elevation; the sky light is not ([lighting.md](lighting.md#sun)) | The sky has no direction; the sun gives props relief that moves with the time of day. |

## Later

Normal maps on terrain tiles (one `_n` atlas per terrain, through the dual grid) and wall atlases; per-light height; specular highlights.
