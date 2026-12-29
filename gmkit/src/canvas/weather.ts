// Map-wide rain, snow, fog and storm flashes (design/weather.md). Drawn into a screen-sized texture:
// fog, then rain or snow, then covered cells without a shown roof are erased. A screen quad then
// draws that texture with its color multiplied by the light that falls on weather (lighting.ts), so it
// is dark at night and glints under lamps.
import {
  Container,
  Geometry,
  Graphics,
  Mesh,
  MeshGeometry,
  Particle,
  ParticleContainer,
  Rectangle,
  RenderTexture,
  Shader,
  Texture,
  UniformGroup,
} from "pixi.js";
import type { Application } from "pixi.js";
import type { MapMirror } from "../map/mirror";
import { areaShape, weatherOver } from "./areas";
import { TILE_SIZE } from "./dualgrid";
import { windVelocity } from "./particles";

/** Drops (rain) or flakes (snow) per visible tile at full amount, and the most at once. */
const RAIN_PER_TILE = 1.2;
const SNOW_PER_TILE = 0.8;
const MAX_PRECIP = 2500;
/** Seconds a raindrop's splash ring lasts. */
const SPLASH = 0.18;
/** Seconds between lightning flashes, random in range. */
const FLASH_GAP: [number, number] = [8, 20];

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

/** Weather texture, its color times the light on weather (`uUseLight` 0: unlit). Premultiplied. */
const composeVertex = /* glsl */ `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}
`;
const composeFragment = /* glsl */ `
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uWeather;
uniform sampler2D uLight;
uniform float uUseLight;
void main(void) {
  vec4 w = texture(uWeather, vUV);
  vec3 light = mix(vec3(1.0), texture(uLight, vUV).rgb, uUseLight);
  finalColor = vec4(w.rgb * light, w.a);
}
`;

/** Bayer dithering and value noise, shared by the weather fog and the fog barrier (barrier.ts). */
export const NOISE_GLSL = /* glsl */ `
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer8(vec2 a) { return (bayer2(a * 0.25) * 0.25 + bayer2(a * 0.5)) * 0.25 + bayer2(a); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}
`;

/** Drifting value-noise fog, quantized to 4 levels and Bayer-dithered on art pixels. */
const fogFragment = /* glsl */ `
precision highp float;
out vec4 finalColor;
uniform vec4 uFragToWorld;
uniform vec2 uDrift;
uniform float uFog;
uniform float uTime;

${NOISE_GLSL}

void main(void) {
  vec2 world = floor(gl_FragCoord.xy * uFragToWorld.xy + uFragToWorld.zw);
  // Two layers drifting at different speeds so the fog churns as it moves.
  vec2 p = (world - uDrift) / 256.0;
  float n = fbm(p) * 0.65 + fbm(p * 1.7 + uDrift / 900.0 + uTime * 0.02) * 0.35;
  float a = clamp(uFog * (0.35 + 1.1 * n) - 0.05, 0.0, 0.9);
  // Zoomed out the pattern can't be sampled evenly: use its average (design/lighting.md "Look").
  float level = uFragToWorld.x < 1.01 ? floor(a * 4.0 + bayer8(world)) / 4.0 : a;
  finalColor = vec4(vec3(0.82, 0.85, 0.88) * level, level);
}
`;

interface Drop {
  p: Particle;
  x: number;
  y: number;
  age: number;
  life: number;
  phase: number;
  /** Rain: landed and showing its splash ring. */
  splash: boolean;
}

