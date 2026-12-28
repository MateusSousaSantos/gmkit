// Painted trees (design/trees.md): trunks and crowns seen from above, one instanced mesh of each per
// layer over the visible chunks, sorted so that taller crowns cover lower ones. The light pass draws the
// same trees again for their sun shadows, and to keep the crowns above everyone's shadows.
import { Buffer, BufferUsage, Container, Geometry, Mesh, Rectangle, Shader, Texture } from "pixi.js";
import type { BLEND_MODES } from "pixi.js";
import { api, libraryImage } from "../map/api";
import type { LayerMirror, MapMirror } from "../map/mirror";
import { treeLook, treePhase, treeX, treeY } from "../map/trees";
import { CHUNK_SIZE, parseKey } from "../map/types";
import type { LayerId, LibraryId, PlantTypeId } from "../map/types";
import { TILE_SIZE } from "./dualgrid";
import { windGlsl } from "./wind";
import type { Wind } from "./wind";

const CHUNK_PX = TILE_SIZE * CHUNK_SIZE;
const TRUNK = 32;
/** Placeholder for a type without images: a disk in its color, in a drawing of this size. */
const BLANK = 64;
/** Room and height of a type whose library entry is missing. */
const FALLBACK = { space: 0.8, height: 1, cone: false };
/** Numbers per instance: trunk x, y, phase, height (px); crown sheet x, y, drawing size; trunk sheet x, y (-1 = none);
 * crown radius, 1 for a cone. */
const FIELDS = 11;
/** Px on each side of a crown's outline that the outline sheet covers. */
const OUTLINE_RANGE = 16;

