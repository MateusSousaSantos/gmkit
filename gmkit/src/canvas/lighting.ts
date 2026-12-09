// Light pass: banded radial lights, shadowed by Rust's light edges, rendered into
// a screen-sized texture that multiplies over the map layers. See design/lighting.md.

import { Container, Geometry, Graphics, Mesh, RenderTexture, Shader, Sprite } from "pixi.js";
import type { Application } from "pixi.js";
import { CHUNK_SIZE, chunkKey } from "../map/types";
import type { Light, LightId, Seg } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { api } from "../map/api";
import { TILE_SIZE } from "./dualgrid";
import { drawAreaAmbient, hasIndoorAmbient } from "./areas";

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vPos;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vPos = aPosition;
}
`;

/** Full light inside `uBright`, then 3 bands (60, 40, 20 %) out to `uDim`. World px. */
const fragment = /* glsl */ `
precision highp float;
in vec2 vPos;
out vec4 finalColor;

uniform vec2 uCenter;
uniform float uBright;
uniform float uDim;
uniform vec3 uLightColor;
uniform float uIntensity;

void main(void) {
  // Measured from the art pixel's center so band edges follow the pixel grid.
  float d = distance(floor(vPos) + 0.5, uCenter);
  float level = d <= uBright ? 1.0 : d >= uDim ? 0.0 : 0.2 * ceil(3.0 * (uDim - d) / max(uDim - uBright, 0.001));
  // Alpha 0: additive blending leaves the target's alpha at 1.
  finalColor = vec4(uLightColor * level * uIntensity, 0.0);
}
`;

const EPS = 1e-4;

/**
 * Points (tile units, flat x,y pairs, sorted by angle) of the area lit from (cx, cy) within the
 * square of half-size `r`, given the segments that stop light. Rays go to every segment end.
 */
export function visibility(cx: number, cy: number, r: number, segs: Seg[]): number[] {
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
  for (const t of angles) {
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let best = Infinity;
    for (const [ax, ay, bx, by] of walls) {
      const ex = bx - ax;
      const ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const qx = ax - cx;
      const qy = ay - cy;
      const d = (qx * ey - qy * ex) / den;
      const u = (qx * dy - qy * dx) / den;
      if (d >= 0 && u >= -1e-9 && u <= 1 + 1e-9 && d < best) best = d;
    }
    if (best < Infinity) out.push(cx + dx * best, cy + dy * best);
  }
  return out;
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

interface LightMesh {
  mesh: Mesh<Geometry, Shader>;
  /** What the polygon was built from; rebuilt when it changes. */
  key: string;
}

/** Chunk range (inclusive) a light can reach. */
function reach(l: Light) {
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
  private meshes = new Map<LightId, LightMesh>();
  /** Areas with their own ambient, drawn over the cleared map ambient before lights add (design/areas.md). */
  private areaAmbient = new Graphics();
  private areasDirty = true;
  /** Light edges per chunk key; a chunk without an entry has not been fetched. */
  private edges = new Map<string, Seg[]>();
  /** Bumped when tiles or walls change; polygons built from an older version are rebuilt. */
  private version = 0;
  private fetching = false;
  private enabled = false;
  /** A light being dragged in from the panel, lit like a placed one. */
  ghost: Light | null = null;
  private unsubscribe: () => void;

  constructor(
    private app: Application,
    private mirror: MapMirror,
  ) {
    this.root.addChild(this.inner);
    this.inner.addChild(this.areaAmbient);
    this.sprite.texture = this.texture;
    this.sprite.blendMode = "multiply";
    this.sprite.visible = false;
    const stale = () => {
      this.edges.clear();
      this.version++;
    };
    // Rust's edges only change once a command lands there.
    const areas = () => void (this.areasDirty = true);
    this.unsubscribe = mirror.subscribe({ applied: stale, structure: stale, area: areas, areaCell: areas });
  }

  destroy() {
    this.unsubscribe();
    for (const { mesh } of this.meshes.values()) mesh.destroy();
    this.areaAmbient.destroy();
    this.texture.destroy(true);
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

    if (this.areasDirty) {
      this.areasDirty = false;
      drawAreaAmbient(this.areaAmbient, this.mirror);
    }
    this.syncMeshes(time);
    const a = ambient_level;
    const rgb = [(ambient >> 16) & 255, (ambient >> 8) & 255, ambient & 255].map((c) => (c / 255) * a);
    this.app.renderer.render({ container: this.root, target: this.texture, clear: true, clearColor: [...rgb, 1] });
  }

  private syncMeshes(time: number) {
    const placed = this.mirror.allLights().filter(({ layer }) => layer.visible).map(({ light }) => light);
    const lit = [...placed, ...(this.ghost ? [this.ghost] : [])].filter((l) => l.on && l.dim > 0);
    const ids = new Set(lit.map((l) => l.id));
    for (const [id, m] of this.meshes) {
      if (ids.has(id)) continue;
      m.mesh.destroy();
      this.meshes.delete(id);
    }
    const missing = this.missingChunks(lit);
    if (missing) void this.fetch(missing);
    for (const l of lit) {
      let m = this.meshes.get(l.id);
      if (!m) {
        m = { mesh: this.newMesh(), key: "" };
        this.meshes.set(l.id, m);
        this.inner.addChild(m.mesh);
      }
      const ready = !l.shadows || !missing || !this.overlaps(l, missing);
      const key = `${l.pos},${l.dim},${l.shadows},${this.version}`;
      if (ready && m.key !== key) {
        m.key = key;
        this.setPolygon(m.mesh, l);
      }
      const u = m.mesh.shader!.resources.light.uniforms;
      u.uCenter[0] = l.pos[0] * TILE_SIZE;
      u.uCenter[1] = l.pos[1] * TILE_SIZE;
      u.uBright = l.bright * TILE_SIZE;
      u.uDim = l.dim * TILE_SIZE;
      u.uLightColor[0] = ((l.color >> 16) & 255) / 255;
      u.uLightColor[1] = ((l.color >> 8) & 255) / 255;
      u.uLightColor[2] = (l.color & 255) / 255;
      u.uIntensity = intensity(l, time);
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
        light: {
          uCenter: { value: new Float32Array(2), type: "vec2<f32>" },
          uBright: { value: 0, type: "f32" },
          uDim: { value: 0, type: "f32" },
          uLightColor: { value: new Float32Array(3), type: "vec3<f32>" },
          uIntensity: { value: 1, type: "f32" },
        },
      },
    });
    const mesh = new Mesh({ geometry, shader });
    mesh.blendMode = "add";
    return mesh;
  }

  /** Triangle fan from the light over its visibility polygon (or its square, without shadows). */
  private setPolygon(mesh: Mesh<Geometry, Shader>, l: Light) {
    const [cx, cy] = l.pos;
    const r = l.dim + 0.5;
    const points = l.shadows ? visibility(cx, cy, r, this.segmentsFor(l)) : [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r];
    const n = points.length / 2;
    const positions = new Float32Array(2 + points.length);
    positions[0] = cx * TILE_SIZE;
    positions[1] = cy * TILE_SIZE;
    points.forEach((v, i) => (positions[2 + i] = v * TILE_SIZE));
    const indices = new Uint32Array(3 * n);
    for (let i = 0; i < n; i++) indices.set([0, 1 + i, 1 + ((i + 1) % n)], 3 * i);
    mesh.geometry.getBuffer("aPosition").data = positions;
    mesh.geometry.indexBuffer.data = indices;
  }

  private segmentsFor(l: Light) {
    const { x0, y0, x1, y1 } = reach(l);
    const segs: Seg[] = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) segs.push(...(this.edges.get(chunkKey(cx, cy)) ?? []));
    return segs;
  }

  /** Bounding range of the chunks shadowed lights need but that are not fetched, or null. */
  private missingChunks(lights: Light[]) {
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

  private overlaps(l: Light, b: { x0: number; y0: number; x1: number; y1: number }) {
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
