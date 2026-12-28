// World-space noise tint for terrain layers: breaks up large areas of one
// repeated tile. See design/tile-variety.md.

import { Filter, GlProgram } from "pixi.js";
import type { Container } from "pixi.js";

/** Pass the vertex position on as a screen position (CSS px). */
const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vScreen;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void) {
  // With a single filter and no filtered ancestor, uOutputFrame.xy is the
  // filter area's top-left in screen space, so this is the screen position.
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  vScreen = position;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

const fragment = /* glsl */ `
precision highp float; // world pixel coordinates outgrow mediump
in vec2 vTextureCoord;
in vec2 vScreen;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec3 uCamera;    // world container x, y, scale
uniform float uStrength; // 0..1
uniform float uPixelScale; // screen pixels per art pixel
uniform vec2 uSeed;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Ordered dither threshold in (0, 1); arithmetic form so it also compiles as GLSL ES 1.
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x / 2.0 + a.y * a.y * 0.75);
}

float bayer4(vec2 px) {
  return bayer2(0.5 * px) * 0.25 + bayer2(px) + 0.5 / 16.0;
}

void main(void) {
  vec4 color = texture(uTexture, vTextureCoord);
  // One value per art pixel (1 world px = 1 source pixel), anchored to the map.
  vec2 px = floor((vScreen - uCamera.xy) / uCamera.z);
  vec2 p = px + uSeed;

  // ~10-tile patches plus ~3-tile detail; stretch the sum (it clusters at 0.5).
  float n = 0.65 * valueNoise(p / 320.0) + 0.35 * valueNoise(p / 96.0);
  float v = clamp((n - 0.5) * 2.5 + 0.5, 0.0, 1.0);
  // 4 brightness steps, dithered: reads as pixel-art shading, not a blur.
  // Zoomed out the pattern can't be sampled evenly: use its average (design/lighting.md "Look").
  float level = uPixelScale < 0.99 ? v : clamp(floor(v * 3.0 + bayer4(px)), 0.0, 3.0) / 3.0;
  float shade = (level * 2.0 - 1.0) * uStrength;

  // Scaling r, g, b equally changes only HSV value: hue and saturation stay as painted.
  finalColor = vec4(color.rgb * (1.0 + 0.10 * shade), color.a); // premultiplied: scaling rgb keeps alpha valid
}
`;

let program: GlProgram | undefined;

/**
 * Noise tint for one terrain layer container. Must be the container's only
 * filter, with no filtered ancestor (see the vertex shader).
 */
export class VariationFilter extends Filter {
  constructor(seed: number) {
    program ??= GlProgram.from({ vertex, fragment, name: "terrain-variation" });
    super({
      glProgram: program,
      resolution: "inherit",
      resources: {
        variation: {
          uCamera: { value: new Float32Array([0, 0, 1]), type: "vec3<f32>" },
          uStrength: { value: 1, type: "f32" },
          uPixelScale: { value: 1, type: "f32" },
          uSeed: { value: new Float32Array(2), type: "vec2<f32>" },
        },
      },
    });
    this.seed = seed;
  }

  private get uniforms() {
    return this.resources.variation.uniforms;
  }

  set seed(seed: number) {
    // Offset into the noise field; kept small so float precision holds.
    this.uniforms.uSeed[0] = seed % 4096;
    this.uniforms.uSeed[1] = Math.floor(seed / 4096) % 4096;
  }

  set strength(s: number) {
    this.uniforms.uStrength = s;
  }

  /** Call when the camera moves. `resolution`: screen pixels per CSS px. */
  setCamera(world: Container, resolution: number) {
    const cam = this.uniforms.uCamera as Float32Array;
    cam[0] = world.x;
    cam[1] = world.y;
    cam[2] = world.scale.x;
    this.uniforms.uPixelScale = world.scale.x * resolution;
  }
}