const head = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
`;

const sway = /* glsl */ `
/** Whole-pixel shift of a crown: from above, a tree in the wind moves instead of bending. */
vec2 swayOf(vec4 tree, float gust) {
  float push = uWind * (0.6 + 3.4 * gust) + sin(uTime * (1.3 + uWind) + tree.z * 6.2832) * (0.35 + 0.9 * uWind);
  return floor(uDir * push * min(1.0, tree.w / 40.0) * (1.0 - uStill) + 0.5);
}
`;

const matrices = /* glsl */ `
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
vec4 toScreen(vec2 p) {
  return vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(p, 1.0)).xy, 0.0, 1.0);
}
`;

const crownVertex = /* glsl */ `${head}
in vec2 aPosition;           // quad corner, -1 to 1
in vec4 aTree;
in vec3 aCrown;
out vec2 vCell;
out vec2 vWorld;
flat out vec3 vCrown;
flat out vec4 vTree;
flat out float vGust;
${matrices}${windGlsl}${sway}
const float MARGIN = 10.0;   // past the drawing, so a moved crown isn't cut
void main(void) {
  vTree = aTree;
  vCrown = aCrown;
  vGust = gustAt(aTree.xy);
  vec2 d = aPosition * (aCrown.z * 0.5 + MARGIN);
  vWorld = aTree.xy + d;
  vCell = d + aCrown.z * 0.5 - swayOf(aTree, vGust);
  gl_Position = toScreen(vWorld);
}
`;

const crownFragment = /* glsl */ `${head}
in vec2 vCell;
in vec2 vWorld;
flat in vec3 vCrown;
flat in vec4 vTree;
flat in float vGust;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uColor;
uniform vec4 uSolid;         // when its alpha is 1: draw the silhouette in this color
${windGlsl}
void main(void) {
  vec2 q = floor(vCell);
  // Leaves rustle: soft patches slide by whole pixels, less on low plants.
  float amp = 1.3 * min(1.0, vTree.w / 40.0) * (0.7 + 1.5 * vGust) * smoothstep(0.0, 0.5, uWind + 0.12) * (1.0 - uStill);
  vec2 at = q / 7.0 + vTree.z * 90.0;
  vec2 k = vec2(noise(at + uTime * 1.3), noise(at + 40.0 - uTime * 1.1)) * 2.0 - 1.0;
  q -= floor(k * amp + 0.5);
  if (q != clamp(q, 0.0, vCrown.z - 1.0)) discard;
  vec4 c = texelFetch(uTexture, ivec2(vCrown.xy + q), 0);
  if (c.a < 0.5) discard;
  if (uSolid.a > 0.5) {
    finalColor = uSolid;
    return;
  }
  // Each tree in one of 4 shades; gusts lighten the crowns they cross in 2 steps.
  vec3 shade = mix(vec3(0.84, 0.91, 0.94), vec3(1.05, 1.01, 0.9), floor(vTree.z * 4.0) / 3.0);
  float lit = floor(gustAt(floor(vWorld)) * smoothstep(0.0, 0.35, uWind) * (1.0 - uStill) * 2.99);
  // uColor: the layer's opacity, premultiplied.
  finalColor = vec4(min(c.rgb * shade * (1.0 + 0.1 * lit), 1.0), 1.0) * uColor;
}
`;

const trunkVertex = /* glsl */ `${head}
in vec2 aPosition;
in vec4 aTree;
in vec2 aTrunk;
out vec2 vCell;
flat out vec2 vTrunk;
${matrices}
void main(void) {
  vTrunk = aTrunk;
  vCell = (aPosition + 1.0) * ${TRUNK / 2}.0;
  // No trunk: every corner in one place, so nothing is drawn.
  gl_Position = toScreen(aTree.xy + (aTrunk.x < 0.0 ? vec2(0.0) : aPosition * ${TRUNK / 2}.0));
}
`;

const trunkFragment = /* glsl */ `${head}
in vec2 vCell;
flat in vec2 vTrunk;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uColor;
void main(void) {
  vec4 c = texelFetch(uTexture, ivec2(vTrunk + clamp(floor(vCell), 0.0, ${TRUNK - 1}.0)), 0);
  if (c.a < 0.5) discard;
  finalColor = vec4(c.rgb, 1.0) * uColor;
}
`;

/** One shadow per tree: a thin trunk, and the crown's outline once, laid down along the shadow. */
const shadowVertex = /* glsl */ `${head}
in vec2 aPosition;
in vec4 aTree;
in vec3 aCrown;
in vec2 aTrunk;
in vec2 aShape;
out vec2 vAt;                // px from the trunk: along the shadow, across it
flat out vec3 vCrown;
flat out vec2 vShape;
flat out float vLen;
flat out float vTrunk;       // half-width of the trunk's shadow, 0 = none
flat out vec2 vSway;
uniform vec2 uAway;          // unit vector away from the sun
uniform float uStretch;      // shadow length per height
uniform float uLongest;      // px
uniform float uSpread;
${matrices}${windGlsl}${sway}
void main(void) {
  vCrown = aCrown;
  vShape = aShape;
  vLen = min(aTree.w * uStretch, uLongest);
  vTrunk = aTrunk.x < 0.0 ? 0.0 : max(1.5, aShape.x * 0.07);
  vSway = swayOf(aTree, gustAt(aTree.xy));
  float margin = 6.0 + vLen * uSpread;
  float r = aShape.x + margin;
  vAt = vec2(aPosition.x < 0.0 ? -r : vLen + r, aPosition.y * r);
  gl_Position = toScreen(aTree.xy + uAway * vAt.x + vec2(-uAway.y, uAway.x) * vAt.y);
}
`;

const shadowFragment = /* glsl */ `${head}
in vec2 vAt;
flat in vec3 vCrown;
flat in vec2 vShape;
flat in float vLen;
flat in float vTrunk;
flat in vec2 vSway;
out vec4 finalColor;
uniform sampler2D uOutlines;
uniform vec2 uAway;
uniform float uSpread;       // penumbra half-width per px behind the tree, as for walls
/** Px inside the crown's outline (negative = outside), from its center. */
float inside(vec2 q) {
  q += vCrown.z * 0.5;
  vec2 c = clamp(q, vec2(0.5), vec2(vCrown.z - 0.5));
  return (texture(uOutlines, (vCrown.xy + c) / vec2(textureSize(uOutlines, 0))).r * 2.0 - 1.0) * ${OUTLINE_RANGE}.0 - distance(q, c);
}
void main(void) {
  vec2 side = vec2(-uAway.y, uAway.x);
  float w = max(max(vAt.x, 0.0) * uSpread, 0.5);
  vec2 p = vAt - vec2(dot(vSway, uAway), dot(vSway, side));
  float r = vShape.x;
  float d;
  if (vShape.y > 0.5) {
    // A cone: its foot is the crown's outline, a little off the ground; from there it narrows to the tip
    // in tiers, like a fir from the side. Tiers melt together where the edge is soft.
    p.x -= vLen * 0.15;
    d = inside(uAway * p.x + side * p.y);
    float len = vLen * 0.85;
    if (p.x > 0.0 && len > r) {
      float x = min(p.x, len);
      float tier = fract(x / len * 5.0) * 0.4 * (1.0 - smoothstep(0.1, 0.4, w / r));
      d = max(d, r * 0.9 * (1.0 - x / len) * (1.0 - tier) - length(vec2(p.x - x, p.y)));
    }
  } else {
    // A ball: as wide as the crown, longer the lower the sun.
    p.x = (p.x - vLen * 0.65) * r / length(vec2(r, vLen * 0.35));
    d = inside(uAway * p.x + side * p.y);
  }
  float crown = smoothstep(-w, w, d);
  float trunk = 0.0;
  if (vTrunk > 0.0) trunk = smoothstep(-w, w, vTrunk - distance(vAt, vec2(clamp(vAt.x, 0.0, vLen * 0.65), 0.0)));
  float shade = max(crown, trunk);
  if (shade <= 0.0) discard;
  finalColor = vec4(shade);  // every channel: floor, walls and props (canvas/shadows.ts)
}
`;

interface TypeLook {
  y: number;
  size: number;
  drawings: number;
  /** Trunk's place in the sheet; [-1, -1] = none. */
  trunk: [number, number];
  height: number;
  cone: boolean;
  /** From the center to the outermost pixel, px. */
  radius: number;
}

/** Every type's crowns, a strip per row, then the trunks in one last row. */
interface Sheet {
  texture: Texture;
  /** Distance to the crowns' outlines, laid out like `texture`: soft shadow edges at any width. */
  outlines: Texture;
  looks: Map<LibraryId, TypeLook>;
  space: Map<LibraryId, number>;
}

async function loadSheet(): Promise<Sheet> {
  const library = await api.library();
  const image = (id?: LibraryId) => (id ? libraryImage(id).then(createImageBitmap).catch(() => null) : null);
  const types = await Promise.all(
    Object.entries(library)
      .filter(([, e]) => e.kind === "Tree")
      .map(async ([id, entry]) => ({ id, entry, crowns: await image(id), trunk: await image(entry.tree?.trunk) })),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(BLANK, types.length * TRUNK, ...types.map((t) => t.crowns?.width ?? 0));
  const trunks = types.reduce((h, t) => h + (t.crowns?.height ?? BLANK), 0);
  canvas.height = trunks + TRUNK;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const outlines = new ImageData(canvas.width, canvas.height);
  const looks: Sheet["looks"] = new Map();
  const space: Sheet["space"] = new Map();
  let y = 0;
  types.forEach(({ id, entry, crowns, trunk }, i) => {
    const size = crowns?.height ?? BLANK;
    if (crowns) ctx.drawImage(crowns, 0, y);
    else {
      ctx.fillStyle = `#${(entry.color ?? 0x808080).toString(16).padStart(6, "0")}`;
      ctx.arc(BLANK / 2, y + BLANK / 2, BLANK / 3, 0, 2 * Math.PI);
      ctx.fill();
      ctx.beginPath();
    }
    if (trunk) ctx.drawImage(trunk, i * TRUNK, trunks);
    const shape = entry.tree ?? FALLBACK;
    const drawings = crowns ? Math.floor(crowns.width / size) : 1;
    let radius = 1;
    for (let k = 0; k < drawings; k++) radius = Math.max(radius, traceOutline(ctx.getImageData(k * size, y, size, size), outlines, k * size, y));
    looks.set(id, { y, size, drawings, trunk: trunk ? [i * TRUNK, trunks] : [-1, -1], height: shape.height, cone: shape.cone, radius });
    space.set(id, shape.space);
    y += size;
  });
  const traced = document.createElement("canvas");
  [traced.width, traced.height] = [canvas.width, canvas.height];
  traced.getContext("2d")!.putImageData(outlines, 0, 0);
  const smooth = Texture.from(traced, true);
  smooth.source.scaleMode = "linear";
  return { texture: Texture.from(canvas, true), outlines: smooth, looks, space };
}

