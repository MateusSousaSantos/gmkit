// Placed particle effects (design/particles.md): one emitter per object with a particles part,
// simulated on the CPU and drawn with one ParticleContainer each. Lit effects sit in their layer
// above its props; glow effects sit above the light pass, unlit and additive.
import { Container, Particle, ParticleContainer, Rectangle, Texture } from "pixi.js";
import type { EffectRecipe, LayerId, MapObject, ObjectId, ObjParticles } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { objectPoint } from "../map/mirror";
import { TILE_SIZE } from "./dualgrid";
import type { PropTextures } from "./props";

/** Most live particles over all emitters; past it every emitter spawns less, evenly. */
const BUDGET = 4000;
/** Emitters this far outside the view (tiles, past their radius) sleep. */
const MARGIN = 2;
/** Longest frame step simulated, seconds: after a stall the effect doesn't jump. */
const MAX_DT = 0.1;
/** Stands for the layer of tokens' effects. */
export const TOKENS: LayerId = -1;
/** Hidden (GM-only) objects' effects are see-through in the editor. */
const HIDDEN_ALPHA = 0.5;
/** Tiles per second the strongest wind pushes a particle with `wind` 1 (design/weather.md). */
export const WIND_SPEED = 3;

interface Speck {
  p: Particle;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  spin: number;
  phase: number;
}

interface Emitter {
  container: ParticleContainer;
  layer: LayerId;
  effect: string;
  specks: Speck[];
  /** Fraction of a spawn carried to the next frame. */
  carry: number;
  awake: boolean;
}

/** A recipe with its colors parsed and its sprite's frames cut. */
interface Prepared {
  recipe: EffectRecipe;
  ramp: [number, number, number, number][];
  frames: Texture[];
}

/** `#rrggbb` or `#rrggbbaa` → [r, g, b, a] in 0–1. */
function parseColor(c: string): [number, number, number, number] {
  const h = c.slice(1);
  const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1];
}

const rand = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);

/** Wind as a velocity in world px per second, from the map's weather. */
export function windVelocity(m: MapMirror): [number, number] {
  const { wind, wind_dir } = m.settings.weather;
  const a = (wind_dir * Math.PI) / 180;
  const v = wind * WIND_SPEED * TILE_SIZE;
  return [Math.sin(a) * v, -Math.cos(a) * v];
}

export class ParticlePass {
  /** Glow effects of every layer; MapView puts it above the light pass, below roofs. */
  readonly glow = new Container();
  private emitters = new Map<ObjectId, Emitter>();
  private prepared = new Map<string, Prepared>();
  private enabled = true;
  /** Spawn share given to every emitter, lowered while over budget. */
  private share = 1;
  /** An effect being dragged in from the Effects tab, shown like a placed one. */
  ghost: MapObject | null = null;

  /** Effects carried by tokens, as objects (design/tokens.md); their layer is `TOKENS`. MapView fills it. */
  tokens: MapObject[] = [];

  constructor(
    private mirror: MapMirror,
    private textures: PropTextures,
  ) {}

  destroy() {
    for (const e of this.emitters.values()) e.container.destroy();
    this.emitters.clear();
    this.glow.destroy();
  }

