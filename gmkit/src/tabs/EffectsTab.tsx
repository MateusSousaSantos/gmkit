import { useEffect, useRef, useState } from "react";
import type { MapMirror } from "../map/mirror";
import type { EffectRecipe, LibraryEntry, LibraryId, ObjParticles, ObjectDraft, ObjectId } from "../map/types";
import { ObjectInspector, useLibrary } from "./ObjectInspector";
import { useImageUrl } from "./PropsTab";

interface Props {
  mirror: MapMirror;
  /** An effect card was grabbed: it follows the pointer until dropped on the map. */
  onStartPlace(draft: ObjectDraft): void;
  /** A bare light or effect to show the options of; a prop's open in a window (ObjectWindow). */
  selected: ObjectId | null;
  onSelect(id: ObjectId | null): void;
  run(p: Promise<unknown>): void;
}

/** A new particles part for effect `id`, with the preset's default radius and density. */
export const particlesFor = (id: LibraryId, recipe: EffectRecipe): ObjParticles => ({
  effect: id,
  offset: [0, 0],
  radius: recipe.radius,
  density: recipe.density,
  tint: null,
  on: true,
});

/** A bare effect: an object with only a particles part (design/particles.md). */
const effectDraft = (id: LibraryId, recipe: EffectRecipe): ObjectDraft => ({
  name: null,
  rotation: 0,
  scale: 1,
  hidden: false,
  sprite: null,
  light: null,
  particles: particlesFor(id, recipe),
  point: null,
  blocks_light: false,
});

/** Effect presets from the library, in library id order. */
export const effectEntries = (library: Record<LibraryId, LibraryEntry>) =>
  Object.entries(library).filter((e): e is [LibraryId, LibraryEntry & { effect: EffectRecipe }] => e[1].kind === "Effect" && !!e[1].effect);

/**
 * Effects tab (design/particles.md): preset cards by tag, each with a small looping preview, dragged
 * onto the map to place a bare effect on the selected layer; and the selected bare effect's (or light's) inspector.
 */
export function EffectsTab({ mirror, onStartPlace, selected, onSelect, run }: Props) {
  const library = useLibrary();
  const effects = effectEntries(library);
  return (
    <section className="effects">
      <h2>Effects</h2>
      {selected !== null && <ObjectInspector key={selected} mirror={mirror} id={selected} onSelect={onSelect} run={run} />}
      {effects.length === 0 && <p className="note">No effects in the library: add them to library/effects/effects.json.</p>}
      {Object.entries(Object.groupBy(effects, ([, e]) => e.tag || "other")).map(([tag, list]) => (
        <div key={tag}>
          <span className="tag">{tag}</span>
          <div className="prop-cards">
            {list!.map(([id, e]) => (
              <div
                key={id}
                className="prop-card"
                title={`${e.name}: drag onto the map to place it on the selected layer`}
                onPointerDown={(ev) => {
                  if (ev.button !== 0) return;
                  ev.preventDefault(); // no text selection while dragging
                  onStartPlace(effectDraft(id, e.effect));
                }}
              >
                <EffectPreview id={id} recipe={e.effect} />
                <span className="name">{e.name}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

const PREVIEW_PX = 64;

/**
 * A tiny looping run of the recipe on a 64 px canvas (one canvas pixel = one art pixel, so 2 tiles
 * across): particles as colored squares the size of the sprite. Only a hint of the real effect.
 */
export function EffectPreview({ id, recipe }: { id: LibraryId; recipe: EffectRecipe }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const url = useImageUrl(id);
  // The sprite's frame width, art px: how big a particle is drawn.
  const [spritePx, setSpritePx] = useState(2);
  useEffect(() => {
    if (!url) return;
    const img = new Image();
    img.onload = () => setSpritePx(Math.max(1, img.width / recipe.frames));
    img.src = url;
  }, [url, recipe.frames]);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    const ramp = recipe.colors.map((c) => {
      const h = c.slice(1);
      return [0, 2, 4, 6].map((i) => (i < h.length ? parseInt(h.slice(i, i + 2), 16) : 255));
    });
    const rand = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);
    // Area effects fill the card; point effects come from its middle (lower for rising ones).
    const radius = recipe.radius > 0 ? 24 : 0;
    const [cx, cy] = [PREVIEW_PX / 2, recipe.radius > 0 ? PREVIEW_PX / 2 : recipe.gravity < 0 || recipe.dir < 0 ? 48 : 20];
    const rate = recipe.rate * (radius ? Math.PI * 0.6 : 1) * (recipe.radius > 0 ? 2 : 1);
    type P = { x: number; y: number; vx: number; vy: number; age: number; life: number; phase: number };
    let specks: P[] = [];
    let carry = 0;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      carry += rate * dt;
      while (carry >= 1) {
        carry--;
        for (let b = 0; b < recipe.burst && specks.length < 60; b++) {
          const d = Math.sqrt(Math.random()) * radius;
          const t = Math.random() * Math.PI * 2;
          const dir = ((recipe.dir + (Math.random() - 0.5) * recipe.spread) * Math.PI) / 180;
          const v = rand(recipe.speed) * 32;
          specks.push({ x: cx + Math.cos(t) * d, y: cy + Math.sin(t) * d, vx: Math.cos(dir) * v, vy: Math.sin(dir) * v, age: 0, life: rand(recipe.life), phase: Math.random() * 6.3 });
        }
      }
      frame = requestAnimationFrame(tick);
      // Hidden tabs stay mounted: don't simulate what nobody sees.
      if (!g.canvas.offsetParent) return;
      specks = specks.filter((s) => (s.age += dt) < s.life);
      g.clearRect(0, 0, PREVIEW_PX, PREVIEW_PX);
      for (const s of specks) {
        if (recipe.motion === "wander") {
          const a = (Math.random() - 0.5) * 6 * dt;
          [s.vx, s.vy] = [s.vx * Math.cos(a) - s.vy * Math.sin(a), s.vx * Math.sin(a) + s.vy * Math.cos(a)];
        }
        s.vx *= 1 - recipe.drag * dt;
        s.vy = s.vy * (1 - recipe.drag * dt) + recipe.gravity * 32 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const k = s.age / s.life;
        const c = ramp[Math.min(ramp.length - 1, Math.round(k * (ramp.length - 1)))];
        let alpha = c[3] / 255;
        if (recipe.flicker) alpha *= 1 - recipe.flicker * (1 - (0.5 + 0.5 * Math.sin(s.age * 3 + s.phase)) ** 2);
        const size = Math.max(1, Math.round(spritePx * recipe.size[0] * (1 + (recipe.grow - 1) * k)));
        const sway = recipe.motion === "sway" ? Math.sin(s.age * 2.5 + s.phase) * 8 : 0;
        g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
        const [x, y] = [Math.round(s.x + sway), Math.round(s.y)];
        if (size < 4) g.fillRect(x - Math.floor(size / 2), y - Math.floor(size / 2), size, size);
        else {
          // Puffs and mist are round.
          g.beginPath();
          g.arc(x, y, size / 2, 0, Math.PI * 2);
          g.fill();
        }
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [recipe, spritePx]);
  return <canvas ref={ref} className={recipe.glow ? "thumb effect-preview glow" : "thumb effect-preview"} width={PREVIEW_PX} height={PREVIEW_PX} />;
}