/**
 * Writes one drawing's distance to its outline into `out` at (ox, oy): gray, 0.5 on the outline, brighter
 * inside, ±OUTLINE_RANGE px. Returns the distance from its center to the outermost pixel.
 */
function traceOutline({ data, width: n }: ImageData, out: ImageData, ox: number, oy: number) {
  const R = OUTLINE_RANGE;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && data[(y * n + x) * 4 + 3] >= 128;
  // Per row, px to the nearest pixel of each kind; then the best row within reach.
  const [toSolid, toEmpty] = [new Float32Array(n * n), new Float32Array(n * n)];
  let radius = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const here = solid(x, y);
      if (here) radius = Math.max(radius, Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2));
      let d = 1;
      while (d <= R && solid(x - d, y) === here && solid(x + d, y) === here) d++;
      toSolid[y * n + x] = here ? 0 : d;
      toEmpty[y * n + x] = here ? d : 0;
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const inside = solid(x, y);
      const to = inside ? toEmpty : toSolid;
      let best = R + 1;
      for (let d = 0; d < best; d++)
        for (const j of [y - d, y + d]) {
          // Past the drawing everything is empty.
          const across = j >= 0 && j < n ? to[j * n + x] : inside ? 0 : R + 1;
          best = Math.min(best, Math.hypot(across, d));
        }
      const signed = (inside ? best - 0.5 : 0.5 - best) / R;
      const v = Math.round(Math.min(1, Math.max(0, signed * 0.5 + 0.5)) * 255);
      out.data.set([v, v, v, 255], ((oy + y) * out.width + ox + x) * 4);
    }
  return radius;
}

