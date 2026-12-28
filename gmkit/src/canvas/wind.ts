// The map's wind (design/weather.md) as painted plants feel it: gusts in long fronts that cross the
// map, the same for grass (design/grass.md) and trees (design/trees.md).
import { UniformGroup } from "pixi.js";
import type { MapSettings } from "../map/types";

/** Longest frame step, seconds: after a stall the wind doesn't jump. */
const MAX_DT = 0.1;

/** Uniforms of `Wind.group`, and the gust strength (0–1) at a world px point. */
export const windGlsl = /* glsl */ `
uniform float uTime;
uniform float uWind;         // 0-1
uniform vec2 uDir;           // unit vector the wind blows to
uniform vec2 uTravel;        // how far the gusts have moved, px
uniform float uStill;        // 1 = no motion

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

float gustAt(vec2 p) {
  // Long fronts across the wind, plus smaller ones inside them.
  vec2 g = p - uTravel;
  vec2 r = vec2(dot(g, uDir), dot(g, vec2(-uDir.y, uDir.x)));
  return smoothstep(0.35, 0.8, 0.7 * noise(r / vec2(90.0, 210.0)) + 0.3 * noise(r / 38.0));
}
`;

export class Wind {
  /** Shared by every plant shader. */
  readonly group = new UniformGroup({
    uTime: { value: 0, type: "f32" },
    uWind: { value: 0, type: "f32" },
    uDir: { value: new Float32Array([1, 0]), type: "vec2<f32>" },
    uTravel: { value: new Float32Array(2), type: "vec2<f32>" },
    uStill: { value: 0, type: "f32" },
  });

  /** Effects toggle (Shift+F): off stands every plant still. */
  setMoving(on: boolean) {
    this.group.uniforms.uStill = on ? 0 : 1;
  }

  /** Moves the wind on by `dt` seconds. */
  update({ weather: { wind, wind_dir } }: MapSettings, dt: number) {
    const u = this.group.uniforms;
    const a = (wind_dir * Math.PI) / 180;
    u.uDir[0] = Math.sin(a);
    u.uDir[1] = -Math.cos(a);
    dt = Math.min(dt, MAX_DT);
    u.uTime += dt;
    u.uWind = wind;
    for (const i of [0, 1]) u.uTravel[i] += u.uDir[i] * (20 + 130 * wind) * dt;
  }
}
