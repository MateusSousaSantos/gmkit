// Light pass: banded radial lights, shadowed by Rust's light edges, rendered into
// a screen-sized texture that multiplies over the map layers. See design/lighting.md.

import { Container, Geometry, Graphics, Mesh, RenderTexture, Shader, Sprite, UniformGroup } from "pixi.js";
import type { Application } from "pixi.js";
import { CHUNK_SIZE, chunkKey } from "../map/types";
import type { AreaId, Light, ObjectId, Seg } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { api } from "../map/api";
import { TILE_SIZE } from "./dualgrid";
import { NormalPass } from "./normals";
import { propOutline } from "./props";
import type { PropTextures } from "./props";
import { drawAreaAmbient, drawAreaMask, drawCellsMask, hasIndoorAmbient, openings, ownAmbient } from "./areas";
import type { Opening } from "./areas";

const vertex = /* glsl */ `
in vec2 aPosition;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

/** Points on a shadowed light's disc, each casting its own polygon (design/lighting.md, Shadows). */
const SAMPLES = 8;
/** Radius of that disc, tiles. */
const SOURCE_RADIUS = 0.35;
/** How far past an opening its light samples sit, tiles. */
const OPENING_INSET = 0.05;
/** Share of a light its shadow keeps inside the light's own area. */
const FILL = 0.3;

/**
 * Full light inside `uBright`, then 7 bands (70, 60 … 10 %) out to `uDim`, measured from the segment
 * uA–uB: a point for a light, the opening for daylight through it (design/areas.md). World px.
 * Band edges are Bayer-dithered (design/lighting.md "Look"). With `uSlots` > 0 the mesh is one of a
 * light's `uSlots` disc samples and adds 1/`uSlots` of the light; the samples average into soft edges.
 */
const fragment = /* glsl */ `
precision highp float;
out vec4 finalColor;

// World px = gl_FragCoord * xy + zw. Taken from the fragment, not interpolated per mesh, so every
// disc sample's mesh sees the exact same world pixel and picks the same sample.
uniform vec4 uFragToWorld;
uniform vec2 uScreen;
uniform float uShade;
// Props' normals, rgb = n * 0.5 + 0.5, x right, y down, z toward the camera (design/normal-maps.md).
uniform sampler2D uNormals;

uniform vec2 uA;
uniform vec2 uB;
uniform float uBright;
uniform float uDim;
uniform vec3 uLightColor;
uniform float uIntensity;
uniform float uSlot;
uniform float uSlots;
// 1: only the pixels of props (alpha set in the normal buffer); relights a prop over its own shadow.
uniform float uPropOnly;

// 8x8 Bayer threshold in [0, 1), anchored to world pixels so the pattern stays put on the map.
// Arithmetic, not a lookup table: the array constructor fails to compile under Pixi.
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer8(vec2 a) { return (bayer2(a * 0.25) * 0.25 + bayer2(a * 0.5)) * 0.25 + bayer2(a); }
// Width of the dithered fringe on each band edge, world (art) px.
const float DITHER_PX = 16.0;
// Bands between bright and dim; each is 10 % of the light.
const float STEPS = 7.0;
// Height of every light above the ground, world px (1 tile), and the most a face turned toward it gains.
const float LIGHT_HEIGHT = 32.0;
const float MAX_BOOST = 1.5;