/** The layer's trees in range, back to front: one geometry read by all its meshes. */
interface LayerView {
  trunks: Container;
  crowns: Container;
  /** This layer's mesh in every pass: trunks, crowns, and one per `copies`. */
  meshes: Mesh<Geometry, Shader>[];
  geometry: Geometry | null;
  buffer: Buffer | null;
  dirty: boolean;
  visible: boolean;
}

/** Trees drawn again outside the layers: their shadows, or crown silhouettes in one color. */
interface Copy {
  container: Container;
  kind: "shadow" | "crown";
  shader: Shader | null;
  blend: BLEND_MODES;
  solid: Float32Array;
}

export class TreePass {
  /** Sun shadows, for the sun's mask: every channel, "max" like the rest. */
  readonly shadows: Container;
  /** Crowns cut out of the sun's mask: they stand above every shadow. */
  readonly sunTops: Container;
  /** Crowns cut out of the wall pixels: a crown over a wall is lit as a crown. */
  readonly wallTops: Container;
  /** Crowns flattening the normals of the props under them. */
  readonly flat: Container;
  private copies: Copy[] = [];
  private layers = new Map<LayerId, LayerView>();
  private sheet: Sheet | null = null;
  private trunkShader: Shader | null = null;
  private crownShader: Shader | null = null;
  private quad = new Buffer({ data: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
  private index = new Buffer({ data: new Uint16Array([0, 1, 2, 0, 2, 3]), usage: BufferUsage.INDEX | BufferUsage.COPY_DST });
  private crownsShown = true;
  private range = "";
  private destroyed = false;

  /** `onReady`: the drawings loaded, so trees can be built. `flat`: the color of a flat normal. */
  constructor(
    private mirror: MapMirror,
    private wind: Wind,
    flat: readonly number[],
    onReady: () => void,
  ) {
    this.shadows = this.copy("shadow", "max");
    this.sunTops = this.copy("crown", "erase");
    this.wallTops = this.copy("crown", "erase");
    this.flat = this.copy("crown", "normal", flat);
    void loadSheet().then((sheet) => {
      if (this.destroyed) return [sheet.texture, sheet.outlines].forEach((t) => t.destroy(true));
      this.sheet = sheet;
      this.trunkShader = Shader.from({ gl: { vertex: trunkVertex, fragment: trunkFragment, name: "tree-trunk" }, resources: { uTexture: sheet.texture.source } });
      this.crownShader = this.newCrownShader(new Float32Array(4));
      for (const c of this.copies) c.shader = c.kind === "crown" ? this.newCrownShader(c.solid) : this.newShadowShader();
      onReady();
    });
  }

  private copy(kind: Copy["kind"], blend: BLEND_MODES, solid: readonly number[] = [1, 1, 1, 1]) {
    const container = new Container();
    this.copies.push({ container, kind, shader: null, blend, solid: new Float32Array(solid) });
    return container;
  }

  private newCrownShader(solid: Float32Array) {
    return Shader.from({
      gl: { vertex: crownVertex, fragment: crownFragment, name: "tree-crown" },
      resources: { uTexture: this.sheet!.texture.source, wind: this.wind.group, crown: { uSolid: { value: solid, type: "vec4<f32>" } } },
    });
  }

  private newShadowShader() {
    return Shader.from({
      gl: { vertex: shadowVertex, fragment: shadowFragment, name: "tree-shadow" },
      resources: {
        uOutlines: this.sheet!.outlines.source,
        wind: this.wind.group,
        sun: {
          uAway: { value: new Float32Array([1, 0]), type: "vec2<f32>" },
          uStretch: { value: 1, type: "f32" },
          uLongest: { value: 1, type: "f32" },
          uSpread: { value: 0, type: "f32" },
        },
      },
    });
  }

  destroy() {
    this.destroyed = true;
    for (const id of [...this.layers.keys()]) this.removeLayer(id);
    this.trunkShader?.destroy();
    this.crownShader?.destroy();
    for (const c of this.copies) {
      c.shader?.destroy();
      c.container.destroy();
    }
    this.quad.destroy();
    this.index.destroy();
    this.sheet?.texture.destroy(true);
    this.sheet?.outlines.destroy(true);
  }

  /** A layer's trunks, to put below its walls, and crowns, above its props. */
  containers(id: LayerId): { trunks: Container; crowns: Container } {
    let view = this.layers.get(id);
    if (!view) this.layers.set(id, (view = { trunks: new Container(), crowns: new Container(), meshes: [], geometry: null, buffer: null, dirty: true, visible: true }));
    return view;
  }

  removeLayer(id: LayerId) {
    const view = this.layers.get(id);
    if (!view) return;
    this.clear(view);
    view.trunks.destroy();
    view.crowns.destroy();
    this.layers.delete(id);
  }

  /** A tree of the layer, or its types, may have changed. */
  touch(id: LayerId) {
    const view = this.layers.get(id);
    if (view) view.dirty = true;
  }

  /** The layer was shown or hidden: a hidden one casts no shadows. */
  setVisible(id: LayerId, on: boolean) {
    const view = this.layers.get(id);
    if (!view) return;
    view.visible = on;
    this.show(view);
  }

  /** Crowns toggle (Shift+T): off shows the ground and trunks under them; the shadows stay. */
  setCrowns(on: boolean) {
    this.crownsShown = on;
    this.layers.forEach((view) => this.show(view));
  }

  private show(view: LayerView) {
    view.crowns.visible = this.crownsShown;
    this.copies.forEach((c, i) => {
      const mesh = view.meshes[2 + i];
      if (mesh) mesh.visible = view.visible && (c.kind === "shadow" || this.crownsShown);
    });
  }

  /** Points the shadows: unit direction toward the sun, length per height, the longest, tiles, and
   * the penumbra's half-width per length. */
  setSun(dir: [number, number], stretch: number, longest: number, spread: number) {
    const u = this.copies[0].shader?.resources.sun.uniforms;
    if (!u) return;
    u.uAway[0] = -dir[0];
    u.uAway[1] = -dir[1];
    u.uStretch = stretch;
    u.uLongest = longest * TILE_SIZE;
    u.uSpread = spread;
  }

  /** Room each of the layer's types keeps, tiles (design/trees.md, Placement). */
  rooms(layer: LayerMirror): Map<PlantTypeId, number> {
    return new Map(layer.tree_types.map((t) => [t.id, (t.atlas && this.sheet?.space.get(t.atlas)) || FALLBACK.space]));
  }

  /** Rebuilds the layers whose trees changed, or all when the visible chunks did. */
  sync(range: { x0: number; y0: number; x1: number; y1: number }) {
    if (!this.sheet) return;
    const key = `${range.x0},${range.y0},${range.x1},${range.y1}`;
    const moved = key !== this.range;
    this.range = key;
    for (const layer of this.mirror.layers) {
      const view = this.layers.get(layer.id);
      if (!view || !(view.dirty || moved)) continue;
      view.dirty = false;
      this.build(layer, view, range);
    }
  }

  private clear(view: LayerView) {
    for (const m of view.meshes) m.destroy();
    view.meshes = [];
    view.geometry?.destroy();
    view.buffer?.destroy();
    view.geometry = view.buffer = null;
  }

  private build(layer: LayerMirror, view: LayerView, r: { x0: number; y0: number; x1: number; y1: number }) {
    this.clear(view);
    const data = this.instances(layer, r);
    if (!data.length) return;
    const buffer = (view.buffer = new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }));
    const field = (format: "float32x2" | "float32x3" | "float32x4", at: number) => ({ buffer, format, stride: FIELDS * 4, offset: at * 4, instance: true });
    const geometry = (view.geometry = new Geometry({
      attributes: {
        aPosition: { buffer: this.quad, format: "float32x2" },
        aTree: field("float32x4", 0),
        aCrown: field("float32x3", 4),
        aTrunk: field("float32x2", 7),
        aShape: field("float32x2", 9),
      },
      indexBuffer: this.index,
      instanceCount: data.length / FIELDS,
    }));
    // The geometry's own bounds are one quad.
    const area = new Rectangle(r.x0 * CHUNK_PX, r.y0 * CHUNK_PX, (r.x1 - r.x0 + 1) * CHUNK_PX, (r.y1 - r.y0 + 1) * CHUNK_PX);
    const add = (container: Container, shader: Shader, blend: BLEND_MODES) => {
      const mesh = new Mesh({ geometry, shader });
      mesh.boundsArea = area;
      mesh.blendMode = blend;
      view.meshes.push(container.addChild(mesh));
    };
    add(view.trunks, this.trunkShader!, "normal");
    add(view.crowns, this.crownShader!, "normal");
    for (const c of this.copies) add(c.container, c.shader!, c.blend);
    this.show(view);
  }

