// Fog barrier (design/fog-barrier.md): solid fog over every cell outside the playable area. The CPU
// writes each visible cell's distance to the playable area into a small texture, one texel per cell;
// the shader turns distance plus drifting noise into dithered fog.
import { BufferImageSource, Mesh, MeshGeometry, Shader, UniformGroup } from "pixi.js";
import type { Application, Container } from "pixi.js";
import type { MapMirror } from "../map/mirror";
import { TILE_SIZE } from "./dualgrid";
import { windVelocity } from "./particles";
import { NOISE_GLSL } from "./weather";

/** Distances are measured up to this many tiles; the fog is solid well before. */
const REACH = 5;
/** The distance texture covers whole blocks of this many cells, so panning rarely rebuilds it. */
const BLOCK = 16;
/** Outline of the playable area while it is painted, screen px: the same at every zoom. */
const OUTLINE_PX = 2;
/** Fog opacity while the playable area is being painted. */
const SEE_THROUGH = 0.55;

const vertex = /* glsl */ `
precision highp float;
in vec2 aPosition;
out vec2 vWorld;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vWorld = aPosition;
}
`;

const fragment = /* glsl */ `
precision highp float;
in vec2 vWorld;
out vec4 finalColor;
uniform sampler2D uDistance;
uniform vec4 uCells; // first cell of the distance texture, its size in cells
uniform vec2 uDrift;
uniform vec3 uFogColor;
uniform float uOpacity;
uniform float uOutline; // width in world px, 0 = none
uniform float uZoom;
${NOISE_GLSL}
bool playable(vec2 cell) { return texture(uDistance, (cell + 0.5 - uCells.xy) / uCells.zw).r < 0.01; }
/** Inside a playable cell, within the outline's width of a side it shares with a fogged one. */
bool onBorder() {
  vec2 cell = floor(vWorld / ${TILE_SIZE}.0);
  vec2 at = vWorld - cell * ${TILE_SIZE}.0;
  if (!playable(cell)) return false;
  float far = ${TILE_SIZE}.0 - uOutline;
  return (at.x < uOutline && !playable(cell - vec2(1, 0))) || (at.x >= far && !playable(cell + vec2(1, 0)))
    || (at.y < uOutline && !playable(cell - vec2(0, 1))) || (at.y >= far && !playable(cell + vec2(0, 1)));
}
void main(void) {
  vec2 world = floor(vWorld);
  if (uOutline > 0.0 && onBorder()) { finalColor = vec4(0.8); return; }
  float d = texture(uDistance, ((world + 0.5) / ${TILE_SIZE}.0 - uCells.xy) / uCells.zw).r * ${REACH + 1}.0 - 0.5;
  // Between cell centers a playable cell's corner reads up to 0.36: fog starts past that, so it never covers one.
  float t = d - 0.36;
  if (t <= 0.0) discard;
  vec2 p = (world - uDrift) / 160.0;
  float n = fbm(p) * 0.6 + fbm(p * 2.1 - uDrift / 500.0) * 0.4;
  float a = max(t / 1.8 + (n - 0.5) * 1.6 * smoothstep(0.0, 0.8, t), smoothstep(1.6, 2.4, t));
  // Zoomed out, art pixels are smaller than the screen's and dithering would turn into a weave.
  float dither = uZoom < 0.99 ? 0.5 : bayer8(world);
  a = min(floor(clamp(a, 0.0, 1.0) * 5.0 + dither) / 5.0, 1.0);
  // Faint darker and lighter wisps, so solid fog still reads as fog.
  float tone = 1.0 + (floor(clamp((n - 0.3) * 2.5, 0.0, 1.0) * 3.0 + dither) / 3.0 - 0.5) * 0.3;
  a *= uOpacity;
  finalColor = vec4(min(uFogColor * tone, 1.0) * a, a);
}
`;

export class BarrierPass {
  /** Goes into the world container; a quad covering the screen. */
  readonly sprite: Mesh<MeshGeometry, Shader>;
  private distance = new BufferImageSource({ resource: new Uint8Array(4), width: 1, height: 1, format: "rgba8unorm", scaleMode: "linear", alphaMode: "no-premultiply-alpha" });
  private uniforms = new UniformGroup({
    uCells: { value: new Float32Array(4), type: "vec4<f32>" },
    uDrift: { value: new Float32Array(2), type: "vec2<f32>" },
    uFogColor: { value: new Float32Array(3), type: "vec3<f32>" },
    uOpacity: { value: 1, type: "f32" },
    uOutline: { value: 0, type: "f32" },
    uZoom: { value: 1, type: "f32" },
  });
  private built = "";
  private shown = true;
  private painting = false;
  private moving = true;