void main(void) {
  vec2 vPos = gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw;
  float b = bayer8(vPos);
  if (uPropOnly > 0.5 && (uShade < 0.5 || texture(uNormals, gl_FragCoord.xy / uScreen).a < 0.5)) discard;
  // Measured from the art pixel's center so band edges follow the pixel grid.
  vec2 p = floor(vPos) + 0.5;
  vec2 ab = uB - uA;
  vec2 q = uA + ab * clamp(dot(p - uA, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
  float d = distance(p, q);
  // Band position: 0 at uDim, STEPS at uBright, above it inside.
  float bandPx = max(uDim - uBright, 0.001) / STEPS;
  float x = (uDim - d) / bandPx;
  // Shift each pixel by a Bayer threshold, at most half a band, so band edges dither.
  float t = b + 0.5 / 64.0 - 0.5;
  float band = clamp(ceil(x + clamp(t * DITHER_PX / bandPx, -0.5, 0.5)), 0.0, STEPS + 1.0);
  float level = band > STEPS ? 1.0 : 0.1 * band;
  if (uShade > 0.5) {
    vec3 n = texture(uNormals, gl_FragCoord.xy / uScreen).rgb * 2.0 - 1.0;
    // Flat pixels keep today's look exactly; the rest are shaded and cut back into 10 % steps.
    if (length(n.xy) > 0.02) {
      vec3 l = normalize(vec3(q - p, LIGHT_HEIGHT));
      float k = clamp(dot(normalize(n), l) / l.z, 0.0, MAX_BOOST);
      level = clamp(floor(level * k * 10.0 + 0.5 + t) * 0.1, 0.0, 1.0);
    }
  }
  // Alpha 0: additive blending leaves the target's alpha at 1.
  // A disc sample adds its share: the samples average into a smooth shadow edge. Picking one
  // sample per pixel by a dither pattern made stripes and moiré when zoomed out.
  float share = uSlots > 0.0 ? 1.0 / uSlots : 1.0;
  finalColor = vec4(uLightColor * level * uIntensity * share, 0.0);
}
`;

const EPS = 1e-4;

/**
 * Points (tile units, flat x,y pairs, sorted by angle) of the area lit from (cx, cy) within the
 * square of half-size `r`, given the segments that stop light. Rays go to every segment end.
 * `outer` has, per point, where its ray meets the square: the shadow lies between the two.
 */
export function visibility(cx: number, cy: number, r: number, segs: Seg[]): { points: number[]; outer: number[] } {
  const [x0, y0, x1, y1] = [cx - r, cy - r, cx + r, cy + r];
  const walls: number[][] = [
    [x0, y0, x1, y0],
    [x1, y0, x1, y1],
    [x1, y1, x0, y1],
    [x0, y1, x0, y0],
  ];
  for (const { a, b } of segs) {
    const clipped = clip(a[0], a[1], b[0], b[1], x0, y0, x1, y1);
    if (clipped) walls.push(clipped);
  }
  const angles: number[] = [];
  for (const [ax, ay, bx, by] of walls) {
    for (const [px, py] of [[ax, ay], [bx, by]]) {
      const t = Math.atan2(py - cy, px - cx);
      angles.push(t - EPS, t, t + EPS);
    }
  }
  angles.sort((p, q) => p - q);
  const out: number[] = [];
  const outer: number[] = [];
  for (const t of angles) {
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let best = Infinity;
    let edge = Infinity;
    for (const [i, [ax, ay, bx, by]] of walls.entries()) {
      const ex = bx - ax;
      const ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const qx = ax - cx;
      const qy = ay - cy;
      const d = (qx * ey - qy * ex) / den;
      const u = (qx * dy - qy * dx) / den;
      if (d < 0 || u < -1e-9 || u > 1 + 1e-9) continue;
      if (d < best) best = d;
      if (i < 4 && d < edge) edge = d;
    }
    if (best < Infinity && edge < Infinity) {
      out.push(cx + dx * best, cy + dy * best);
      outer.push(cx + dx * edge, cy + dy * edge);
    }
  }
  return { points: out, outer };
}

/** Distance from (cx, cy) along unit (dx, dy) to the nearest segment, or Infinity. */
function rayHit(cx: number, cy: number, dx: number, dy: number, segs: Seg[]) {
  let best = Infinity;
  for (const { a, b } of segs) {
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const qx = a[0] - cx;
    const qy = a[1] - cy;
    const d = (qx * ey - qy * ex) / den;
    const u = (qx * dy - qy * dx) / den;
    if (d >= 0 && u >= 0 && u <= 1 && d < best) best = d;
  }
  return best;
}

/** Points on a light's disc, pulled in where a wall is closer than the disc's edge. */
function discSamples(cx: number, cy: number, segs: Seg[]): [number, number][] {
  return Array.from({ length: SAMPLES }, (_, k) => {
    const t = ((k + 0.5) * 2 * Math.PI) / SAMPLES;
    const [dx, dy] = [Math.cos(t), Math.sin(t)];
    const r = Math.min(SOURCE_RADIUS, rayHit(cx, cy, dx, dy, segs) * 0.5);
    return [cx + dx * r, cy + dy * r];
  });
}

/** Liang–Barsky: the part of segment a→b inside the box, or null. */
function clip(ax: number, ay: number, bx: number, by: number, x0: number, y0: number, x1: number, y1: number) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, q] of [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dy, ay - y0],
    [dy, y1 - ay],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
}

/** A prop that blocks light (design/hierarchy.md, Prop shadows): its outline in tile units. */
interface Occluder {
  id: ObjectId;
  points: [number, number][];
  /** Bounding box x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Changes whenever the outline does; part of the cache key of polygons it shadows. */
  key: string;
}

/** Whether (x, y) is inside a convex outline. */
function inside(points: [number, number][], x: number, y: number) {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const c = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (c === 0) continue;
    if (sign !== 0 && c !== sign) return false;
    sign = c;
  }
  return true;
}

/** Every edge of each outline: the prop's whole footprint is in its shadow (design/hierarchy.md, Prop shadows). */
function outlineEdges(occluders: Occluder[]): Seg[] {
  return occluders.flatMap(({ points }) => points.map((a, i) => ({ a, b: points[(i + 1) % points.length] })));
}

/** The edges of each outline facing away from (x, y): daylight through openings stops on a prop's far side. */
function farEdges(occluders: Occluder[], x: number, y: number): Seg[] {
  const segs: Seg[] = [];
  for (const { points } of occluders) {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[(i + 1) % points.length];
      area += ax * by - bx * ay;
    }
    const s = Math.sign(area);
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      // Outward normal (s·ey, −s·ex); far side when the point is behind the edge's line.
      const [nx, ny] = [s * (b[1] - a[1]), -s * (b[0] - a[0])];
      if (nx * (a[0] - x) + ny * (a[1] - y) > 0) segs.push({ a, b });
    }
  }
  return segs;
}

/** Intensity multiplier for animated lights; `phase` keeps lights out of step. */
function intensity(l: Light, time: number) {
  const ph = (l.id * 2.39996) % (2 * Math.PI);
  switch (l.anim) {
    case "Flicker":
      return 0.88 + 0.06 * Math.sin(time * 7.3 + ph) + 0.04 * Math.sin(time * 13.7 + 2 * ph) + 0.02 * Math.sin(time * 23.1 + 3 * ph);
    case "Pulse":
      return 0.8 + 0.2 * Math.sin(time * 2 + ph);
    default:
      return 1;
  }
}

/** What casts a visibility polygon: a light, or the point behind an opening that daylight comes from. */
type Caster = Pick<Light, "pos" | "dim" | "shadows">;

interface LightMesh {
  mesh: Mesh<Geometry, Shader>;
  /** What the polygon was built from; rebuilt when it changes. */
  key: string;
}

/** A placed light: one lit mesh per disc sample, and their shadows' fill masked to the light's area. */
interface LightMeshes {
  lit: Mesh<Geometry, Shader>[];
  /** Holds `fills` under `fillMask`; hidden when the light has no fill. */
  fillGroup: Container;
  fillMask: Graphics;
  fills: Mesh<Geometry, Shader>[];
  /** Per light-blocking prop the light reaches: its outline, lit on the prop's own pixels only. */
  props: Mesh<Geometry, Shader>[];
  key: string;
  /** Area the fill mask was drawn for, with the areas version. */
  maskKey: string;
}

/** Chunk range (inclusive) a light can reach. */
function reach(l: Caster) {
  const c = (v: number) => Math.floor(v / CHUNK_SIZE);
  return { x0: c(l.pos[0] - l.dim), y0: c(l.pos[1] - l.dim), x1: c(l.pos[0] + l.dim), y1: c(l.pos[1] + l.dim) };
}

/**
 * Renders the lights into a texture shown over the map layers with multiply blending.
 * `sprite` goes into the world container; call `update` every frame.
 */
export class LightPass {
  readonly sprite = new Sprite();
  private root = new Container();
  /** Carries the camera transform; holds one mesh per light. */
  private inner = new Container();
  private texture = RenderTexture.create({ width: 1, height: 1 });
  private meshes = new Map<ObjectId, LightMeshes>();
  /** Shared by every light mesh's shader; set once per frame from the camera. */
  private view = new UniformGroup({
    uFragToWorld: { value: new Float32Array(4), type: "vec4<f32>" },
    /** Render target size in device px, to read the normal buffer at gl_FragCoord. */
    uScreen: { value: new Float32Array(2), type: "vec2<f32>" },
    /** 1 when the normal buffer was drawn this frame (design/normal-maps.md). */
    uShade: { value: 0, type: "f32" },
  });
  /** Props' normals, read by every light mesh. */
  private normals: NormalPass;
  /** Bumped when areas or their cells change; fill masks drawn for an older version are redrawn. */
  private areasVersion = 0;
  /** Areas with their own ambient, drawn over the cleared map ambient before lights add (design/areas.md). */
  private areaAmbient = new Graphics();
  private areasDirty = true;
  /** Light through openings: per building and direction, its cells as a mask over the openings' sample meshes. */
  private shafts: { group: Container; root: AreaId; inward: boolean; items: { opening: Opening; caster: Caster; slot: number; mesh: LightMesh }[] }[] = [];
  private shaftsDirty = true;
  /** Light edges per chunk key; a chunk without an entry has not been fetched. */
  private edges = new Map<string, Seg[]>();
  /** Bumped when tiles or walls change; polygons built from an older version are rebuilt. */
  private version = 0;
  private fetching = false;
  private enabled = false;
  /** Light-blocking props on visible layers, rebuilt each frame from the mirror. */
  private occluders: Occluder[] = [];
  private occluderCache = new Map<ObjectId, { sig: string; outline: [number, number][]; occluder: Occluder }>();
  private occluderSeq = 0;
  /** A light being dragged in from the panel, lit like a placed one. */
  ghost: Light | null = null;
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
    private props: PropTextures,
  ) {
    this.normals = new NormalPass(app, mirror, props);
    this.root.addChild(this.inner);
    this.inner.addChild(this.areaAmbient);
    this.sprite.texture = this.texture;
    this.sprite.blendMode = "multiply";
    this.sprite.visible = false;
    const stale = () => {
      this.edges.clear();
      this.version++;
      this.shaftsDirty = true;
    };
    // Rust's edges only change once a command lands there.
    const areas = () => {
      this.areasDirty = this.shaftsDirty = true;
      this.areasVersion++;
    };
    this.unsubscribe = mirror.subscribe({ applied: stale, structure: stale, area: areas, areaCell: areas });
  }

  destroy() {
    this.unsubscribe();
    for (const m of this.meshes.values()) this.destroyLight(m);
    for (const { group } of this.shafts) group.destroy({ children: true });
    this.areaAmbient.destroy();
    this.texture.destroy(true);
    this.normals.destroy();
  }

  get isEnabled() {
    return this.enabled;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.sprite.visible = false;
  }

  /** Re-renders the light texture for the current camera. */
  update(world: Container, time: number) {
    const { ambient, ambient_level } = this.mirror.settings;
    const daylight = ambient === 0xffffff && ambient_level >= 1 && !hasIndoorAmbient(this.mirror);
    this.sprite.visible = this.enabled && !daylight;
    if (!this.sprite.visible) return;

    const { width, height } = this.app.screen;
    const resolution = this.app.renderer.resolution;
    if (this.texture.width !== width || this.texture.height !== height || this.texture.source.resolution !== resolution) {
      this.texture.resize(width, height, resolution);
    }
    // The sprite sits in the world container, so undo the camera to cover the screen.
    const s = world.scale.x;
    this.sprite.position.set(-world.x / s, -world.y / s);
    this.sprite.scale.set(1 / s);
    this.inner.position.copyFrom(world.position);
    this.inner.scale.copyFrom(world.scale);
    // Render textures aren't flipped: gl_FragCoord's origin is the screen's top left.
    const f = this.view.uniforms.uFragToWorld;
    f[0] = f[1] = 1 / (resolution * s);
    f[2] = -world.x / s;
    f[3] = -world.y / s;
    this.view.uniforms.uScreen[0] = width * resolution;
    this.view.uniforms.uScreen[1] = height * resolution;
    this.view.uniforms.uShade = this.normals.update(world, width, height, resolution) ? 1 : 0;

    if (this.areasDirty) {
      this.areasDirty = false;
      drawAreaAmbient(this.areaAmbient, this.mirror);
    }
    const a = ambient_level;
    const rgb = [(ambient >> 16) & 255, (ambient >> 8) & 255, ambient & 255].map((c) => (c / 255) * a);
    this.syncOccluders();
    this.syncMeshes(time);
    this.syncShafts(rgb);
    this.app.renderer.render({ container: this.root, target: this.texture, clear: true, clearColor: [...rgb, 1] });
  }

  private syncOccluders() {
    const seen = new Set<ObjectId>();
    this.occluders = [];
    for (const layer of this.mirror.layers) {
      if (!layer.visible) continue;
      for (const o of layer.objects) {
        if (!o.blocks_light || !o.sprite) continue;
        seen.add(o.id);
        const local = this.props.outline(o.sprite!);
        const sig = `${o.pos},${o.rotation},${o.scale},${o.sprite}`;
        let c = this.occluderCache.get(o.id);
        if (!c || c.sig !== sig || c.outline !== local) {
          const points = propOutline(o, this.props);
          const xs = points.map((p) => p[0]);
          const ys = points.map((p) => p[1]);
          const box: Occluder["box"] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
          c = { sig, outline: local, occluder: { id: o.id, points, box, key: `${o.id}:${++this.occluderSeq}` } };
          this.occluderCache.set(o.id, c);
        }
        this.occluders.push(c.occluder);
      }
    }
    for (const id of this.occluderCache.keys()) if (!seen.has(id)) this.occluderCache.delete(id);
  }

  /** Light-blocking props a caster reaches, minus its own and any it stands inside. */
  private occludersFor(l: Caster, own: ObjectId | null): Occluder[] {
    const [cx, cy] = l.pos;
    const r = l.dim + 0.5 + SOURCE_RADIUS;
    return this.occluders.filter(
      (o) => o.id !== own && o.box[0] < cx + r && o.box[2] > cx - r && o.box[1] < cy + r && o.box[3] > cy - r && !inside(o.points, cx, cy),
    );
  }

  private syncMeshes(time: number) {
    const placed = this.mirror.allLights().filter(({ layer }) => layer.visible).map(({ light }) => light);
    const lit = [...placed, ...(this.ghost ? [this.ghost] : [])].filter((l) => l.on && l.dim > 0);
    const ids = new Set(lit.map((l) => l.id));
    for (const [id, m] of this.meshes) {
      if (ids.has(id)) continue;
      this.destroyLight(m);
      this.meshes.delete(id);
    }
    const missing = this.missingChunks(lit);
    if (missing) void this.fetch(missing);
    for (const l of lit) {
      let m = this.meshes.get(l.id);
      if (!m) {
        const fillGroup = new Container();
        const fillMask = new Graphics();
        fillGroup.addChild(fillMask);
        fillGroup.setMask({ mask: fillMask });
        m = { lit: [], fillGroup, fillMask, fills: [], props: [], key: "", maskKey: "" };
        for (let k = 0; k < SAMPLES; k++) {
          m.lit.push(this.newMesh());
          m.fills.push(this.newMesh());
        }
        fillGroup.addChild(...m.fills);
        this.inner.addChild(...m.lit, fillGroup);
        this.meshes.set(l.id, m);
      }
      const area = l.shadows ? this.fillArea(l) : null;
      const ready = !l.shadows || !missing || !this.overlaps(l, missing);
      const occluders = l.shadows ? this.occludersFor(l, l.id) : [];
      const key = `${l.pos},${l.dim},${l.shadows},${this.version},${occluders.map((o) => o.key)}`;
      if (ready && m.key !== key) {
        m.key = key;
        this.setLightPolygons(m, l, occluders);
      }
      const maskKey = `${area},${this.areasVersion}`;
      if (area !== null && m.maskKey !== maskKey) {
        m.maskKey = maskKey;
        drawCellsMask(m.fillMask, this.mirror, area);
      }
      m.fillGroup.visible = area !== null;
      const slots = l.shadows ? SAMPLES : 0;
      const f = intensity(l, time);
      m.lit.forEach((mesh, k) => this.setLightUniforms(mesh, l, k, slots, f));
      // With a fill, the prop already gets 30 % from it under its own shadow.
      m.props.forEach((mesh) => this.setLightUniforms(mesh, l, 0, 0, area !== null ? f * (1 - FILL) : f, true));
      if (area !== null) m.fills.forEach((mesh, k) => this.setLightUniforms(mesh, l, k, slots, f * FILL));
    }
  }

  /** The area whose shadows a light fills: the cell's area (room or building), if it has its own ambient. */
  private fillArea(l: Light): AreaId | null {
    const id = this.mirror.areaAt(Math.floor(l.pos[0]), Math.floor(l.pos[1]));
    if (id === null) return null;
    const root = this.mirror.rootArea(id);
    return root && root.ambient !== "Outdoor" ? id : null;
  }

  /** Lit polygon per disc sample and the shadow around each; a light without shadows is one square. */
  private setLightPolygons(m: LightMeshes, l: Light, occluders: Occluder[]) {
    const [cx, cy] = l.pos;
    const r = l.dim + 0.5;
    m.props.forEach((mesh) => (mesh.visible = false));
    if (!l.shadows) {
      this.setFan(m.lit[0], cx, cy, [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r]);
      m.lit.forEach((mesh, k) => (mesh.visible = k === 0));
      return;
    }
    const segs = this.segmentsFor(l);
    const blockers = outlineEdges(occluders);
    this.setPropMeshes(m, l, occluders, segs);
    discSamples(cx, cy, segs).forEach(([sx, sy], k) => {
      // The square stays centered on the light so every sample covers the same reach.
      const { points, outer } = visibility(sx, sy, r + SOURCE_RADIUS, [...segs, ...blockers]);
      this.setFan(m.lit[k], sx, sy, points);
      this.setShadow(m.fills[k], points, outer);
      m.lit[k].visible = true;
    });
  }

  /**
   * A prop sits in its own shadow, so each one the light reaches is lit again on its own pixels:
   * fully when nothing (wall or other prop) stands between its center and the light, else not at all.
   */
  private setPropMeshes(m: LightMeshes, l: Light, occluders: Occluder[], walls: Seg[]) {
    const [cx, cy] = l.pos;
    occluders.forEach((o, i) => {
      const n = o.points.length;
      const px = o.points.reduce((s, p) => s + p[0], 0) / n;
      const py = o.points.reduce((s, p) => s + p[1], 0) / n;
      const dist = Math.hypot(px - cx, py - cy);
      const others = outlineEdges(occluders.filter((other) => other !== o));
      const reached = dist < 1e-6 || rayHit(cx, cy, (px - cx) / dist, (py - cy) / dist, [...walls, ...others]) >= dist;
      if (!reached) return;
      let mesh = m.props[i];
      if (!mesh) {
        mesh = m.props[i] = this.newMesh();
        this.inner.addChild(mesh);
      }
      this.setFan(mesh, px, py, o.points.flat());
      mesh.visible = true;
    });
  }

  private setLightUniforms(mesh: Mesh<Geometry, Shader>, l: Light, slot: number, slots: number, intensity: number, propOnly = false) {
    const u = mesh.shader!.resources.light.uniforms;
    u.uA[0] = u.uB[0] = l.pos[0] * TILE_SIZE;
    u.uA[1] = u.uB[1] = l.pos[1] * TILE_SIZE;
    u.uBright = l.bright * TILE_SIZE;
    u.uDim = l.dim * TILE_SIZE;
    u.uLightColor[0] = ((l.color >> 16) & 255) / 255;
    u.uLightColor[1] = ((l.color >> 8) & 255) / 255;
    u.uLightColor[2] = (l.color & 255) / 255;
    u.uIntensity = intensity;
    u.uSlot = slot;
    u.uSlots = slots;
    u.uPropOnly = propOnly ? 1 : 0;
  }

  private destroyLight(m: LightMeshes) {
    for (const mesh of [...m.lit, ...m.props]) mesh.destroy();
    m.fillGroup.destroy({ children: true });
  }

  /**
   * Light through openings (design/areas.md, Openings): outdoor light falls in, masked to the
   * building's cells, and the building's own ambient shines out, masked to everything else.
   */
  private syncShafts(outdoor: number[]) {
    if (this.shaftsDirty) {
      this.shaftsDirty = false;
      for (const { group } of this.shafts) group.destroy({ children: true });
      this.shafts = [];
      const byRoot = Map.groupBy(openings(this.mirror), (o) => o.root);
      for (const [root, list] of byRoot) {
        for (const inward of [true, false]) {
          const group = new Container();
          const mask = new Graphics();
          drawAreaMask(mask, this.mirror, root);
          group.addChild(mask);
          group.setMask({ mask, inverse: !inward });
          const items = list.flatMap((opening) => {
            // The opening is an area light: points spread along it, just past it on the side the
            // light falls to, so each sees that whole side and the room is lit evenly from the gap.
            const [ax, ay] = opening.a;
            const [bx, by] = opening.b;
            const w = Math.hypot(bx - ax, by - ay);
            const inset = inward ? OPENING_INSET : -OPENING_INSET;
            return Array.from({ length: SAMPLES }, (_, slot) => {
              const t = (slot + 0.5) / SAMPLES;
              const pos: [number, number] = [ax + (bx - ax) * t + opening.n[0] * inset, ay + (by - ay) * t + opening.n[1] * inset];
              const caster: Caster = { pos, dim: w + opening.reach + 0.5, shadows: true };
              const mesh = { mesh: this.newMesh(), key: "" };
              group.addChild(mesh.mesh);
              return { opening, caster, slot, mesh };
            });
          });
          this.inner.addChild(group);
          this.shafts.push({ group, root, inward, items });
        }
      }
    }
    const casters = this.shafts.flatMap((s) => s.items.map((i) => i.caster));
    const missing = this.missingChunks(casters);
    if (missing) void this.fetch(missing);
    for (const { root, inward, items } of this.shafts) {
      const rgb = inward ? outdoor : ownAmbient(this.mirror, root);
      for (const { opening, caster, slot, mesh } of items) {
        if (missing && this.overlaps(caster, missing)) continue;
        const occluders = this.occludersFor(caster, null);
        const key = `${this.version},${occluders.map((o) => o.key)}`;
        if (mesh.key !== key) {
          mesh.key = key;
          this.setPolygon(mesh.mesh, caster, occluders);
        }
        const u = mesh.mesh.shader!.resources.light.uniforms;
        u.uA[0] = opening.a[0] * TILE_SIZE;
        u.uA[1] = opening.a[1] * TILE_SIZE;
        u.uB[0] = opening.b[0] * TILE_SIZE;
        u.uB[1] = opening.b[1] * TILE_SIZE;
        u.uBright = TILE_SIZE;
        u.uDim = opening.reach * TILE_SIZE;
        u.uLightColor.set(rgb);
        u.uIntensity = 1;
        u.uSlot = slot;
        u.uSlots = SAMPLES;
      }
    }
  }

  private newMesh() {
    const geometry = new Geometry({
      attributes: { aPosition: { buffer: new Float32Array(6), format: "float32x2" } },
      indexBuffer: new Uint32Array(3),
    });
    const shader = Shader.from({
      gl: { vertex, fragment, name: "light" },
      resources: {
        view: this.view,
        uNormals: this.normals.texture.source,
        light: {
          uA: { value: new Float32Array(2), type: "vec2<f32>" },
          uB: { value: new Float32Array(2), type: "vec2<f32>" },
          uBright: { value: 0, type: "f32" },
          uDim: { value: 0, type: "f32" },
          uLightColor: { value: new Float32Array(3), type: "vec3<f32>" },
          uIntensity: { value: 1, type: "f32" },
          uSlot: { value: 0, type: "f32" },
          uPropOnly: { value: 0, type: "f32" },
          uSlots: { value: 0, type: "f32" },
        },
      },
    });
    const mesh = new Mesh({ geometry, shader });
    mesh.blendMode = "add";
    return mesh;
  }

  /** Triangle fan from the caster over its visibility polygon (or its square, without shadows). */
  private setPolygon(mesh: Mesh<Geometry, Shader>, l: Caster, occluders: Occluder[]) {
    const [cx, cy] = l.pos;
    const r = l.dim + 0.5;
    const points = l.shadows ? visibility(cx, cy, r, [...this.segmentsFor(l), ...farEdges(occluders, cx, cy)]).points : [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r];
    this.setFan(mesh, cx, cy, points);
  }

  /** Triangle fan from (cx, cy) over `points` (tile units, sorted by angle). */
  private setFan(mesh: Mesh<Geometry, Shader>, cx: number, cy: number, points: number[]) {
    const n = points.length / 2;
    const positions = new Float32Array(2 + points.length);
    positions[0] = cx * TILE_SIZE;
    positions[1] = cy * TILE_SIZE;
    points.forEach((v, i) => (positions[2 + i] = v * TILE_SIZE));
    const indices = new Uint32Array(3 * n);
    for (let i = 0; i < n; i++) indices.set([0, 1 + i, 1 + ((i + 1) % n)], 3 * i);
    this.setGeometry(mesh, positions, indices);
  }

  /**
   * The square minus the visibility polygon: per pair of neighbouring rays, the quad between the
   * polygon's edge and the square. Its two inner corners may make it concave, so the diagonal is
   * taken from the corner where it stays inside.
   */
  private setShadow(mesh: Mesh<Geometry, Shader>, points: number[], outer: number[]) {
    const n = points.length / 2;
    const positions = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) {
      positions.set([points[2 * i] * TILE_SIZE, points[2 * i + 1] * TILE_SIZE], 2 * i);
      positions.set([outer[2 * i] * TILE_SIZE, outer[2 * i + 1] * TILE_SIZE], 2 * (n + i));
    }
    const at = (v: number) => [positions[2 * v], positions[2 * v + 1]];
    const side = (o: number, a: number, b: number) => {
      const [ox, oy] = at(o);
      const [ax, ay] = at(a);
      const [bx, by] = at(b);
      return (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
    };
    const indices = new Uint32Array(6 * n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [p, q, pj, qj] = [i, n + i, j, n + j];
      // Diagonal p–qj works when q and pj lie on opposite sides of it.
      const tris = side(p, qj, q) * side(p, qj, pj) <= 0 ? [p, q, qj, p, qj, pj] : [pj, p, q, pj, q, qj];
      indices.set(tris, 6 * i);
    }
    this.setGeometry(mesh, positions, indices);
  }

  private setGeometry(mesh: Mesh<Geometry, Shader>, positions: Float32Array, indices: Uint32Array) {
    mesh.geometry.getBuffer("aPosition").data = positions;
    mesh.geometry.indexBuffer.data = indices;
  }

  private segmentsFor(l: Caster) {
    const { x0, y0, x1, y1 } = reach(l);
    const segs: Seg[] = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) segs.push(...(this.edges.get(chunkKey(cx, cy)) ?? []));
    return segs;
  }

  /** Bounding range of the chunks shadowed lights need but that are not fetched, or null. */
  private missingChunks(lights: Caster[]) {
    let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    for (const l of lights) {
      if (!l.shadows) continue;
      const r = reach(l);
      for (let cy = r.y0; cy <= r.y1; cy++)
        for (let cx = r.x0; cx <= r.x1; cx++) {
          if (this.edges.has(chunkKey(cx, cy))) continue;
          box = box
            ? { x0: Math.min(box.x0, cx), y0: Math.min(box.y0, cy), x1: Math.max(box.x1, cx), y1: Math.max(box.y1, cy) }
            : { x0: cx, y0: cy, x1: cx, y1: cy };
        }
    }
    return box;
  }

  private overlaps(l: Caster, b: { x0: number; y0: number; x1: number; y1: number }) {
    const r = reach(l);
    return r.x0 <= b.x1 && r.x1 >= b.x0 && r.y0 <= b.y1 && r.y1 >= b.y0;
  }

  private async fetch(b: { x0: number; y0: number; x1: number; y1: number }) {
    if (this.fetching) return;
    this.fetching = true;
    const version = this.version;
    try {
      const chunks = await api.lightEdges([b.x0, b.y0], [b.x1, b.y1]);
      if (version !== this.version) return; // tiles changed meanwhile: fetch again next frame
      for (let cy = b.y0; cy <= b.y1; cy++) for (let cx = b.x0; cx <= b.x1; cx++) this.edges.set(chunkKey(cx, cy), []);
      for (const [[cx, cy], segs] of chunks) this.edges.set(chunkKey(cx, cy), segs);
      this.version++; // polygons drawn without these edges are rebuilt
    } catch (err) {
      console.warn("light edges unavailable:", err);
    } finally {
      this.fetching = false;
    }
  }
}