/** One small sheet drawn in code: rain streak, splash ring, two snowflakes. */
function precipSheet() {
  const c = document.createElement("canvas");
  [c.width, c.height] = [16, 8];
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.globalAlpha = 0.5;
  g.fillRect(0, 0, 1, 2);
  g.globalAlpha = 0.85;
  g.fillRect(0, 2, 1, 6); // streak, brighter at the bottom
  g.globalAlpha = 0.7;
  for (const [x, y] of [
    [3, 2],
    [4, 2],
    [5, 2],
    [2, 3],
    [6, 3],
    [3, 4],
    [4, 4],
    [5, 4],
  ])
    g.fillRect(x, y, 1, 1); // splash ring
  g.globalAlpha = 1;
  g.fillRect(10, 3, 2, 2); // flake
  g.fillRect(14, 2, 1, 3);
  g.fillRect(13, 3, 3, 1); // flake, plus shape
  const source = Texture.from(c).source;
  source.scaleMode = "nearest";
  const cut = (x: number, y: number, w: number, h: number) =>
    new Texture({ source, frame: new Rectangle(x, y, w, h) });
  return {
    streak: cut(0, 0, 1, 8),
    ring: cut(2, 2, 5, 3),
    flakes: [cut(10, 3, 2, 2), cut(13, 2, 3, 3)],
  };
}

export class WeatherPass {
  /** Goes into the world container above the roofs; a quad covering the screen. */
  readonly sprite: Mesh<MeshGeometry, Shader>;
  private texture = RenderTexture.create({ width: 1, height: 1 });
  private root = new Container();
  /** Carries the camera transform. */
  private inner = new Container();
  private precip = new ParticleContainer({
    dynamicProperties: {
      position: true,
      rotation: true,
      vertex: true,
      color: true,
      uvs: true,
    },
  });
  private drops: Drop[] = [];
  /** Covered cells without a shown roof: weather is erased there. */
  private eraser = new Graphics();
  private eraserKey = "";
  private fog: Mesh<Geometry, Shader>;
  private view = new UniformGroup({
    uFragToWorld: { value: new Float32Array(4), type: "vec4<f32>" },
    uDrift: { value: new Float32Array(2), type: "vec2<f32>" },
    uFog: { value: 0, type: "f32" },
    uTime: { value: 0, type: "f32" },
  });
  private compose = new UniformGroup({ uUseLight: { value: 0, type: "f32" } });
  private sheet = precipSheet();
  private drift: [number, number] = [0, 0];
  private enabled = true;
  private nextFlash = 0;
  private flashAt = -10;

