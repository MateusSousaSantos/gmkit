// Sun (or moon): one directional light whose shadows walls and blocking props cast, drawn into
// the light pass before placed lights. See design/lighting.md, Sun; design/map-settings.md, Time of day.

import { Container, Geometry, Graphics, Mesh, RenderTexture, Shader } from "pixi.js";
import type { Application, UniformGroup } from "pixi.js";
import { CHUNK_SIZE, chunkKey } from "../map/types";
import type { MapSettings, SunShadows } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { api } from "../map/api";
import { TILE_SIZE } from "./dualgrid";
import { bandMesh, setBands, setDirectional, shadowMesh } from "./shadows";
import { coveredAt, coveredShape } from "./areas";
import type { Segment } from "./shadows";

/** Highest the source climbs, radians. */
const MAX_ELEVATION = Math.PI / 3;
/** Longest a shadow gets, tiles. */
const MAX_SHADOW = 6;
/** Heights above the ground, tiles. */
const WALL_HEIGHT = 1;
const PROP_HEIGHT = 0.5;
/** Penumbra: half-width per tile of distance from the caster, and the tip's fade as a share of the length. */
const SPREAD = 0.08;
const TIP = 0.25;
/** Lowest the source may sit, radians, so its shadow stays finite. */
const MIN_ELEVATION = 0.02;

/** Where the source stands for a map: unit direction toward it on the map (y down) and its elevation. */
export function sunAt({ time, north }: Pick<MapSettings, "time" | "north">) {
  const night = time < 6 || time >= 18;
  // Fraction of the source's 12 h above the horizon.
  const f = night ? ((((time - 18) % 24) + 24) % 24) / 12 : (time - 6) / 12;
  const a = Math.PI * f + (north * Math.PI) / 180;
  return { dir: [Math.cos(a), Math.sin(a)] as [number, number], elevation: MAX_ELEVATION * Math.sin(Math.PI * f), night };
}

/** Shadow of something `height` tiles tall: the offset its outline is pushed by, in tiles. */
export function shadowOffset(dir: [number, number], elevation: number, height: number): [number, number] {
  const length = Math.min(MAX_SHADOW, height / Math.tan(Math.max(elevation, MIN_ELEVATION)));
  return [-dir[0] * length, -dir[1] * length];
}