  /** Trees in the chunk range as instance data: low before tall, then by y, so nearer crowns are on top. */
  private instances(layer: LayerMirror, r: { x0: number; y0: number; x1: number; y1: number }) {
    const looks = new Map(layer.tree_types.map((t) => [t.id, t.atlas ? this.sheet!.looks.get(t.atlas) : undefined]));
    const found: { x: number; y: number; cell: [number, number]; look: TypeLook }[] = [];
    for (const [key, trees] of layer.treeChunks) {
      const [cx, cy] = parseKey(key);
      if (cx < r.x0 || cx > r.x1 || cy < r.y0 || cy > r.y1) continue;
      trees.forEach((id, i) => {
        const look = id ? looks.get(id) : undefined;
        if (!look) return;
        const cell: [number, number] = [cx * CHUNK_SIZE + (i % CHUNK_SIZE), cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE)];
        found.push({ x: treeX(...cell), y: treeY(...cell), cell, look });
      });
    }
    found.sort((a, b) => a.look.height - b.look.height || a.y - b.y || a.x - b.x);
    const data = new Float32Array(found.length * FIELDS);
    found.forEach(({ x, y, cell, look }, n) => {
      const drawing = Math.floor(treeLook(...cell) * look.drawings);
      data.set([x, y, treePhase(...cell), look.height * TILE_SIZE, drawing * look.size, look.y, look.size, ...look.trunk, look.radius, look.cone ? 1 : 0], n * FIELDS);
    });
    return data;
  }
}
