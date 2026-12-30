// Light pass: banded radial lights, shadowed by Rust's light edges, rendered into
// a screen-sized texture that multiplies over the map layers. See design/lighting.md.

import { Container, Geometry, Graphics, Mesh, RenderTexture, Shader, Sprite, UniformGroup } from "pixi.js";
import type { Application } from "pixi.js";
import { CHUNK_SIZE, chunkKey } from "../map/types";
import type { AreaId, Light, MapSettings, ObjectId, Seg } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { api } from "../map/api";
import { TILE_SIZE } from "./dualgrid";
import { NormalPass } from "./normals";
import { inside, propOutline, propShaded } from "./props";
import type { PropOccluder, PropTextures } from "./props";
import { addLight, areaShape, drawAreaAir, drawAreaAmbient, drawCellsMask, drawRoofedAreas } from "./areas";
import { SunPass, clearProp } from "./sun";
import { setPoint, shadowMesh } from "./shadows";
import type { Segment } from "./shadows";
import type { TreePass } from "./trees";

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

/** Radius of a light's source, tiles: its shadows' penumbra (design/lighting.md, Shadows). */
const SOURCE_RADIUS = 0.35;
/** How far wall art may reach from its grid line, tiles: wider than any wall art's half (design/lighting.md, Shadows). */
const WALL_ART = 0.25;
/** Share of a light its shadow keeps inside the light's own area. */
const FILL = 0.3;

/**
 * Full light inside `uBright`, then 7 bands (70, 60 … 10 %) out to `uDim`, measured from the light at
 * uA (uB = uA). World px. Bands are Bayer-dithered into each other (design/lighting.md
 * "Look"). `uMaskMode` reads the light's shadow mask: 0 none, 1 lit part (1 − mask), 2 fill (mask).
 */
const fragment = /* glsl */ `
precision highp float;
out vec4 finalColor;

// World px = gl_FragCoord * xy + zw. Taken from the fragment, not interpolated per mesh, so the lit
// and fill meshes and the masks agree on the exact world pixel.
uniform vec4 uFragToWorld;
uniform vec2 uScreen;
uniform float uShade;
// 1 while drawing the light that falls on weather: nothing of the sprites below shows in it (design/weather.md).
uniform float uAir;
// Props' normals, rg = n.xy * 0.5 + 0.5, x right, y down; b marks blocking props (design/normal-maps.md).
uniform sampler2D uNormals;

uniform vec2 uA;
uniform vec2 uB;
uniform float uBright;
uniform float uDim;
uniform vec3 uLightColor;
uniform float uIntensity;
// This light's shadows: red = how much the floor is shaded, green = wall pixels, blue = blocking props (canvas/shadows.ts).
uniform sampler2D uMask;
// Alpha marks edge wall pixels: they read the green channel (design/lighting.md, walls above the shadows).
uniform sampler2D uWalls;
uniform float uMaskMode;

// 8x8 Bayer threshold in [0, 1), anchored to world pixels so the pattern stays put on the map.
// Arithmetic, not a lookup table: the array constructor fails to compile under Pixi.
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer8(vec2 a) { return (bayer2(a * 0.25) * 0.25 + bayer2(a * 0.5)) * 0.25 + bayer2(a); }
// Bands between bright and dim; each is 10 % of the light (70 % down to 10 %).
const float STEPS = 7.0;
const float STEP = 0.1;
// Height of every light above the ground, world px (1 tile), and the most a face turned toward it gains.
const float LIGHT_HEIGHT = 32.0;
const float MAX_BOOST = 1.5;

void main(void) {
  vec2 vPos = gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw;
  float b = bayer8(vPos);
  // Measured from the art pixel's center so band edges follow the pixel grid.
  vec2 p = floor(vPos) + 0.5;
  vec2 ab = uB - uA;
  vec2 q = uA + ab * clamp(dot(p - uA, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
  float d = distance(p, q);
  // Band position: 0 at uDim, STEPS at uBright, above it inside.
  float bandPx = max(uDim - uBright, 0.001) / STEPS;
  float x = (uDim - d) / bandPx;
  // Shift each pixel by a Bayer threshold across the whole band, so each band dithers evenly
  // into the next and the falloff reads as a gradient, not rings.
  float t = b + 0.5 / 64.0 - 0.5;
  float level;
  // Zoomed out, screen pixels would skip parts of the pattern and show false squares or rings:
  // use the average the dither stands for (design/lighting.md "Look").
  bool dithered = uFragToWorld.x < 1.01;
  if (dithered) {
    float band = clamp(ceil(x + t), 0.0, STEPS + 1.0);
    level = band > STEPS ? 1.0 : STEP * band;
  } else {
    float y = clamp(x + 0.5, 0.0, STEPS + 1.0);
    level = y <= STEPS ? STEP * y : mix(STEP * STEPS, 1.0, y - STEPS);
  }
  if (uShade > 0.5 && uAir < 0.5) {
    vec3 n = vec3(texture(uNormals, gl_FragCoord.xy / uScreen).rg * 2.0 - 1.0, 0.0);
    n.z = sqrt(max(1.0 - dot(n.xy, n.xy), 0.0));
    // Flat pixels keep today's look exactly; the rest are shaded and cut back into 10 % steps.
    if (length(n.xy) > 0.02) {
      vec3 l = normalize(vec3(q - p, LIGHT_HEIGHT));
      float k = clamp(dot(normalize(n), l) / l.z, 0.0, MAX_BOOST);
      level = clamp(dithered ? floor(level * k / STEP + 0.5 + t) * STEP : level * k, 0.0, 1.0);
    }
  }
  float m = 0.0;
  if (uMaskMode > 0.5) {
    vec2 uv = gl_FragCoord.xy / uScreen;
    vec3 s = texture(uMask, uv).rgb;
    bool prop = uShade > 0.5 && texture(uNormals, uv).b > 0.5;
    m = uAir > 0.5 ? s.r : prop ? s.b : texture(uWalls, uv).a > 0.5 ? s.g : s.r;
  }
  float k = uMaskMode > 1.5 ? m : 1.0 - m;
  // Alpha 0: additive blending leaves the target's alpha at 1.
  finalColor = vec4(uLightColor * level * uIntensity * k, 0.0);
}
`;