  constructor(
    private app: Application,
    private mirror: MapMirror,
  ) {
    const geometry = new MeshGeometry({ positions: new Float32Array(8), uvs: new Float32Array(8), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) });
    const shader = Shader.from({ gl: { vertex, fragment, name: "fog-barrier" }, resources: { uDistance: this.distance, barrier: this.uniforms } });
    this.sprite = new Mesh({ geometry, shader });
    this.sprite.visible = false;
  }

  destroy() {
    this.distance.destroy();
  }

  /** `painting`: see-through, with the playable area outlined. */
  setShown(on: boolean, painting: boolean) {
    this.shown = on;
    this.uniforms.uniforms.uOpacity = painting ? SEE_THROUGH : 1;
    this.painting = painting;
  }

  /** Effects toggle (Shift+F): off stops the drift; the fog stays, it is a limit and not an effect. */
  setMoving(on: boolean) {
    this.moving = on;
  }

  /** Follows the camera, and rebuilds the distances when the playable area or the visible blocks changed. */
  update(world: Container, dt: number) {
    this.sprite.visible = this.shown && this.mirror.playChunks.size > 0;
    if (!this.sprite.visible) return;
    const s = world.scale.x;
    const [x0, y0] = [-world.x / s, -world.y / s];
    const [x1, y1] = [x0 + this.app.screen.width / s, y0 + this.app.screen.height / s];
    this.sprite.geometry.positions = new Float32Array([x0, y0, x1, y0, x1, y1, x0, y1]);

    const u = this.uniforms.uniforms;
    u.uOutline = this.painting ? OUTLINE_PX / s : 0;
    u.uZoom = s * this.app.renderer.resolution;
    if (this.moving) {
      const wind = windVelocity(this.mirror);
      u.uDrift[0] += wind[0] * 0.25 * Math.min(dt, 0.1);
      u.uDrift[1] += wind[1] * 0.25 * Math.min(dt, 0.1);
    }
    const c = this.mirror.settings.barrier_color;
    u.uFogColor.set([((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]);

    // One spare cell on each side, so interpolation never meets the texture's edge.
    const first = (v: number) => Math.floor((v / TILE_SIZE - 1) / BLOCK) * BLOCK;
    const size = (from: number, v: number) => Math.ceil((v / TILE_SIZE + 1 - from) / BLOCK) * BLOCK;
    const [cx, cy] = [first(x0), first(y0)];
    const [w, h] = [size(cx, x1), size(cy, y1)];
    const key = `${cx},${cy},${w},${h},${this.mirror.playVersion}`;
    if (key === this.built) return;
    this.built = key;
    u.uCells.set([cx, cy, w, h]);
    const pixels = distances(this.mirror, cx, cy, w, h);
    this.distance.resource = pixels;
    this.distance.resize(w, h);
    this.distance.update();
  }
}

/**
 * RGBA pixels, red = distance from a cell's center to the nearest playable cell's, 0 to REACH + 1 tiles as
 * 0–255. The shader takes half a tile off, which puts 0 on the border between the two.
 */
function distances(mirror: MapMirror, cx: number, cy: number, w: number, h: number) {
  // Cells just off the window count too.
  const [W, H] = [w + 2 * REACH, h + 2 * REACH];
  const far = REACH + 1;
  const row = new Uint8Array(W * H).fill(far);
  for (const [px, py] of mirror.playCells()) {
    const [x, y] = [px - cx + REACH, py - cy + REACH];
    if (x >= 0 && x < W && y >= 0 && y < H) row[y * W + x] = 0;
  }
  // Distance along the row, by a sweep each way.
  for (let y = 0; y < H; y++) {
    let d = far;
    for (let x = 0; x < W; x++) row[y * W + x] = d = Math.min(row[y * W + x], d + 1);
    d = far;
    for (let x = W - 1; x >= 0; x--) row[y * W + x] = d = Math.min(row[y * W + x], d + 1);
  }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = (y + REACH) * W + x + REACH;
      let best = far * far;
      for (let dy = -REACH; dy <= REACH; dy++) best = Math.min(best, row[at + dy * W] ** 2 + dy * dy);
      out[(y * w + x) * 4] = Math.round((Math.sqrt(best) / far) * 255);
    }
  return out;
}
