// One shadow model for every source (design/lighting.md, Shadows): each wall segment casts one
// shadow with a hard core and a smooth penumbra that starts at the wall and widens with distance.
// Drawn into a mask (red = how much is shaded) with max blending, so overlaps never darken twice.

import { Geometry, Mesh, Shader } from "pixi.js";
import type { UniformGroup } from "pixi.js";

/** A segment in world px: ax, ay, bx, by. */
export type Segment = [number, number, number, number];

const vertex = /* glsl */ `
in vec2 aPosition;
in vec4 aLine;
in vec3 aSoft;
out vec4 vLine;
out vec3 vSoft;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  vLine = aLine;
  vSoft = aSoft;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

/**
 * Shared ending: `inA`/`inB` are the pixel's distances inside the shadow's two sides (px), `w` the
 * penumbra half-width there. A free side (vSoft) fades over ±w; a side another wall continues is hard
 * and reaches a pixel past its line, so joined walls cast one shadow without a seam.
 */
const finish = /* glsl */ `
  float a = vSoft.x > 0.5 ? clamp((inA + w) / (2.0 * w), 0.0, 1.0) : step(-1.0, inA);
  float b = vSoft.y > 0.5 ? clamp((inB + w) / (2.0 * w), 0.0, 1.0) : step(-1.0, inB);
  float c = a * b * tip;
  if (c <= 0.0) discard;
  finalColor = vec4(uChannel * c, 1.0);