  /** Effects toggle (Shift+F): off clears every particle and stops simulating. */
  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.clear();
  }

  get isEnabled() {
    return this.enabled;
  }

  private clear() {
    for (const e of this.emitters.values()) e.container.destroy();
    this.emitters.clear();
  }

  /** The effect's recipe, ramp and frames once its sprite has loaded; null until then. */
  private prepare(id: string): Prepared | null {
    const done = this.prepared.get(id);
    if (done) return done;
    const recipe = this.textures.entry(id)?.effect;
    const sheet = recipe && this.textures.ready(id);
    if (!recipe || !sheet) return null;
    const fw = Math.floor(sheet.width / recipe.frames);
    const frames = Array.from({ length: recipe.frames }, (_, i) => new Texture({ source: sheet.source, frame: new Rectangle(i * fw, 0, fw, sheet.height) }));
    const p = { recipe, ramp: recipe.colors.map(parseColor), frames };
    this.prepared.set(id, p);
    return p;
  }

  /**
   * Advances every emitter. `view`: visible tiles; `layerFx`: a layer's particle container
   * (null when the layer is hidden); `dt` seconds since the last frame.
   */
  update(dt: number, view: { x0: number; y0: number; x1: number; y1: number }, layerFx: (id: LayerId) => Container | null) {
    if (!this.enabled) return;
    dt = Math.min(dt, MAX_DT);
    const wind = windVelocity(this.mirror);
    const seen = new Set<ObjectId>();
    let live = 0;
    const objects: [LayerId, MapObject][] = this.mirror.layers.flatMap((l) => l.objects.map((o): [LayerId, MapObject] => [l.id, o]));
    for (const o of this.tokens) objects.push([TOKENS, o]);
    const ghostLayer = this.mirror.layers[0]?.id;
    if (this.ghost?.particles && ghostLayer !== undefined) objects.push([ghostLayer, { ...this.ghost, id: -1 }]);
    for (const [layer, o] of objects) {
      const part = o.particles;
      const parent = o.id === -1 ? this.glow : layerFx(layer);
      if (!part || !part.on || !parent) continue;
      const fx = this.prepare(part.effect);
      if (!fx) continue;
      const [cx, cy] = objectPoint(o, part.offset);
      const r = part.radius + MARGIN;
      const inView = cx + r >= view.x0 && cx - r <= view.x1 + 1 && cy + r >= view.y0 && cy - r <= view.y1 + 1;
      let e = this.emitters.get(o.id);
      if (e && (e.effect !== part.effect || e.layer !== layer)) {
        e.container.destroy();
        this.emitters.delete(o.id);
        e = undefined;
      }
      if (!inView) {
        if (e) {
          e.container.destroy();
          this.emitters.delete(o.id);
        }
        continue;
      }
      seen.add(o.id);
      if (!e) {
        const container = new ParticleContainer({ dynamicProperties: { position: true, rotation: true, vertex: true, color: true, uvs: fx.recipe.frames > 1 } });
        if (fx.recipe.glow) container.blendMode = "add";
        e = { container, layer, effect: part.effect, specks: [], carry: 0, awake: false };
        this.emitters.set(o.id, e);
      }
      const target = fx.recipe.glow && o.id !== -1 ? this.glow : parent;
      if (e.container.parent !== target) target.addChild(e.container);
      e.container.alpha = o.hidden ? HIDDEN_ALPHA : 1;
      if (!e.awake) {
        // Entering the view: run one life span so smoke doesn't start from nothing.
        e.awake = true;
        const step = 0.1;
        for (let t = 0; t < fx.recipe.life[1]; t += step) this.step(e, fx, part, cx, cy, step, wind);
      }
      this.step(e, fx, part, cx, cy, dt, wind);
      this.draw(e, fx, part);
      live += e.specks.length;
    }
    for (const [id, e] of this.emitters)
      if (!seen.has(id)) {
        e.container.destroy();
        this.emitters.delete(id);
      }
    // Ease toward the share that keeps the total under budget.
    const want = live > BUDGET ? (this.share * BUDGET) / live : Math.min(1, this.share * 1.05);
    this.share += (want - this.share) * 0.2;
  }

  private step(e: Emitter, fx: Prepared, part: ObjParticles, cx: number, cy: number, dt: number, wind: [number, number]) {
    const r = fx.recipe;
    const area = part.radius > 0 ? Math.max(1, Math.PI * part.radius * part.radius) : 1;
    e.carry += r.rate * part.density * area * this.share * dt;
    while (e.carry >= 1) {
      e.carry -= 1;
      for (let b = 0; b < r.burst && e.specks.length < r.cap; b++) e.specks.push(this.spawn(fx, part, cx, cy));
    }
    const drag = Math.max(0, 1 - r.drag * dt);
    const g = r.gravity * TILE_SIZE * dt;
    const [wx, wy] = [wind[0] * r.wind * dt, wind[1] * r.wind * dt];
    let n = 0;
    for (const s of e.specks) {
      s.age += dt;
      if (s.age >= s.life) {
        s.p.alpha = 0;
        continue;
      }
      if (r.motion === "wander") {
        // Turn a little at random, keeping speed.
        const turn = (Math.random() - 0.5) * 6 * dt;
        const [c, si] = [Math.cos(turn), Math.sin(turn)];
        [s.vx, s.vy] = [s.vx * c - s.vy * si, s.vx * si + s.vy * c];
      }
      s.vx *= drag;
      s.vy = s.vy * drag + g;
      s.x += s.vx * dt + wx;
      s.y += s.vy * dt + wy;
      e.specks[n++] = s;
    }
    if (n !== e.specks.length) e.specks.length = n;
  }

  private spawn(fx: Prepared, part: ObjParticles, cx: number, cy: number): Speck {
    const r = fx.recipe;
    // Uniform over the disc.
    const d = Math.sqrt(Math.random()) * part.radius * TILE_SIZE;
    const t = Math.random() * Math.PI * 2;
    const dir = ((r.dir + (Math.random() - 0.5) * r.spread) * Math.PI) / 180;
    const v = rand(r.speed) * TILE_SIZE;
    const frame = fx.frames[Math.floor(Math.random() * fx.frames.length)];
    const p = new Particle({ texture: frame, anchorX: 0.5, anchorY: 0.5, alpha: 0 });
    return {
      p,
      x: cx * TILE_SIZE + Math.cos(t) * d,
      y: cy * TILE_SIZE + Math.sin(t) * d,
      vx: Math.cos(dir) * v,
      vy: Math.sin(dir) * v,
      age: 0,
      life: rand(r.life),
      size: rand(r.size),
      spin: (Math.random() < 0.5 ? -1 : 1) * r.spin * (0.5 + Math.random() * 0.5),
      phase: Math.random() * Math.PI * 2,
    };
  }

  /** Copies the specks into the container: color over life, size, spin, sway, flicker. */
  private draw(e: Emitter, fx: Prepared, part: ObjParticles) {
    const r = fx.recipe;
    const tint = r.tintable && part.tint !== null ? part.tint : null;
    const tr = tint === null ? 0 : ((tint >> 16) & 255) / 255;
    const tg = tint === null ? 0 : ((tint >> 8) & 255) / 255;
    const tb = tint === null ? 0 : (tint & 255) / 255;
    const last = fx.ramp.length - 1;
    for (const s of e.specks) {
      const k = s.age / s.life;
      const f = k * last;
      const i = Math.min(last, Math.floor(f));
      const a = fx.ramp[i];
      const b = fx.ramp[Math.min(last, i + 1)];
      const u = f - i;
      let [cr, cg, cb] = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
      let alpha = a[3] + (b[3] - a[3]) * u;
      if (tint !== null) {
        // Keep the ramp's brightness, take the tint's hue.
        const l = Math.max(cr, cg, cb);
        [cr, cg, cb] = [tr * l, tg * l, tb * l];
      }
      if (r.flicker > 0) {
        const w = 0.5 + 0.5 * Math.sin(s.age * 3 + s.phase);
        alpha *= 1 - r.flicker * (1 - w * w);
      }
      const sway = r.motion === "sway" ? Math.sin(s.age * 2.5 + s.phase) * TILE_SIZE * 0.25 : 0;
      const scale = s.size * (1 + (r.grow - 1) * k);
      const p = s.p;
      // Whole art pixels, like every sprite.
      p.x = Math.round(s.x + sway);
      p.y = Math.round(s.y);
      p.scaleX = p.scaleY = scale;
      p.rotation = (s.spin * s.age * Math.PI) / 180;
      p.tint = (Math.round(cr * 255) << 16) | (Math.round(cg * 255) << 8) | Math.round(cb * 255);
      p.alpha = alpha;
    }
    const c = e.container;
    if (c.particleChildren.length !== e.specks.length || c.particleChildren.some((p, i) => p !== e.specks[i].p)) {
      c.particleChildren = e.specks.map((s) => s.p);
      c.update();
    }
  }
}
