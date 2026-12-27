// Painted grass (design/grass.md): one instanced mesh per layer and visible chunk, still tuft drawings
// bent by a shader that follows the map's wind. Zoomed far out a chunk is a still picture instead.
import { Buffer, BufferUsage, Container, Geometry, Mesh, Rectangle, RenderTexture, Shader, Sprite, Texture } from "pixi.js";
import type { Application } from "pixi.js";
import { api, libraryImage } from "../map/api";
import { SLOT_SIDE, tuftLook, tuftPhase, tuftX, tuftY } from "../map/grass";
import type { LayerMirror, MapMirror } from "../map/mirror";
import { CHUNK_SIZE, parseKey } from "../map/types";
import type { LayerId, LibraryId } from "../map/types";
import { TILE_SIZE } from "./dualgrid";

const CHUNK_PX = TILE_SIZE * CHUNK_SIZE;
/** One drawing is 32×32 with the tuft's base at (16, 29). */
const TUFT = 32;
/** Below this zoom a sway is under a screen pixel: chunks are drawn once, at this scale, and kept. */
const STILL_ZOOM = 0.25;
/** How far a tuft can reach outside its chunk, px. */
const REACH = TUFT;
/** Longest frame step, seconds: after a stall the wind doesn't jump. */
const MAX_DT = 0.1;

const vertex = /* glsl */ `#version 300 es
precision highp float;
in vec2 aPosition;           // quad corner in the drawing, wider than it so a bent tuft fits
in vec4 aTuft;               // base x, y (world px), sheet cell (row * 64 + drawing), phase 0-1
out vec2 vCell;
flat out vec2 vSheet;
flat out vec2 vBend;
flat out float vGlow;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform float uTime;
uniform float uWind;         // 0-1
uniform vec2 uDir;           // unit vector the wind blows to
uniform vec2 uTravel;        // how far the gusts have moved, px
uniform float uStill;        // 1 = upright

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main(void) {
  vCell = aPosition;
  vSheet = vec2(mod(aTuft.z, 64.0), floor(aTuft.z / 64.0));
  // Gusts: long fronts across the wind, plus smaller ones inside them.
  vec2 g = aTuft.xy - uTravel;
  vec2 r = vec2(dot(g, uDir), dot(g, vec2(-uDir.y, uDir.x)));
  float gust = smoothstep(0.35, 0.8, 0.7 * noise(r / vec2(90.0, 210.0)) + 0.3 * noise(r / 38.0));
  float idle = sin(uTime * 2.6 + aTuft.w * 6.2832) * (0.45 + 1.1 * uWind);
  float moving = 1.0 - uStill;
  vBend = uDir * (uWind * (1.5 + 7.0 * gust) + idle) * moving;
  vGlow = gust * smoothstep(0.0, 0.35, uWind) * moving;
  vec2 p = aTuft.xy - vec2(16.0, 29.0) + aPosition;
  gl_Position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(p, 1.0)).xy, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `#version 300 es
precision highp float;
in vec2 vCell;
flat in vec2 vSheet;
flat in vec2 vBend;
flat in float vGlow;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uColor;