`;

const header = /* glsl */ `
precision highp float;
in vec4 vLine;
in vec3 vSoft;
out vec4 finalColor;
uniform vec4 uFragToWorld;
`;

/** Directional source (the sun): the segment pushed by uD; penumbra `uSpread` per px behind the wall; tip fades over `uTip` of the length. */
const directional = /* glsl */ `${header}
uniform vec3 uChannel;
uniform vec2 uD;
uniform float uSpread;
uniform float uTip;
void main(void) {
  vec2 vPos = gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw;
  vec2 q = floor(vPos) + 0.5 - vLine.xy;
  vec2 ab = vLine.zw;
  float len = length(uD);
  // Distance along the shadow from the wall line, px.
  float t = (ab.x * q.y - ab.y * q.x) / (ab.x * uD.y - ab.y * uD.x) * len;
  if (t < 0.0) discard;
  vec2 n = vec2(-uD.y, uD.x) / len;
  float u = dot(q, n);
  float e = dot(ab, n);
  float inA = e > 0.0 ? u : -u;
  float inB = e > 0.0 ? e - u : u - e;
  float w = max(t * uSpread, 0.5);
  // vSoft.z: a wall under a roof's edge ends hard, exactly where the roof's shadow starts.
  float wt = vSoft.z > 0.5 ? 0.5 : max(len * uTip, 0.5);
  float tip = vSoft.z > 0.5 ? step(t, len + 0.5) : clamp((len - t + wt) / (2.0 * wt), 0.0, 1.0);
${finish}
}
`;

/** Point source (a light) at uLight with radius uSource: the wedge behind the segment; penumbra grows as distance behind ÷ distance in front. */
const point = /* glsl */ `${header}
uniform vec3 uChannel;
uniform vec2 uLight;
uniform float uSource;
void main(void) {
  vec2 vPos = gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw;
  vec2 p = floor(vPos) + 0.5;
  vec2 A = vLine.xy;
  vec2 B = A + vLine.zw;
  vec2 nw = normalize(vec2(-vLine.w, vLine.z));
  float sl = dot(uLight - A, nw);
  float sp = dot(p - A, nw);
  if (sl * sp >= 0.0) discard;
  float w = max(uSource * abs(sp) / max(abs(sl), 1.0), 0.5);
  vec2 da = normalize(A - uLight);
  vec2 db = normalize(B - uLight);
  vec2 na = vec2(-da.y, da.x);
  vec2 nb = vec2(-db.y, db.x);
  float inA = dot(p - A, na) * sign(dot(B - A, na));
  float inB = dot(p - B, nb) * sign(dot(A - B, nb));
  float tip = 1.0;
${finish}
}
`;

/** For each segment end: whether its side of the shadow is free (soft) or continued by another wall (hard). */
function endFinder(segs: Segment[]) {
  const key = (x: number, y: number) => `${Math.round(x * 8)},${Math.round(y * 8)}`;
  const ends = new Map<string, [number, number][]>();
  const at = (x: number, y: number, other: [number, number]) => {
    const k = key(x, y);
    (ends.get(k) ?? ends.set(k, []).get(k)!).push(other);
  };
  for (const [ax, ay, bx, by] of segs) {
    at(ax, ay, [bx, by]);
    at(bx, by, [ax, ay]);
  }
  /** Free unless another segment at (x, y) reaches toward (ox, oy), out across the shadow's side. */
  return (x: number, y: number, self: [number, number], ox: number, oy: number) =>
    !(ends.get(key(x, y)) ?? []).some(([qx, qy]) => !(qx === self[0] && qy === self[1]) && (qx - x) * ox + (qy - y) * oy > 1e-6);
}

/**
 * A mesh of segment shadows, all of one source; set its geometry with `setDirectional` or `setPoint`.
 * It writes red (the floor's mask) or, with `channel` "walls", green (what wall pixels read).
 */
export function shadowMesh(view: UniformGroup, kind: "directional" | "point", channel: "floor" | "walls" = "floor") {
  const uChannel = { value: new Float32Array(channel === "floor" ? [1, 0, 0] : [0, 1, 0]), type: "vec3<f32>" };
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: new Float32Array(8), format: "float32x2" },
      aLine: { buffer: new Float32Array(16), format: "float32x4" },
      aSoft: { buffer: new Float32Array(12), format: "float32x3" },
    },
    indexBuffer: new Uint32Array(6),
  });
  const shadow =
    kind === "directional"
      ? {
          uChannel,
          uD: { value: new Float32Array(2), type: "vec2<f32>" },
          uSpread: { value: 0, type: "f32" },
          uTip: { value: 0, type: "f32" },
        }
      : {
          uChannel,
          uLight: { value: new Float32Array(2), type: "vec2<f32>" },
          uSource: { value: 0, type: "f32" },
        };
  const shader = Shader.from({
    gl: { vertex, fragment: kind === "directional" ? directional : point, name: `shadow-${kind}` },
    resources: { view, shadow },
  });
  const mesh = new Mesh({ geometry, shader });
  mesh.blendMode = "max";
  mesh.visible = false;
  return mesh;
}

function setGeometry(mesh: Mesh<Geometry, Shader>, positions: number[], lines: number[], soft: number[], indices: number[]) {
  mesh.visible = indices.length > 0;
  if (!mesh.visible) return;
  mesh.geometry.getBuffer("aPosition").data = new Float32Array(positions);
  mesh.geometry.getBuffer("aLine").data = new Float32Array(lines);
  mesh.geometry.getBuffer("aSoft").data = new Float32Array(soft);
  mesh.geometry.indexBuffer.data = new Uint32Array(indices);
}

/** Pushes one quad and its per-vertex line + soft flags. */
function pushQuad(out: { positions: number[]; lines: number[]; soft: number[]; indices: number[] }, corners: number[], line: number[], soft: [number, number, number]) {
  const n = out.positions.length / 2;
  out.positions.push(...corners);
  for (let k = 0; k < 4; k++) {
    out.lines.push(...line);
    out.soft.push(...soft);
  }
  out.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
}

/**
 * Sun shadows: every segment pushed by (dx, dy) px; `spread` px of penumbra per px behind the wall,
 * tip fade `tip` of the length. Segments flagged in `hardTip` end hard (walls under a roof's edge).
 */
export function setDirectional(mesh: Mesh<Geometry, Shader>, segs: Segment[], dx: number, dy: number, spread: number, tip: number, hardTip?: boolean[]) {
  const u = mesh.shader!.resources.shadow.uniforms;
  u.uD[0] = dx;
  u.uD[1] = dy;
  u.uSpread = spread;
  u.uTip = tip;
  const out = { positions: [] as number[], lines: [] as number[], soft: [] as number[], indices: [] as number[] };
  const dl = Math.hypot(dx, dy);
  if (dl > 1e-3) {
    const [vx, vy] = [dx / dl, dy / dl];
    const free = endFinder(segs);
    for (const [i, [ax, ay, bx, by]] of segs.entries()) {
      const [ex, ey] = [bx - ax, by - ay];
      const el = Math.hypot(ex, ey);
      if (el < 1e-3 || Math.abs(ex * dy - ey * dx) < 1e-3 * el * dl) continue; // parallel to the sun
      // Across the sun (n = (−vy, vx)), B lies on the positive side when e > 0.
      const e = Math.sign(-ex * vy + ey * vx) || 1;
      const [px, py] = [-vy * e, vx * e];
      const soft: [number, number, number] = [free(ax, ay, [bx, by], -px, -py) ? 1 : 0, free(bx, by, [ax, ay], px, py) ? 1 : 0, hardTip?.[i] ? 1 : 0];
      // Widened across by the penumbra (sides stay parallel to the sun), past the tip by its fade.
      const m = spread * dl + 2;
      const [nx, ny] = [px * m, py * m];
      const [tx, ty] = [vx * (tip * dl + 2), vy * (tip * dl + 2)];
      const [bkx, bky] = [vx * 2, vy * 2];
      pushQuad(
        out,
        [ax - nx - bkx, ay - ny - bky, bx + nx - bkx, by + ny - bky, bx + dx + nx + tx, by + dy + ny + ty, ax + dx - nx + tx, ay + dy - ny + ty],
        [ax, ay, ex, ey],
        soft,
      );
    }
  }
  setGeometry(mesh, out.positions, out.lines, out.soft, out.indices);
}

/**
 * A light's shadows: the wedge behind each segment, out to `reach` px from the light; `source` = the light's radius, px.
 * `lift` px pushes each segment away from the light and lengthens it as much at both ends: the shadow
 * then starts past the wall's own art (what wall pixels read, design/lighting.md, Shadows).
 */
export function setPoint(mesh: Mesh<Geometry, Shader>, segs: Segment[], lx: number, ly: number, source: number, reach: number, lift = 0) {
  const u = mesh.shader!.resources.shadow.uniforms;
  u.uLight[0] = lx;
  u.uLight[1] = ly;
  u.uSource = source;
  const out = { positions: [] as number[], lines: [] as number[], soft: [] as number[], indices: [] as number[] };
  const free = endFinder(segs);
  for (const seg of segs) {
    let [ax, ay, bx, by] = seg;
    let [ex, ey] = [bx - ax, by - ay];
    let el = Math.hypot(ex, ey);
    if (el < 1e-3) continue;
    // Distance from the light to the wall's line; a wall through the light casts nothing.
    const side = (lx - ax) * -ey + (ly - ay) * ex;
    let hl = Math.abs(side) / el;
    if (hl < 1) continue;
    // Ends are judged on the original segments, where joined walls meet.
    const [fa, fb] = [[ax, ay, bx, by], [bx, by, ax, ay]].map(([x, y, ox, oy]) => (sx: number, sy: number) => free(x, y, [ox, oy], sx, sy));
    if (lift > 0) {
      const [ux, uy] = [ex / el, ey / el];
      // The normal (−uy, ux) points to the light's side when side > 0.
      const s = side > 0 ? -lift : lift;
      [ax, ay, bx, by] = [ax - uy * s - ux * lift, ay + ux * s - uy * lift, bx - uy * s + ux * lift, by + ux * s + uy * lift];
      [ex, ey] = [bx - ax, by - ay];
      el = Math.hypot(ex, ey);
      hl += lift;
    }
    const ray = (x: number, y: number): [number, number] => {
      const d = Math.hypot(x - lx, y - ly);
      return [(x - lx) / d, (y - ly) / d];
    };
    const [dax, day] = ray(ax, ay);
    const [dbx, dby] = ray(bx, by);
    // Outward across each side: away from the other end.
    const sa = Math.sign(-day * ex + dax * ey) || 1;
    const [oax, oay] = [day * sa, -dax * sa];
    const sb = Math.sign(-dby * -ex + dbx * -ey) || 1;
    const [obx, oby] = [dby * sb, -dbx * sb];
    const soft: [number, number, number] = [fa(oax, oay) ? 1 : 0, fb(obx, oby) ? 1 : 0, 0];
    // Far corners past the reach, widened by the penumbra there.
    const far = reach * 1.5;
    const m = (source * far) / hl + 2;
    pushQuad(
      out,
      [
        ax - dax * 2 + oax * 2,
        ay - day * 2 + oay * 2,
        bx - dbx * 2 + obx * 2,
        by - dby * 2 + oby * 2,
        bx + dbx * far + obx * m,
        by + dby * far + oby * m,
        ax + dax * far + oax * m,
        ay + day * far + oay * m,
      ],
      [ax, ay, ex, ey],
      soft,
    );
  }
  setGeometry(mesh, out.positions, out.lines, out.soft, out.indices);
}

/**
 * Soft outer edge of a hard-filled shadow (a roof's): full at the line, fading to nothing `uW` px out on
 * its right-hand normal. vSoft.x = 1 marks an outer corner instead: fading with distance from vLine.xy.
 */
const band = /* glsl */ `${header}
uniform float uW;
void main(void) {
  vec2 vPos = gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw;
  vec2 q = floor(vPos) + 0.5 - vLine.xy;
  if (vSoft.x > 0.5) {
    float r = clamp(1.0 - length(q) / uW, 0.0, 1.0);
    if (r <= 0.0) discard;
    finalColor = vec4(r, 0.0, 0.0, 1.0);
    return;
  }
  vec2 ab = vLine.zw;
  float l = length(ab);
  float d = dot(q, vec2(ab.y, -ab.x) / l);
  float s = dot(q, ab) / (l * l);
  if (s < 0.0 || s > 1.0 || d < 0.0) discard;
  float c = clamp(1.0 - d / uW, 0.0, 1.0);
  if (c <= 0.0) discard;
  finalColor = vec4(c, 0.0, 0.0, 1.0);
}
`;

/** A mesh of soft bands along edges; set with `setBands`. */
export function bandMesh(view: UniformGroup) {
  const geometry = new Geometry({
    attributes: {
      aPosition: { buffer: new Float32Array(8), format: "float32x2" },
      aLine: { buffer: new Float32Array(16), format: "float32x4" },
      aSoft: { buffer: new Float32Array(12), format: "float32x3" },
    },
    indexBuffer: new Uint32Array(6),
  });
  const shader = Shader.from({
    gl: { vertex, fragment: band, name: "shadow-band" },
    resources: { view, shadow: { uW: { value: 1, type: "f32" } } },
  });
  const mesh = new Mesh({ geometry, shader });
  mesh.blendMode = "max";
  mesh.visible = false;
  return mesh;
}

/**
 * Bands `w` px wide outside each edge (px, outside on the right-hand normal (ab.y, −ab.x)), and a
 * rounded fade in the outer quadrant of each convex corner ([x, y, sx, sy]: the quadrant's signs), moved by (dx, dy).
 */
export function setBands(mesh: Mesh<Geometry, Shader>, segs: Segment[], corners: [number, number, number, number][], dx: number, dy: number, w: number) {
  mesh.shader!.resources.shadow.uniforms.uW = w;
  const out = { positions: [] as number[], lines: [] as number[], soft: [] as number[], indices: [] as number[] };
  for (const [sax, say, sbx, sby] of segs) {
    const [ax, ay, bx, by] = [sax + dx, say + dy, sbx + dx, sby + dy];
    const [ex, ey] = [bx - ax, by - ay];
    const l = Math.hypot(ex, ey);
    if (l < 1e-3) continue;
    const [nx, ny] = [(ey / l) * (w + 1), (-ex / l) * (w + 1)];
    pushQuad(out, [ax, ay, bx, by, bx + nx, by + ny, ax + nx, ay + ny], [ax, ay, ex, ey], [0, 0, 0]);
  }
  for (const [cx, cy, sx, sy] of corners) {
    const [x, y, r] = [cx + dx, cy + dy, w + 1];
    pushQuad(out, [x, y, x + sx * r, y, x + sx * r, y + sy * r, x, y + sy * r], [x, y, 0, 0], [1, 0, 0]);
  }
  setGeometry(mesh, out.positions, out.lines, out.soft, out.indices);
}
