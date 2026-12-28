// One shadow model for every source (design/lighting.md, Shadows): each wall segment casts one
// shadow with a hard core and a smooth penumbra that starts at the wall and widens with distance.
// Drawn into a mask with max blending, so overlaps never darken twice. Mask channels: red = the floor,
// green = edge wall pixels, blue = pixels of blocking props (design/lighting.md, Shadows).

import { Geometry, Mesh, Shader } from "pixi.js";
import type { UniformGroup } from "pixi.js";
import { TILE_SIZE } from "./dualgrid";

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
 * Shared ending: `inA`/`inB` are the pixel's distances inside the shadow's two sides (px), `wA`/`wB` the
 * penumbra half-widths there. A free side (vSoft) fades over ±w; a side another wall continues is hard
 * and reaches `seam` px past its line, so joined walls cast one shadow without a seam.
 */
const sides = /* glsl */ `
  float a = vSoft.x > 0.5 ? clamp((inA + wA) / (2.0 * wA), 0.0, 1.0) : step(-seam, inA);
  float b = vSoft.y > 0.5 ? clamp((inB + wB) / (2.0 * wB), 0.0, 1.0) : step(-seam, inB);
`;

const header = /* glsl */ `
precision highp float;
in vec4 vLine;
in vec3 vSoft;
out vec4 finalColor;
uniform vec4 uFragToWorld;
`;

/** Directional source (the sun): the segment pushed by uD; penumbra `uSpread` per px behind the wall; tip fades over the last `uTip` of the length. */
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
  float wA = max(t * uSpread, 0.5);
  float wB = wA;
  // vSoft.z: a wall under a roof's edge ends hard, exactly where the roof's shadow starts.
  // Half a pixel past that line, measured square to the wall, or a slanted sun leaves lit specks along it.
  float square = abs(ab.x * uD.y - ab.y * uD.x) / (length(ab) * len);
  float tip = vSoft.z > 0.5 ? step(t, len + 0.5 / max(square, 0.25)) : clamp((len - t) / max(len * uTip, 1.0), 0.0, 1.0);
  float seam = 1.0;
${sides}
  float c = a * b * tip;
  if (c <= 0.0) discard;
  finalColor = vec4(uChannel * c, 1.0);
}
`;

/**
 * Point source (a light) at uLight with radius uSource: the wedge behind the segment. Each side's
 * penumbra grows along the ray past its end: distance behind the end ÷ distance from the light to it.
 * With uWallArt > 0 (wall pixels) a pixel is judged by the wall it belongs to, not by where it lies: by
 * the point beside it on that wall's grid line, on the light's side. A wall then never shades itself or
 * a wall it joins, and where two walls meet the lit one wins.
 */
const point = /* glsl */ `${header}
uniform vec3 uChannel;
uniform vec2 uLight;
uniform float uSource;
uniform float uWallArt;

float shade(vec2 p, float seam) {
  vec2 A = vLine.xy;
  vec2 B = A + vLine.zw;
  vec2 nw = normalize(vec2(-vLine.w, vLine.z));
  float sl = dot(uLight - A, nw);
  float sp = dot(p - A, nw);
  if (sl * sp >= 0.0) return 0.0;
  vec2 da = normalize(A - uLight);
  vec2 db = normalize(B - uLight);
  vec2 na = vec2(-da.y, da.x);
  vec2 nb = vec2(-db.y, db.x);
  float wA = max(uSource * dot(p - A, da) / max(distance(A, uLight), 1.0), 0.5);
  float wB = max(uSource * dot(p - B, db) / max(distance(B, uLight), 1.0), 0.5);
  float inA = dot(p - A, na) * sign(dot(B - A, na));
  float inB = dot(p - B, nb) * sign(dot(A - B, nb));
  // A side reaches past its line only behind the wall's end, not in front of it.
  if ((inA < 0.0 && dot(p - A, da) < -1.0) || (inB < 0.0 && dot(p - B, db) < -1.0)) return 0.0;
${sides}
  return a * b;
}