void main(void) {
  vec2 p = floor(vCell);
  float up = 29.0 - p.y; // art rows above the base
  // Wind down the map shortens the tuft, up the map lengthens it.
  float row = up > 0.0 ? floor(up / (1.0 - clamp(vBend.y, -3.0, 8.0) * 0.055) + 0.5) : up;
  // Each row shifts by whole pixels, more toward the tip.
  float k = row / 14.0;
  float x = p.x - floor(vBend.x * k * k + 0.5);
  if (row > 29.0 || x < 0.0 || x > 31.0) discard;
  vec4 c = texelFetch(uTexture, ivec2(vSheet.x * 32.0 + x, vSheet.y * 32.0 + 29.0 - row), 0);
  if (c.a < 0.5) discard;
  // Bent tips catch the light, in 2 steps.
  float lit = floor(vGlow * 2.99) * step(3.0, row);
  // uColor: the layer's opacity, premultiplied.
  finalColor = vec4(min(c.rgb * (1.0 + 0.13 * lit), 1.0), 1.0) * uColor;
}
`;

interface ChunkView {
  view: Container;
  /** Drawn once for far zoom, or a live mesh. */
  still: boolean;
  destroy(): void;
}

interface LayerView {
  container: Container;
  chunks: Map<string, ChunkView>;
  /** Chunks painted since they were built. */
  dirty: Set<string>;
}

/** Every grass type's drawings, one row per type. */
interface Sheet {
  texture: Texture;
  rows: Map<LibraryId, { row: number; drawings: number }>;
}

/** Stand-in for a missing sheet: a few upright blades in the type's color. */
function drawPlaceholder(ctx: CanvasRenderingContext2D, y: number, color: number) {
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  for (let b = 0; b < 5; b++) ctx.fillRect(10 + b * 3, y + 22 - (b % 2) * 3, 1, 8 + (b % 2) * 3);
}

async function loadSheet(): Promise<Sheet> {
  const entries = Object.entries(await api.library()).filter(([, e]) => e.kind === "Grass");
  const images = await Promise.all(entries.map(([id]) => libraryImage(id).then(createImageBitmap).catch(() => null)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(TUFT, ...images.map((i) => i?.width ?? 0));
  canvas.height = Math.max(1, entries.length) * TUFT;
  const ctx = canvas.getContext("2d")!;
  const rows: Sheet["rows"] = new Map();
  entries.forEach(([id, entry], row) => {
    const image = images[row];
    if (image) ctx.drawImage(image, 0, row * TUFT);
    else drawPlaceholder(ctx, row * TUFT, entry.color ?? 0x808080);
    rows.set(id, { row, drawings: image ? Math.floor(image.width / TUFT) : 1 });
  });
  return { texture: Texture.from(canvas, true), rows };
}

export class GrassPass {
  private layers = new Map<LayerId, LayerView>();
  private sheet: Sheet | null = null;
  private shader: Shader | null = null;
  private quad = new Buffer({ data: new Float32Array([-16, 0, 48, 0, 48, 32, -16, 32]), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
  private index = new Buffer({ data: new Uint16Array([0, 1, 2, 0, 2, 3]), usage: BufferUsage.INDEX | BufferUsage.COPY_DST });
  private moving = true;
  private time = 0;
  private travel: [number, number] = [0, 0];
  private destroyed = false;

  /** `onReady`: the drawings loaded, so grass can be built. */
  constructor(
    private app: Application,
    private mirror: MapMirror,
    onReady: () => void,
  ) {
    void loadSheet().then((sheet) => {
      if (this.destroyed) return sheet.texture.destroy(true);
      this.sheet = sheet;
      this.shader = Shader.from({
        gl: { vertex, fragment, name: "grass" },
        resources: {
          uTexture: sheet.texture.source,
          grass: {
            uTime: { value: 0, type: "f32" },
            uWind: { value: 0, type: "f32" },
            uDir: { value: new Float32Array([1, 0]), type: "vec2<f32>" },
            uTravel: { value: new Float32Array(2), type: "vec2<f32>" },
            uStill: { value: 0, type: "f32" },
          },
        },
      });
      onReady();
    });
  }

  destroy() {
    this.destroyed = true;
    for (const id of [...this.layers.keys()]) this.removeLayer(id);
    this.shader?.destroy();
    this.quad.destroy();
    this.index.destroy();
    this.sheet?.texture.destroy(true);
  }

  /** The layer's grass, to put above its tiles. */
  container(id: LayerId): Container {
    let view = this.layers.get(id);
    if (!view) this.layers.set(id, (view = { container: new Container(), chunks: new Map(), dirty: new Set() }));
    return view.container;
  }

  removeLayer(id: LayerId) {
    const view = this.layers.get(id);
    if (!view) return;
    view.chunks.forEach((c) => c.destroy());
    view.container.destroy();
    this.layers.delete(id);
  }

  /** A slot in the chunk changed. */
  touch(id: LayerId, key: string) {
    this.layers.get(id)?.dirty.add(key);
  }

  /** The layer or its types may have been replaced. */
  touchAll(id: LayerId) {
    const view = this.layers.get(id);
    if (view) for (const key of view.chunks.keys()) view.dirty.add(key);
  }

  /** Effects toggle (Shift+F): off stands every tuft upright and still. */
  setMoving(on: boolean) {
    this.moving = on;
  }

  /** Moves the wind on by `dt` seconds. */
  update(dt: number) {
    if (!this.shader) return;
    const { wind, wind_dir } = this.mirror.settings.weather;
    const a = (wind_dir * Math.PI) / 180;
    const dir = [Math.sin(a), -Math.cos(a)];
    dt = Math.min(dt, MAX_DT);
    this.time += dt;
    this.travel = [this.travel[0] + dir[0] * (20 + 130 * wind) * dt, this.travel[1] + dir[1] * (20 + 130 * wind) * dt];
    const u = this.shader.resources.grass.uniforms;
    u.uTime = this.time;
    u.uWind = wind;
    u.uDir.set(dir);
    u.uTravel.set(this.travel);
    u.uStill = this.moving ? 0 : 1;
  }

  /** Builds the chunks in range that are new, painted or at the wrong detail for `zoom`, and drops the rest. */
  sync(inRange: (cx: number, cy: number) => boolean, zoom: number) {
    if (!this.sheet) return;
    const still = zoom < STILL_ZOOM;
    for (const layer of this.mirror.layers) {
      const view = this.layers.get(layer.id);
      if (!view) continue;
      for (const [key, chunk] of view.chunks) {
        const [cx, cy] = parseKey(key);
        if (inRange(cx, cy) && layer.grassChunks.has(key) && !view.dirty.has(key) && chunk.still === still) continue;
        chunk.destroy();
        view.chunks.delete(key);
      }
      view.dirty.clear();
      let added = false;
      for (const [key, slots] of layer.grassChunks) {
        const [cx, cy] = parseKey(key);
        if (view.chunks.has(key) || !inRange(cx, cy)) continue;
        const chunk = this.build(layer, slots, cx, cy, still);
        if (!chunk) continue;
        // Lower chunks stand in front, like lower tufts inside one.
        chunk.view.zIndex = cy;
        view.container.addChild(chunk.view);
        view.chunks.set(key, chunk);
        added = true;
      }
      if (added) view.container.sortChildren();
    }
  }

  private build(layer: LayerMirror, slots: Uint8Array, cx: number, cy: number, still: boolean): ChunkView | null {
    const rows = new Map(layer.grass_types.map((t) => [t.id, t.atlas ? this.sheet!.rows.get(t.atlas) : undefined]));
    const tufts: number[] = [];
    for (let y = 0; y < SLOT_SIDE; y++) {
      const line: [number, number, number, number][] = [];
      for (let x = 0; x < SLOT_SIDE; x++) {
        const look = rows.get(slots[y * SLOT_SIDE + x]);
        if (!look) continue;
        const [i, j] = [cx * SLOT_SIDE + x, cy * SLOT_SIDE + y];
        line.push([tuftX(i, j), tuftY(i, j), look.row * 64 + Math.floor(tuftLook(i, j) * look.drawings), tuftPhase(i, j)]);
      }
      // Tufts stay inside their slot row, so sorting each row sorts the chunk back to front.
      line.sort((a, b) => a[1] - b[1]);
      for (const t of line) tufts.push(...t);
    }
    if (!tufts.length) return null;

    const buffer = new Buffer({ data: new Float32Array(tufts), usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: this.quad, format: "float32x2" },
        aTuft: { buffer, format: "float32x4", instance: true },
      },
      indexBuffer: this.index,
      instanceCount: tufts.length / 4,
    });
    const mesh = new Mesh({ geometry, shader: this.shader! });
    const area = new Rectangle(cx * CHUNK_PX - REACH, cy * CHUNK_PX - REACH, CHUNK_PX + 2 * REACH, CHUNK_PX + 2 * REACH);
    // The geometry's own bounds are one quad; the noise tint's filter needs the real area.
    mesh.boundsArea = area;
    const free = () => {
      mesh.destroy();
      geometry.destroy();
      buffer.destroy();
    };
    if (!still) return { view: mesh, still, destroy: free };

    const texture = RenderTexture.create({ width: area.width * STILL_ZOOM, height: area.height * STILL_ZOOM });
    const root = new Container();
    const inner = root.addChild(new Container());
    inner.scale.set(STILL_ZOOM);
    inner.position.set(-area.x * STILL_ZOOM, -area.y * STILL_ZOOM);
    inner.addChild(mesh);
    const u = this.shader!.resources.grass.uniforms;
    const was = u.uStill;
    u.uStill = 1;
    this.app.renderer.render({ container: root, target: texture, clear: true, clearColor: [0, 0, 0, 0] });
    u.uStill = was;
    free();
    root.destroy({ children: true });
    const sprite = new Sprite(texture);
    sprite.position.set(area.x, area.y);
    sprite.scale.set(1 / STILL_ZOOM);
    return {
      view: sprite,
      still,
      destroy: () => {
        sprite.destroy();
        texture.destroy(true);
      },
    };
  }
}