const quadVertex = /* glsl */ `
in vec2 aPosition;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

/** Adds the sun where the mask lets it through; props with normal maps are shaded by its direction. */
const sunFragment = /* glsl */ `
precision highp float;
out vec4 finalColor;
uniform vec2 uScreen;
uniform float uShade;
uniform sampler2D uNormals;
uniform sampler2D uMask;
// Alpha marks edge wall pixels: only a roof over their cell shades them (mask green).
uniform sampler2D uWalls;
uniform vec3 uSunColor;
// Unit vector toward the source: x right, y down, z up.
uniform vec3 uToSun;
const float STEP = 0.1;
const float MAX_BOOST = 1.5;
void main(void) {
  vec2 uv = gl_FragCoord.xy / uScreen;
  vec2 rg = texture(uMask, uv).rg;
  float lit = 1.0 - (texture(uWalls, uv).a > 0.5 ? rg.g : rg.r);
  float k = 1.0;
  if (uShade > 0.5) {
    vec3 n = texture(uNormals, uv).rgb * 2.0 - 1.0;
    if (length(n.xy) > 0.02) {
      k = clamp(dot(normalize(n), uToSun) / max(uToSun.z, 0.05), 0.0, MAX_BOOST);
      k = floor(k / STEP + 0.5) * STEP;
    }
  }
  finalColor = vec4(uSunColor * lit * k, 0.0);
}
`;

/** A blocking prop's outline, tiles. */
export interface SunOccluder {
  points: [number, number][];
  key: string;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/**
 * Renders the shadow mask (red = how much is shaded) and owns `quad`, which adds the sun to the
 * light texture. `quad` goes into the light pass's camera container, below everything else.
 */
export class SunPass {
  readonly quad: Mesh<Geometry, Shader>;
  private mask = RenderTexture.create({ width: 1, height: 1 });
  private root = new Container();
  private inner = new Container();
  private propShadows: Mesh<Geometry, Shader>;
  private propTops = new Graphics();
  private wallShadows: Mesh<Geometry, Shader>;
  private wallTops = new Graphics();
  /** Covered areas' roof shadow: their cells pushed by the sun offset, with a soft outer band (design/areas.md, Light). */
  private roofFill = new Graphics();
  private roofBands: Mesh<Geometry, Shader>;
  /** Covered cells, unpushed, in green: the roof is at wall height, so it shades only the walls under it. */
  private roofTops = new Graphics();
  private roofKey = "";
  /** Bumped when areas or their cells change. */
  private areasVersion = 0;
  /** Casters per chunk key; a chunk without an entry has not been fetched. */
  private chunks = new Map<string, SunShadows>();
  /** Bumped when tiles or walls change. */
  private version = 0;
  private fetching = false;
  private wallKey = "";
  private propKey = "";
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
    view: UniformGroup,
    normals: RenderTexture,
    walls: RenderTexture,
  ) {
    this.propShadows = shadowMesh(view, "directional");
    this.wallShadows = shadowMesh(view, "directional");
    this.roofBands = bandMesh(view);
    // Tops are above their own shadow: erased from the mask. Props under a roof stay in its shadow.
    this.propTops.blendMode = this.wallTops.blendMode = "erase";
    this.root.addChild(this.inner);
    this.roofTops.blendMode = "max";
    this.inner.addChild(this.propShadows, this.propTops, this.roofFill, this.roofBands, this.wallShadows, this.wallTops, this.roofTops);
    const geometry = new Geometry({
      attributes: { aPosition: { buffer: new Float32Array(8), format: "float32x2" } },
      indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    const shader = Shader.from({
      gl: { vertex: quadVertex, fragment: sunFragment, name: "sun" },
      resources: {
        view,
        uNormals: normals.source,
        uMask: this.mask.source,
        uWalls: walls.source,
        sun: {
          uSunColor: { value: new Float32Array(3), type: "vec3<f32>" },
          uToSun: { value: new Float32Array([0, 0, 1]), type: "vec3<f32>" },
        },
      },
    });
    this.quad = new Mesh({ geometry, shader });
    this.quad.blendMode = "add";
    const stale = () => {
      this.chunks.clear();
      this.version++;
    };
    const areas = () => this.areasVersion++;
    this.unsubscribe = mirror.subscribe({ applied: stale, structure: stale, area: areas, areaCell: areas });
  }

  destroy() {
    this.unsubscribe();
    this.quad.destroy();
    this.root.destroy({ children: true });
    this.mask.destroy(true);
  }

  /** Draws this frame's shadow mask and sets up `quad`; hides it when the source gives no light. */
  update(world: Container, settings: MapSettings, occluders: SunOccluder[]) {
    const { sun, sun_level } = settings;
    this.quad.visible = sun_level > 0;
    if (!this.quad.visible) return;
    const { width, height } = this.app.screen;
    const resolution = this.app.renderer.resolution;
    if (this.mask.width !== width || this.mask.height !== height || this.mask.source.resolution !== resolution) {
      this.mask.resize(width, height, resolution);
    }
    this.inner.position.copyFrom(world.position);
    this.inner.scale.copyFrom(world.scale);

    // The quad covers the screen, in world px.
    const s = world.scale.x;
    const [x0, y0] = [-world.x / s, -world.y / s];
    const [x1, y1] = [x0 + width / s, y0 + height / s];
    this.quad.geometry.getBuffer("aPosition").data = new Float32Array([x0, y0, x1, y0, x1, y1, x0, y1]);

    const { dir, elevation } = sunAt(settings);
    const u = this.quad.shader!.resources.sun.uniforms;
    u.uSunColor[0] = (((sun >> 16) & 255) / 255) * sun_level;
    u.uSunColor[1] = (((sun >> 8) & 255) / 255) * sun_level;
    u.uSunColor[2] = ((sun & 255) / 255) * sun_level;
    u.uToSun[0] = dir[0] * Math.cos(elevation);
    u.uToSun[1] = dir[1] * Math.cos(elevation);
    u.uToSun[2] = Math.sin(elevation);

    // Casters up to a chunk off screen can throw shadows onto it.
    const c = (v: number) => Math.floor(v / TILE_SIZE / CHUNK_SIZE);
    const box = { x0: c(x0) - 1, y0: c(y0) - 1, x1: c(x1) + 1, y1: c(y1) + 1 };
    const missing = this.missing(box);
    if (missing) void this.fetch(missing);

    const wallD = shadowOffset(dir, elevation, WALL_HEIGHT);
    const wallKey = `${this.version},${this.areasVersion},${dir},${elevation},${box.x0},${box.y0},${box.x1},${box.y1}`;
    if (wallKey !== this.wallKey) {
      this.wallKey = wallKey;
      this.setWalls(box, wallD);
    }
    const propD = shadowOffset(dir, elevation, PROP_HEIGHT);
    const propKey = `${dir},${elevation},${occluders.map((o) => o.key)}`;
    if (propKey !== this.propKey) {
      this.propKey = propKey;
      this.setProps(occluders, propD);
    }
    const roofKey = `${this.areasVersion},${wallD}`;
    if (roofKey !== this.roofKey) {
      this.roofKey = roofKey;
      this.setRoofs(wallD);
    }
    this.app.renderer.render({ container: this.root, target: this.mask, clear: true, clearColor: [0, 0, 0, 0] });
  }

  private setWalls(box: Box, d: [number, number]) {
    const segs: Segment[] = [];
    const hardTip: boolean[] = [];
    const rects: number[][] = [];
    for (let cy = box.y0; cy <= box.y1; cy++)
      for (let cx = box.x0; cx <= box.x1; cx++) {
        const chunk = this.chunks.get(chunkKey(cx, cy));
        if (!chunk) continue;
        for (const { a, b } of chunk.segs) this.splitAtRoofs(a, b, segs, hardTip);
        // Wall tops are above their own shadow: cut back out of the mask.
        for (const [y, xa, xb] of chunk.solid) rects.push([xa * TILE_SIZE, y * TILE_SIZE, (xb - xa) * TILE_SIZE, TILE_SIZE]);
      }
    this.wallTops.clear();
    for (const [x, y, w, h] of rects) this.wallTops.rect(x, y, w, h).fill(0x000000);
    setDirectional(this.wallShadows, segs, d[0] * TILE_SIZE, d[1] * TILE_SIZE, SPREAD, TIP, hardTip);
  }

  /**
   * Pushes a wall segment (tiles, on grid lines) as px runs, split where it starts or stops being a
   * covered area's outline: those runs end hard, where the roof's shadow takes over.
   */
  private splitAtRoofs(a: [number, number], b: [number, number], segs: Segment[], hardTip: boolean[]) {
    const horizontal = a[1] === b[1];
    const [from, to] = horizontal ? [Math.min(a[0], b[0]), Math.max(a[0], b[0])] : [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const line = horizontal ? a[1] : a[0];
    const onRoof = (k: number) =>
      horizontal
        ? coveredAt(this.mirror, k, line - 1) !== coveredAt(this.mirror, k, line)
        : coveredAt(this.mirror, line - 1, k) !== coveredAt(this.mirror, line, k);
    const push = (s: number, e: number, hard: boolean) => {
      segs.push(horizontal ? [s * TILE_SIZE, line * TILE_SIZE, e * TILE_SIZE, line * TILE_SIZE] : [line * TILE_SIZE, s * TILE_SIZE, line * TILE_SIZE, e * TILE_SIZE]);
      hardTip.push(hard);
    };
    // Non-integer ends (thin cut-offs) are pushed whole.
    if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(line)) return push(from, to, false);
    let start = from;
    let flag = onRoof(from);
    for (let k = from + 1; k <= to; k++) {
      const f = k < to ? onRoof(k) : !flag;
      if (f !== flag) {
        push(start, k, flag);
        start = k;
        flag = f;
      }
    }
  }

  /**
   * A roof at wall height shades its area pushed by `d` (tiles), hard, with a soft outer band as wide as
   * a wall shadow's penumbra at that length. Walls under its edge end hard right where it starts.
   */
  private setRoofs(d: [number, number]) {
    const { runs, edges, corners } = coveredShape(this.mirror);
    const [dx, dy] = [d[0] * TILE_SIZE, d[1] * TILE_SIZE];
    const [hx, hy] = [dx, dy];
    this.roofFill.clear();
    this.roofTops.clear();
    for (const [x, y, w] of runs) {
      this.roofFill.rect(x * TILE_SIZE + hx, y * TILE_SIZE + hy, w * TILE_SIZE, TILE_SIZE).fill(0xff0000);
      this.roofTops.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill(0x00ff00);
    }
    const segs: Segment[] = edges.map(([ax, ay, bx, by]) => [ax * TILE_SIZE, ay * TILE_SIZE, bx * TILE_SIZE, by * TILE_SIZE]);
    setBands(this.roofBands, segs, corners.map(([x, y, sx, sy]) => [x * TILE_SIZE, y * TILE_SIZE, sx, sy]), hx, hy, Math.max(SPREAD * Math.hypot(dx, dy), 1));
  }

  private setProps(occluders: SunOccluder[], d: [number, number]) {
    const segs: Segment[] = [];
    this.propTops.clear();
    for (const { points } of occluders) {
      points.forEach((p, i) => {
        const q = points[(i + 1) % points.length];
        segs.push([p[0] * TILE_SIZE, p[1] * TILE_SIZE, q[0] * TILE_SIZE, q[1] * TILE_SIZE]);
      });
      const poly = points.flatMap(([x, y]) => [x * TILE_SIZE, y * TILE_SIZE]);
      this.propTops.poly(poly).fill(0x000000);
    }
    setDirectional(this.propShadows, segs, d[0] * TILE_SIZE, d[1] * TILE_SIZE, SPREAD, TIP);
  }

  /** One parallelogram per segment (tiles), pushed by `d` (tiles); a pixel wider all round, the shader trims it. */
  private missing(b: Box): Box | null {
    let box: Box | null = null;
    for (let cy = b.y0; cy <= b.y1; cy++)
      for (let cx = b.x0; cx <= b.x1; cx++) {
        if (this.chunks.has(chunkKey(cx, cy))) continue;
        box = box ? { x0: Math.min(box.x0, cx), y0: Math.min(box.y0, cy), x1: Math.max(box.x1, cx), y1: Math.max(box.y1, cy) } : { x0: cx, y0: cy, x1: cx, y1: cy };
      }
    return box;
  }

  private async fetch(b: Box) {
    if (this.fetching) return;
    this.fetching = true;
    const version = this.version;
    try {
      const chunks = await api.sunShadows([b.x0, b.y0], [b.x1, b.y1]);
      if (version !== this.version) return; // tiles changed meanwhile: fetch again next frame
      const empty: SunShadows = { segs: [], solid: [] };
      for (let cy = b.y0; cy <= b.y1; cy++) for (let cx = b.x0; cx <= b.x1; cx++) this.chunks.set(chunkKey(cx, cy), empty);
      for (const [[cx, cy], s] of chunks) this.chunks.set(chunkKey(cx, cy), s);
      this.version++; // shadows drawn without these casters are rebuilt
    } catch (err) {
      console.warn("sun shadows unavailable:", err);
    } finally {
      this.fetching = false;
    }
  }
}