void main(void) {
  vec2 p = floor(gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw) + 0.5;
  float c;
  if (uWallArt > 0.0) {
    vec2 grid = floor(p / ${TILE_SIZE}.0 + 0.5) * ${TILE_SIZE}.0;
    vec2 off = abs(p - grid);
    vec2 on = grid + 0.5 * sign(uLight - grid);
    c = 1.0;
    if (off.x < uWallArt) c = min(c, shade(vec2(on.x, p.y), 0.01));
    if (off.y < uWallArt) c = min(c, shade(vec2(p.x, on.y), 0.01));
    if (min(off.x, off.y) >= uWallArt) c = shade(p, 0.01);
  } else {
    c = shade(p, 1.0);
  }
  if (c <= 0.0) discard;
  finalColor = vec4(uChannel * c, 1.0);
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
  /** Free unless another segment at (x, y) reaches toward (ox, oy), out across the shadow's side, or runs along it. */
  return (x: number, y: number, self: [number, number], ox: number, oy: number) =>
    !(ends.get(key(x, y)) ?? []).some(([qx, qy]) => !(qx === self[0] && qy === self[1]) && (qx - x) * ox + (qy - y) * oy > -1e-6);
}

/**
 * A mesh of segment shadows, all of one source; set its geometry with `setDirectional` or `setPoint`.
 * It writes the floor's and the props' channels or, with `channel` "walls", the one wall pixels read.
 */