/** Sky (or sun) color × level as 0xRRGGBB. */
const scaled = (color: number, level: number) => [16, 8, 0].reduce((c, s) => c | (Math.round(((color >> s) & 255) * level) << s), 0);

/** Light out in the open, nothing in its way: sky + sun, 0xRRGGBB. */
export const openLight = ({ ambient, ambient_level, sun, sun_level }: MapSettings) => addLight(scaled(ambient, ambient_level), scaled(sun, sun_level));

interface Occluder extends PropOccluder {
  id: ObjectId;
  /** Bounding box x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Changes whenever the outline does; part of the cache key of polygons it shadows. */
  key: string;
}

/** Every edge of each outline: the prop's whole footprint is in its shadow (design/hierarchy.md, Prop shadows). */
function outlineEdges(occluders: Occluder[]): Seg[] {
  return occluders.flatMap(({ points }) => points.map((a, i) => ({ a, b: points[(i + 1) % points.length] })));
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

/** What a light needs to find its walls. */
type Caster = Pick<Light, "pos" | "dim" | "shadows">;

/** A placed light: its lit square and fill (masked to its area), and its shadow mask's contents. */
interface LightMeshes {
  /** Rendered on its own after the mask; `inner` carries the camera. */
  root: Container;
  inner: Container;
  lit: Mesh<Geometry, Shader>;
  /** Holds `fill` under `fillMask`; hidden when the light has no fill. */
  fillGroup: Container;
  fillMask: Graphics;
  fill: Mesh<Geometry, Shader>;
  /** Shadow mask scene: props' shadows, lit props cleared from their own channel (a prop is lit over its own shadow), walls' shadows. */
  maskRoot: Container;
  maskInner: Container;
  propShadows: Mesh<Geometry, Shader>;
  propTops: Graphics;
  wallShadows: Mesh<Geometry, Shader>;
  /** The same walls' shadows as wall pixels see them: cast from past the wall art. */
  wallTopShadows: Mesh<Geometry, Shader>;
  shadows: boolean;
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
  /** Carries the camera transform; holds the sun and area ambient (lights render one by one after). */
  private inner = new Container();
  private texture = RenderTexture.create({ width: 1, height: 1 });
  /** Light that falls on weather, drawn only while there is some (design/weather.md, Light on weather). */
  private air = RenderTexture.create({ width: 1, height: 1 });
  private airRoot = new Container();
  /** Carries the camera transform. */
  private airInner = new Container();
  private airAreas = new Graphics();
  private airAreasKey = "";
  /** Drawn after the lights: roofs hide them from the weather above. */
  private roofRoot = new Container();
  /** Carries the camera transform. */
  private roofInner = new Container();
  private roofs = new Graphics();
  private roofsKey = "";
  /** Edge wall pixels (alpha) on screen, from a copy of the wall sprites; MapView fills `walls`. */
  private wallTexture = RenderTexture.create({ width: 1, height: 1 });
  private wallRoot = new Container();
  /** Carries the camera transform. */
  private wallInner = new Container();
  /** One container of wall sprite copies per layer, added by MapView. */
  readonly walls = new Container();
  /** Scratch shadow mask, redrawn for each shadowed light just before it renders. */
  private mask = RenderTexture.create({ width: 1, height: 1 });
  /** Lights to render this frame, in order. */
  private active: LightMeshes[] = [];
  private meshes = new Map<ObjectId, LightMeshes>();
  /** Shared by every light mesh's shader; set once per frame from the camera. */
  private view = new UniformGroup({
    uFragToWorld: { value: new Float32Array(4), type: "vec4<f32>" },
    /** Render target size in device px, to read the normal buffer at gl_FragCoord. */
    uScreen: { value: new Float32Array(2), type: "vec2<f32>" },
    /** 1 when the normal buffer was drawn this frame (design/normal-maps.md). */
    uShade: { value: 0, type: "f32" },
    /** 1 while drawing into `air`. */
    uAir: { value: 0, type: "f32" },
  });
  /** Props' normals, read by every light mesh. */
  private normals: NormalPass;
  /** Bumped when areas or their cells change; fill masks drawn for an older version are redrawn. */
  /** Every area's base light, drawn over the cleared sky before the sun and lights add (design/areas.md). */
  private areaAmbient = new Graphics();
  /** Areas version and sky the base light was drawn for. */
  private areaKey = "";
  /** Sun or moon and its wall shadows, added first (design/lighting.md, Sun). */
  private sun: SunPass;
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
  /** Blocking props, and props standing on one: their pixels read the mask's props channel. */
  private marked = new Set<ObjectId>();
  /** A light being dragged in from the panel, lit like a placed one. */
  ghost: Light | null = null;
  /** Lights carried by tokens (design/tokens.md); MapView fills it. */
  tokens: Light[] = [];
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
    private props: PropTextures,
    private trees: TreePass,
  ) {
    this.normals = new NormalPass(app, mirror, props, trees.flat);
    this.sun = new SunPass(app, mirror, this.view, this.normals.texture, this.wallTexture, trees);
    this.wallRoot.addChild(this.wallInner);
    this.wallInner.addChild(this.walls, trees.wallTops);
    this.root.addChild(this.inner);
    // Base light replaces the sky on area cells first; the sun then adds on top (patches through doorways).
    this.inner.addChild(this.areaAmbient, this.sun.quad);
    this.airRoot.addChild(this.airInner);
    this.airInner.addChild(this.airAreas);
    this.roofRoot.addChild(this.roofInner);
    this.roofInner.addChild(this.roofs);
    this.sprite.texture = this.texture;
    this.sprite.blendMode = "multiply";
    this.sprite.visible = false;
    const stale = () => {
      this.edges.clear();
      this.version++;
    };
    // Rust's edges only change once a command lands there.
    this.unsubscribe = mirror.subscribe({ applied: stale, structure: stale, visible: stale });
  }

  destroy() {
    this.unsubscribe();
    for (const m of this.meshes.values()) this.destroyLight(m);
    this.sun.destroy();
    this.areaAmbient.destroy();
    this.airRoot.destroy({ children: true });
    this.roofRoot.destroy({ children: true });
    this.texture.destroy(true);
    this.air.destroy(true);
    this.mask.destroy(true);
    this.wallInner.removeChild(this.trees.wallTops);
    this.wallRoot.destroy();
    this.wallTexture.destroy(true);
    this.normals.destroy();
  }

  get isEnabled() {
    return this.enabled;
  }

  /** The light that falls on weather, when `update` drew it this frame; null when the map is unlit. */
  get weatherLight() {
    return this.sprite.visible ? this.air : null;
  }

  /** Storm flash, 0–1: the sky brightens toward white for a moment (design/weather.md). */
  flash = 0;

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.sprite.visible = false;
  }

  /** Re-renders the light texture for the current camera; with `weather`, also the light on it. `roofsShown`: roofs are drawn. */
  update(world: Container, time: number, weather: boolean, roofsShown: boolean) {
    const { ambient, ambient_level } = this.mirror.settings;
    const daylight = ambient === 0xffffff && ambient_level >= 1 && this.mirror.areas.length === 0;
    this.sprite.visible = this.enabled && !daylight;
    if (!this.sprite.visible) return;

    const { width, height } = this.app.screen;
    const resolution = this.app.renderer.resolution;
    for (const t of [this.texture, this.mask, this.wallTexture, ...(weather ? [this.air] : [])]) {
      if (t.width !== width || t.height !== height || t.source.resolution !== resolution) t.resize(width, height, resolution);
    }
    // The sprite sits in the world container, so undo the camera to cover the screen.
    const s = world.scale.x;
    this.sprite.position.set(-world.x / s, -world.y / s);
    this.sprite.scale.set(1 / s);
    this.inner.position.copyFrom(world.position);
    this.inner.scale.copyFrom(world.scale);
    for (const c of [this.wallInner, this.airInner, this.roofInner]) {
      c.position.copyFrom(world.position);
      c.scale.copyFrom(world.scale);
    }
    // Render textures aren't flipped: gl_FragCoord's origin is the screen's top left.
    const f = this.view.uniforms.uFragToWorld;
    f[0] = f[1] = 1 / (resolution * s);
    f[2] = -world.x / s;
    f[3] = -world.y / s;
    this.view.uniforms.uScreen[0] = width * resolution;
    this.view.uniforms.uScreen[1] = height * resolution;
    this.syncOccluders();
    this.view.uniforms.uShade = this.normals.update(world, width, height, resolution, this.marked) ? 1 : 0;

    const a = ambient_level;
    const rgb = [(ambient >> 16) & 255, (ambient >> 8) & 255, ambient & 255].map((c) => (c / 255) * a);
    // Base light follows the sky, so it's redrawn when either changes.
    const areaKey = `${this.mirror.shapeVersion},${ambient},${a}`;
    if (areaKey !== this.areaKey) {
      this.areaKey = areaKey;
      const sky = rgb.map((c) => Math.round(c * 255));
      drawAreaAmbient(this.areaAmbient, this.mirror, (sky[0] << 16) | (sky[1] << 8) | sky[2]);
    }
    this.sun.update(world, this.mirror.settings, this.occluders);
    this.syncMeshes(time, world);
    const renderer = this.app.renderer;
    renderer.render({ container: this.wallRoot, target: this.wallTexture, clear: true, clearColor: [0, 0, 0, 0] });
    const sky = rgb.map((c) => c + (1 - c) * this.flash * 0.7);
    renderer.render({ container: this.root, target: this.texture, clear: true, clearColor: [...sky, 1] });
    if (weather) this.startAir(roofsShown);
    // Each light after its own shadow mask; the mask texture is shared, so one at a time.
    for (const m of this.active) {
      if (m.shadows) renderer.render({ container: m.maskRoot, target: this.mask, clear: true, clearColor: [0, 0, 0, 0] });
      renderer.render({ container: m.root, target: this.texture, clear: false });
      if (weather) this.lightAir(m);
    }
    if (weather) renderer.render({ container: this.roofRoot, target: this.air, clear: false });
  }

  /** Begins the light on weather: the open sky and sun everywhere, except where weather falls inside an area. */
  private startAir(roofsShown: boolean) {
    const { settings, shapeVersion } = this.mirror;
    const [sky, sun] = [scaled(settings.ambient, settings.ambient_level), scaled(settings.sun, settings.sun_level)];
    const areasKey = `${shapeVersion},${sky},${sun}`;
    if (areasKey !== this.airAreasKey) {
      this.airAreasKey = areasKey;
      drawAreaAir(this.airAreas, this.mirror, sky, sun);
    }
    const roofsKey = `${shapeVersion},${roofsShown}`;
    if (roofsKey !== this.roofsKey) {
      this.roofsKey = roofsKey;
      drawRoofedAreas(this.roofs, this.mirror, roofsShown);
    }
    // A storm flash brightens the sky part, as on the ground.
    const flash = [16, 8, 0].reduce((c, s) => c | (Math.round((255 - ((sky >> s) & 255)) * this.flash * 0.7) << s), 0);
    const open = addLight(openLight(settings), flash);
    this.roofs.tint = open;
    this.app.renderer.render({ container: this.airRoot, target: this.air, clear: true, clearColor: open });
  }

  /** Adds a light to the light on weather, held back by walls only: props are too low to shade it. */
  private lightAir(m: LightMeshes) {
    const renderer = this.app.renderer;
    if (m.shadows && m.propShadows.visible) {
      m.propShadows.visible = false;
      renderer.render({ container: m.maskRoot, target: this.mask, clear: true, clearColor: [0, 0, 0, 0] });
      m.propShadows.visible = true;
    }
    this.view.uniforms.uAir = 1;
    renderer.render({ container: m.root, target: this.air, clear: false });
    this.view.uniforms.uAir = 0;
  }

  private syncOccluders() {
    const seen = new Set<ObjectId>();
    this.occluders = [];
    this.marked.clear();
    for (const layer of this.mirror.layers) {
      if (!layer.visible) continue;
      for (const o of layer.objects) {
        if (!o.sprite) continue;
        if (!o.blocks_light) {
          // Drawn above a blocking prop it stands on (a plate on a table): lit and shaded with it.
          if (this.occluders.some(({ points }) => inside(points, ...o.pos))) this.marked.add(o.id);
          continue;
        }
        this.marked.add(o.id);
        seen.add(o.id);
        const local = this.props.outline(o.sprite!);
        const sig = `${o.pos},${o.rotation},${o.scale},${o.sprite}`;
        let c = this.occluderCache.get(o.id);
        if (!c || c.sig !== sig || c.outline !== local) {
          const points = propOutline(o, this.props);
          const xs = points.map((p) => p[0]);
          const ys = points.map((p) => p[1]);
          const box: Occluder["box"] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
          c = { sig, outline: local, occluder: { id: o.id, pos: o.pos, points, box, key: `${o.id}:${++this.occluderSeq}` } };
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
    const r = l.dim + 0.5;
    return this.occluders.filter(
      (o) => o.id !== own && o.box[0] < cx + r && o.box[2] > cx - r && o.box[1] < cy + r && o.box[3] > cy - r && !inside(o.points, cx, cy),
    );
  }

  private syncMeshes(time: number, world: Container) {
    const placed = this.mirror.allLights().filter(({ layer }) => layer.visible).map(({ light }) => light);
    const lit = [...placed, ...this.tokens, ...(this.ghost ? [this.ghost] : [])].filter((l) => l.on && l.dim > 0);
    const ids = new Set(lit.map((l) => l.id));
    for (const [id, m] of this.meshes) {
      if (ids.has(id)) continue;
      this.destroyLight(m);
      this.meshes.delete(id);
    }
    const missing = this.missingChunks(lit);
    if (missing) void this.fetch(missing);
    this.active = [];
    for (const l of lit) {
      let m = this.meshes.get(l.id);
      if (!m) {
        m = this.newLight();
        this.meshes.set(l.id, m);
      }
      for (const c of [m.inner, m.maskInner]) {
        c.position.copyFrom(world.position);
        c.scale.copyFrom(world.scale);
      }
      const area = l.shadows ? this.fillArea(l) : null;
      const ready = !l.shadows || !missing || !this.overlaps(l, missing);
      const occluders = l.shadows ? this.occludersFor(l, l.id) : [];
      const key = `${l.pos},${l.dim},${l.shadows},${this.version},${occluders.map((o) => o.key)}`;
      if (ready && m.key !== key) {
        m.key = key;
        this.setLightShapes(m, l, occluders);
      }
      const maskKey = `${area},${this.mirror.shapeVersion}`;
      if (area !== null && m.maskKey !== maskKey) {
        m.maskKey = maskKey;
        drawCellsMask(m.fillMask, this.mirror, area);
      }
      m.shadows = l.shadows;
      m.fillGroup.visible = area !== null;
      const f = intensity(l, time) * l.intensity;
      this.setLightUniforms(m.lit, l, f, l.shadows ? 1 : 0);
      if (area !== null) this.setLightUniforms(m.fill, l, f * FILL, 2);
      this.active.push(m);
    }
  }

  private newLight(): LightMeshes {
    const [root, inner, fillGroup, fillMask, maskRoot, maskInner, propTops] = [
      new Container(),
      new Container(),
      new Container(),
      new Graphics(),
      new Container(),
      new Container(),
      new Graphics(),
    ];
    const [lit, fill] = [this.newMesh(), this.newMesh()];
    fillGroup.addChild(fillMask, fill);
    fillGroup.setMask({ mask: fillMask });
    root.addChild(inner);
    inner.addChild(lit, fillGroup);
    const propShadows = shadowMesh(this.view, "point");
    const wallShadows = shadowMesh(this.view, "point");
    const wallTopShadows = shadowMesh(this.view, "point", "walls");
    propTops.blendMode = "min";
    maskRoot.addChild(maskInner);
    maskInner.addChild(propShadows, propTops, wallShadows, wallTopShadows);
    return { root, inner, lit, fillGroup, fillMask, fill, maskRoot, maskInner, propShadows, propTops, wallShadows, wallTopShadows, shadows: false, key: "", maskKey: "" };
  }

  /** The area whose shadows a light fills: the one it stands in, up to where light stops in a thick wall (a wall torch), if any. */
  private fillArea(l: Light): AreaId | null {
    const id = areaShape(this.mirror).at(Math.floor(l.pos[0] * 2), Math.floor(l.pos[1] * 2));
    if (id === null) return null;
    const root = this.mirror.rootArea(id);
    return root ? id : null;
  }

  /** The light's square, and its walls' and props' shadows (design/lighting.md, Shadows). */
  private setLightShapes(m: LightMeshes, l: Light, occluders: Occluder[]) {
    const [cx, cy] = l.pos;
    const r = l.dim + 0.5;
    const square = [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r];
    this.setFan(m.lit, cx, cy, square);
    this.setFan(m.fill, cx, cy, square);
    if (!l.shadows) return;
    const px = (segs: Seg[]): Segment[] => segs.map(({ a, b }) => [a[0] * TILE_SIZE, a[1] * TILE_SIZE, b[0] * TILE_SIZE, b[1] * TILE_SIZE]);
    const [lx, ly, src, reach] = [cx * TILE_SIZE, cy * TILE_SIZE, SOURCE_RADIUS * TILE_SIZE, r * TILE_SIZE];
    const walls = px(this.segmentsFor(l));
    setPoint(m.wallShadows, walls, lx, ly, src, reach);
    setPoint(m.wallTopShadows, walls, lx, ly, src, reach, WALL_ART * TILE_SIZE);
    setPoint(m.propShadows, px(outlineEdges(occluders)), lx, ly, src, reach);
    m.propTops.clear();
    // Lit unless another prop stands between its center and the light.
    for (const o of occluders) if (!propShaded(o, occluders, cx, cy)) clearProp(m.propTops, o.points);
  }

  /** `mode`: 0 no shadows, 1 lit part, 2 fill in the shadows. */
  private setLightUniforms(mesh: Mesh<Geometry, Shader>, l: Light, intensity: number, mode: number) {
    const u = mesh.shader!.resources.light.uniforms;
    u.uA[0] = u.uB[0] = l.pos[0] * TILE_SIZE;
    u.uA[1] = u.uB[1] = l.pos[1] * TILE_SIZE;
    u.uBright = l.bright * TILE_SIZE;
    u.uDim = l.dim * TILE_SIZE;
    u.uLightColor[0] = ((l.color >> 16) & 255) / 255;
    u.uLightColor[1] = ((l.color >> 8) & 255) / 255;
    u.uLightColor[2] = (l.color & 255) / 255;
    u.uIntensity = intensity;
    u.uMaskMode = mode;
  }

  private destroyLight(m: LightMeshes) {
    m.root.destroy({ children: true });
    m.maskRoot.destroy({ children: true });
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
        uMask: this.mask.source,
        uWalls: this.wallTexture.source,
        light: {
          uA: { value: new Float32Array(2), type: "vec2<f32>" },
          uB: { value: new Float32Array(2), type: "vec2<f32>" },
          uBright: { value: 0, type: "f32" },
          uDim: { value: 0, type: "f32" },
          uLightColor: { value: new Float32Array(3), type: "vec3<f32>" },
          uIntensity: { value: 1, type: "f32" },
          uMaskMode: { value: 0, type: "f32" },
        },
      },
    });
    const mesh = new Mesh({ geometry, shader });
    mesh.blendMode = "add";
    return mesh;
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
