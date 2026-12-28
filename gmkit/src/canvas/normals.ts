// Normal buffer (design/normal-maps.md): the props of visible layers drawn again with their normal
// maps into a screen-sized texture that the light meshes read. Pixels without a prop, and props
// without a map, stay flat. Blue marks pixels of blocking props, which read their own shadow channel.

import { Container, Geometry, Mesh, RenderTexture, Shader } from "pixi.js";
import type { Application, Texture } from "pixi.js";
import type { MapMirror } from "../map/mirror";
import type { ObjectId } from "../map/types";
import type { PropTextures } from "./props";
import { TILE_SIZE } from "./dualgrid";

const vertex = /* glsl */ `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform vec2 uResolution;

void main(void) {
  vUV = aUV;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  vec2 p = (mvp * vec3(aPosition, 1.0)).xy;
  // On whole pixels, as Pixi rounds the prop's sprite, so the two cover the same ones.
  p = floor((p * 0.5 + 0.5) * uResolution + 0.5) / uResolution * 2.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/** Writes the prop's normal, turned by its rotation: rg = n.xy * 0.5 + 0.5 (y down; z follows from them), b = uMark. */
const fragment = /* glsl */ `
precision highp float;
in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uTexture;
// The prop's image: its alpha is the silhouette, whatever the normal map's is.
uniform sampler2D uImage;
uniform float uAngle;
uniform float uFlat;
uniform float uMark;

void main(void) {
  vec4 c = texture(uTexture, vUV);
  if (texture(uImage, vUV).a < 0.5) discard;
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (uFlat < 0.5) {
    n = normalize(c.rgb * 2.0 - 1.0);
    // Maps store green = up (Laigter, SpriteIlluminator); the map's y points down.
    n.y = -n.y;
  }
  float s = sin(uAngle);
  float k = cos(uAngle);
  n.xy = vec2(k * n.x - s * n.y, s * n.x + k * n.y);
  finalColor = vec4(n.xy * 0.5 + 0.5, uMark, 1.0);
}
`;

/** The flat normal, encoded, unmarked: what the buffer is cleared to. */
export const FLAT_NORMAL = [0.5, 0.5, 0, 1] as const;

export class NormalPass {
  readonly texture = RenderTexture.create({ width: 1, height: 1 });
  private root = new Container();
  /** Carries the camera transform; holds one mesh per prop in draw order, then the crowns. */
  private inner = new Container();
  private meshes = new Map<ObjectId, Mesh<Geometry, Shader>>();
  /** Unit quad centered on 0, shared by every mesh; each is scaled to its prop. */
  private quad = new Geometry({
    attributes: {
      aPosition: [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5],
      aUV: [0, 0, 1, 0, 1, 1, 0, 1],
    },
    indexBuffer: [0, 1, 2, 0, 2, 3],
  });

  constructor(
    private app: Application,
    private mirror: MapMirror,
    private textures: PropTextures,
    /** Tree crowns, drawn flat over the props under them (design/trees.md). */
    private crowns: Container,
  ) {
    this.root.addChild(this.inner);
  }

  destroy() {
    for (const m of this.meshes.values()) m.destroy();
    this.quad.destroy();
    this.texture.destroy(true);
  }

  /**
   * Redraws the buffer for the camera in `world`, sized like the light texture. Returns false, and
   * draws nothing, when no visible prop has a normal map or blocks light: nothing would read it.
   * `marked`: props whose pixels read the props' shadow channel (design/hierarchy.md, Prop shadows).
   */
  update(world: Container, width: number, height: number, resolution: number, marked: Set<ObjectId>): boolean {
    const props = this.mirror.layers.filter((l) => l.visible).flatMap((l) => l.objects.filter((o) => o.sprite));
    if (!props.some((o) => o.blocks_light || this.textures.normal(o.sprite!))) return false;
    if (this.texture.width !== width || this.texture.height !== height || this.texture.source.resolution !== resolution) {
      this.texture.resize(width, height, resolution);
    }
    this.inner.position.copyFrom(world.position);
    this.inner.scale.copyFrom(world.scale);

    const ids = new Set(props.map((o) => o.id));
    for (const [id, m] of this.meshes) {
      if (ids.has(id)) continue;
      m.destroy();
      this.meshes.delete(id);
    }
    this.inner.removeChildren();
    for (const o of props) {
      const normal = this.textures.normal(o.sprite!);
      const image = this.textures.get(o.sprite!);
      const tex: Texture = normal ?? image;
      let m = this.meshes.get(o.id);
      if (!m) this.meshes.set(o.id, (m = this.newMesh(tex, image)));
      const r = m.shader!.resources;
      r.uTexture = tex.source;
      r.uImage = image.source;
      r.normal.uniforms.uAngle = (o.rotation * Math.PI) / 180;
      r.normal.uniforms.uFlat = normal ? 0 : 1;
      r.normal.uniforms.uMark = marked.has(o.id) ? 1 : 0;
      const [w, h] = this.textures.size(o.sprite!);
      m.position.set(o.pos[0] * TILE_SIZE, o.pos[1] * TILE_SIZE);
      m.angle = o.rotation;
      m.scale.set(o.scale * w * TILE_SIZE, o.scale * h * TILE_SIZE);
      this.inner.addChild(m);
    }
    this.inner.addChild(this.crowns);
    this.app.renderer.render({ container: this.root, target: this.texture, clear: true, clearColor: [...FLAT_NORMAL] });
    return true;
  }

  private newMesh(tex: Texture, image: Texture) {
    const shader = Shader.from({
      gl: { vertex, fragment, name: "prop-normal" },
      resources: {
        uTexture: tex.source,
        uImage: image.source,
        normal: {
          uAngle: { value: 0, type: "f32" },
          uFlat: { value: 0, type: "f32" },
          uMark: { value: 0, type: "f32" },
        },
      },
    });
    return new Mesh({ geometry: this.quad, shader });
  }
}