export function shadowMesh(view: UniformGroup, kind: "directional" | "point", channel: "floor" | "walls" = "floor") {
  const uChannel = { value: new Float32Array(channel === "floor" ? [1, 0, 1] : [0, 1, 0]), type: "vec3<f32>" };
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
          uWallArt: { value: 0, type: "f32" },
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

/** Pushes one convex polygon and its per-vertex line + soft flags. */
function pushPolygon(out: { positions: number[]; lines: number[]; soft: number[]; indices: number[] }, corners: number[], line: number[], soft: [number, number, number]) {
  const n = out.positions.length / 2;
  out.positions.push(...corners);
  for (let k = 0; k < corners.length / 2; k++) {
    out.lines.push(...line);
    out.soft.push(...soft);
    if (k > 1) out.indices.push(n, n + k - 1, n + k);
  }
}

/** Clips a convex polygon (x, y, …) to the points p with (p − (x, y)) · (nx, ny) ≥ 0. */
function clip(poly: number[], x: number, y: number, nx: number, ny: number) {
  const out: number[] = [];
  const side = (i: number) => (poly[i] - x) * nx + (poly[i + 1] - y) * ny;
  for (let i = 0; i < poly.length; i += 2) {
    const j = (i + 2) % poly.length;
    const [a, b] = [side(i), side(j)];
    if (a >= 0) out.push(poly[i], poly[i + 1]);
    if (a >= 0 !== b >= 0) out.push(poly[i] + ((poly[j] - poly[i]) * a) / (a - b), poly[i + 1] + ((poly[j + 1] - poly[i + 1]) * a) / (a - b));
  }
  return out;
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
      // Widened across by the penumbra (sides stay parallel to the sun); the shader ends the tip.
      const m = spread * dl + 2;
      const [nx, ny] = [px * m, py * m];
      // Widening square to a slanted sun tilts the two ends off the wall's direction: reach past them, the shader cuts.
      const past = 2 + Math.min(dl, (m * Math.abs(ex * vx + ey * vy)) / Math.abs(ex * vy - ey * vx));
      const [tx, ty] = [vx * past, vy * past];
      const [bkx, bky] = [tx, ty];
      pushPolygon(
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
 * `wallArt`: for the mesh wall pixels read, how far wall art reaches from its grid line, px (design/lighting.md, Shadows).
 */
export function setPoint(mesh: Mesh<Geometry, Shader>, segs: Segment[], lx: number, ly: number, source: number, reach: number, wallArt = 0) {
  const u = mesh.shader!.resources.shadow.uniforms;
  u.uLight[0] = lx;
  u.uLight[1] = ly;
  u.uSource = source;
  u.uWallArt = wallArt;
  // Extra room around each shadow for pixels judged by a point beside them.
  const pad = wallArt + 2;
  const out = { positions: [] as number[], lines: [] as number[], soft: [] as number[], indices: [] as number[] };
  const free = endFinder(segs);
  for (const seg of segs) {
    const [ax, ay, bx, by] = seg;
    const [ex, ey] = [bx - ax, by - ay];
    const el = Math.hypot(ex, ey);
    if (el < 1e-3) continue;
    // Distance from the light to the wall's line; a wall through the light casts nothing.
    const side = (lx - ax) * -ey + (ly - ay) * ex;
    const hl = Math.abs(side) / el;
    if (hl < 1) continue;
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
    const soft: [number, number, number] = [free(ax, ay, [bx, by], oax, oay) ? 1 : 0, free(bx, by, [ax, ay], obx, oby) ? 1 : 0, 0];
    // What the reach holds behind the wall's line, then clipped to the wedge widened by each side's penumbra.
    const [ux, uy] = [ex / el, ey / el];
    const s = Math.sign((lx - ax) * -uy + (ly - ay) * ux);
    const [nx, ny] = [uy * s, -ux * s]; // away from the light
    if (hl >= reach) continue;
    const [fx, fy] = [lx + nx * (hl - pad), ly + ny * (hl - pad)];
    const [wx, wy, depth] = [ux * reach, uy * reach, reach - hl + pad];
    let poly = [fx - wx, fy - wy, fx + wx, fy + wy, fx + wx + nx * depth, fy + wy + ny * depth, fx - wx + nx * depth, fy - wy + ny * depth];
    for (const [x, y, dx, dy, ox, oy, free] of [
      [ax, ay, dax, day, oax, oay, soft[0]],
      [bx, by, dbx, dby, obx, oby, soft[1]],
    ]) {
      const k = free ? source / Math.max(Math.hypot(x - lx, y - ly), 1) : 0;
      const [tx, ty] = [dx + ox * k, dy + oy * k];
      // A penumbra wide enough to pass the wall's line covers everything behind it on this side.
      if (tx * nx + ty * ny <= 1e-6) continue;
      const [ix, iy] = [k * dx - ox, k * dy - oy]; // inward, square to the widened side
      poly = clip(poly, x + ox * pad, y + oy * pad, ix, iy);
    }
    if (poly.length >= 6) pushPolygon(out, poly, [ax, ay, ex, ey], soft);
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
    finalColor = vec4(r, 0.0, r, 1.0);
    return;
  }
  vec2 ab = vLine.zw;
  float l = length(ab);
  float d = dot(q, vec2(ab.y, -ab.x) / l);
  float s = dot(q, ab) / (l * l);
  if (s < 0.0 || s > 1.0 || d < 0.0) discard;
  float c = clamp(1.0 - d / uW, 0.0, 1.0);
  if (c <= 0.0) discard;
  finalColor = vec4(c, 0.0, c, 1.0);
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
    pushPolygon(out, [ax, ay, bx, by, bx + nx, by + ny, ax + nx, ay + ny], [ax, ay, ex, ey], [0, 0, 0]);
  }
  for (const [cx, cy, sx, sy] of corners) {
    const [x, y, r] = [cx + dx, cy + dy, w + 1];
    pushPolygon(out, [x, y, x + sx * r, y, x + sx * r, y + sy * r, x, y + sy * r], [x, y, 0, 0], [1, 0, 0]);
  }
  setGeometry(mesh, out.positions, out.lines, out.soft, out.indices);
}