  constructor(
    private app: Application,
    private mirror: MapMirror,
  ) {
    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: new Float32Array(8), format: "float32x2" },
      },
      indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    const shader = Shader.from({
      gl: { vertex, fragment: fogFragment, name: "fog" },
      resources: { view: this.view },
    });
    this.fog = new Mesh({ geometry, shader });
    this.eraser.blendMode = "erase";
    this.inner.addChild(this.precip, this.eraser);
    this.root.addChild(this.fog, this.inner);
    const quad = new MeshGeometry({
      positions: new Float32Array(8),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    const composeShader = Shader.from({
      gl: {
        vertex: composeVertex,
        fragment: composeFragment,
        name: "weather-compose",
      },
      resources: {
        uWeather: this.texture.source,
        uLight: this.texture.source,
        compose: this.compose,
      },
    });
    this.sprite = new Mesh({ geometry: quad, shader: composeShader });
    this.sprite.visible = false;
  }

  destroy() {
    this.root.destroy({ children: true });
    this.texture.destroy(true);
    this.sheet.streak.source.destroy();
  }

  /** Effects toggle (Shift+F): off hides weather and stops the storm. */
  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.clearDrops();
  }

  private clearDrops() {
    this.drops = [];
    this.precip.particleChildren = [];
    this.precip.update();
  }

  /** Whether there is weather to draw. */
  get active() {
    const w = this.mirror.settings.weather;
    return this.enabled && ((w.precip !== "None" && w.amount > 0) || w.fog > 0);
  }

  /**
   * Renders the weather for the current camera. `roofsShown`: roofs are drawn over closed areas;
   * `lightTexture`: the light that falls on weather, or null when lighting is off. Returns the storm flash
   * strength (0–1) for the light pass.
   */
  update(
    world: Container,
    dt: number,
    time: number,
    roofsShown: boolean,
    lightTexture: Texture | null,
  ): number {
    const w = this.mirror.settings.weather;
    const rain = w.precip === "Rain";
    const active = this.active;
    this.sprite.visible = active;
    if (!active) {
      if (this.drops.length) this.clearDrops();
      return 0;
    }
    dt = Math.min(dt, 0.1);
    const { width, height } = this.app.screen;
    const resolution = this.app.renderer.resolution;
    const t = this.texture;
    if (
      t.width !== width ||
      t.height !== height ||
      t.source.resolution !== resolution
    )
      t.resize(width, height, resolution);
    const s = world.scale.x;
    this.inner.position.copyFrom(world.position);
    this.inner.scale.copyFrom(world.scale);
    const view = {
      x0: -world.x / s,
      y0: -world.y / s,
      x1: (width - world.x) / s,
      y1: (height - world.y) / s,
    };
    // The output quad covers the screen, in world px since it sits in the world container.
    this.sprite.geometry.positions = new Float32Array([
      view.x0,
      view.y0,
      view.x1,
      view.y0,
      view.x1,
      view.y1,
      view.x0,
      view.y1,
    ]);

    const wind = windVelocity(this.mirror);
    this.drift[0] += wind[0] * 0.6 * dt;
    this.drift[1] += wind[1] * 0.6 * dt;
    const f = this.view.uniforms.uFragToWorld;
    f[0] = f[1] = 1 / (resolution * s);
    f[2] = view.x0;
    f[3] = view.y0;
    this.view.uniforms.uDrift[0] = this.drift[0];
    this.view.uniforms.uDrift[1] = this.drift[1];
    this.view.uniforms.uFog = w.fog;
    this.view.uniforms.uTime = time;
    this.fog.visible = w.fog > 0;
    this.fog.geometry.getBuffer("aPosition").data = new Float32Array([
      0,
      0,
      width,
      0,
      width,
      height,
      0,
      height,
    ]);

    this.stepPrecip(w.precip, w.amount, view, wind, dt);
    this.drawEraser(roofsShown, view);
    this.compose.uniforms.uUseLight = lightTexture ? 1 : 0;
    const lightSource = (lightTexture ?? this.texture).source;
    if (this.sprite.shader!.resources.uLight !== lightSource)
      this.sprite.shader!.resources.uLight = lightSource;
    this.app.renderer.render({
      container: this.root,
      target: this.texture,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });
    return rain && w.storm ? this.flash(time) : 0;
  }

  /** Lightning: every 8–20 s, two quick bright pulses. */
  private flash(time: number) {
    if (time >= this.nextFlash) {
      this.flashAt = time;
      this.nextFlash =
        time + FLASH_GAP[0] + Math.random() * (FLASH_GAP[1] - FLASH_GAP[0]);
    }
    const t = time - this.flashAt;
    const pulse = (at: number, len: number) =>
      t >= at && t < at + len ? 1 - (t - at) / len : 0;
    return Math.max(pulse(0, 0.12) * 0.8, pulse(0.2, 0.35));
  }

  private stepPrecip(
    kind: "None" | "Rain" | "Snow",
    amount: number,
    view: { x0: number; y0: number; x1: number; y1: number },
    wind: [number, number],
    dt: number,
  ) {
    const tiles =
      ((view.x1 - view.x0) * (view.y1 - view.y0)) / (TILE_SIZE * TILE_SIZE);
    const per =
      kind === "Rain" ? RAIN_PER_TILE : kind === "Snow" ? SNOW_PER_TILE : 0;
    const want = Math.min(MAX_PRECIP, Math.round(tiles * per * amount));
    const rain = kind === "Rain";
    // Falling speed in world px/s: rain fast and slanted by wind, snow slow and swaying.
    const fall = (rain ? 14 + 8 * amount : 1.2 + 1.5 * amount) * TILE_SIZE;
    const [vx, vy] = rain
      ? [wind[0] * 2.5, fall + wind[1] * 2.5]
      : [wind[0] * 1.3, fall + wind[1] * 1.3];
    const angle = Math.atan2(vx, vy);
    const margin = 2 * TILE_SIZE;
    const spawn = (d: Drop) => {
      d.x = view.x0 - margin + Math.random() * (view.x1 - view.x0 + 2 * margin);
      d.y = view.y0 - margin + Math.random() * (view.y1 - view.y0 + 2 * margin);
      d.age = 0;
      d.life = rain ? 0.25 + Math.random() * 0.35 : 3 + Math.random() * 4;
      d.splash = false;
      d.p.texture = rain
        ? this.sheet.streak
        : this.sheet.flakes[Math.random() < 0.7 ? 0 : 1];
    };
    while (this.drops.length > want) this.drops.pop();
    let changed = false;
    while (this.drops.length < want) {
      const d: Drop = {
        p: new Particle({
          texture: this.sheet.streak,
          anchorX: 0.5,
          anchorY: 1,
        }),
        x: 0,
        y: 0,
        age: 0,
        life: 1,
        phase: Math.random() * 6.3,
        splash: false,
      };
      spawn(d);
      // Start part way through life so a fresh shower isn't in step.
      d.age = Math.random() * d.life;
      this.drops.push(d);
      changed = true;
    }
    for (const d of this.drops) {
      d.age += dt;
      if (d.splash) {
        if (d.age >= SPLASH) spawn(d);
      } else if (d.age >= d.life) {
        if (rain) {
          d.splash = true;
          d.age = 0;
          d.p.texture = this.sheet.ring;
        } else spawn(d);
      } else {
        d.x += vx * dt;
        d.y += vy * dt;
      }
      const p = d.p;
      if (d.splash) {
        const k = d.age / SPLASH;
        p.anchorY = 0.5;
        p.rotation = 0;
        p.scaleX = p.scaleY = 0.6 + k * 0.8;
        p.alpha = 0.6 * (1 - k);
      } else if (rain) {
        p.anchorY = 1;
        p.rotation = -angle;
        p.scaleX = 1;
        p.scaleY = 1 + amount;
        p.alpha = 0.55;
      } else {
        const k = d.age / d.life;
        p.anchorY = 0.5;
        p.rotation = 0;
        p.scaleX = p.scaleY = 1;
        // Fade in and out so flakes don't pop.
        p.alpha = Math.min(1, k * 5, (1 - k) * 5) * 0.9;
      }
      const sway =
        rain || d.splash ? 0 : Math.sin(d.age * 2 + d.phase) * TILE_SIZE * 0.3;
      p.x = Math.round(d.x + sway);
      p.y = Math.round(d.y);
    }
    if (changed || this.precip.particleChildren.length !== this.drops.length) {
      this.precip.particleChildren = this.drops.map((d) => d.p);
      this.precip.update();
    }
  }

  /** Covered cells where the roof is not drawn (roofs off, no roof, or open) keep weather out, unless
   * the area lets weather in. */
  private drawEraser(
    roofsShown: boolean,
    view: { x0: number; y0: number; x1: number; y1: number },
  ) {
    const t = TILE_SIZE;
    const [x0, y0, x1, y1] = [
      view.x0 / t - 1,
      view.y0 / t - 1,
      view.x1 / t + 1,
      view.y1 / t + 1,
    ].map(Math.floor);
    const key = `${this.mirror.shapeVersion},${roofsShown},${x0},${y0},${x1},${y1}`;
    if (key === this.eraserKey) return;
    this.eraserKey = key;
    const g = this.eraser.clear();
    const h = t / 2;
    for (const [hx, hy, w, a] of areaShape(this.mirror).runs) {
      if (hy < 2 * y0 || hy > 2 * y1 + 1 || hx + w < 2 * x0 || hx > 2 * x1 + 1)
        continue;
      if (weatherOver(this.mirror, a, roofsShown) === "none")
        g.rect(hx * h, hy * h, w * h, h);
    }
    g.fill({ color: 0xffffff });
  }
}
