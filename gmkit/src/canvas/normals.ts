// Normal buffer (design/normal-maps.md): the props of visible layers drawn again with their normal
// maps into a screen-sized texture that the light meshes read. Pixels without a prop, and props
// without a map, stay flat. Alpha marks prop pixels, so a prop can be lit over its own shadow.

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

void main(void) {
  vUV = aUV;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

/** Writes the prop's normal, turned by its rotation, encoded as rgb = n * 0.5 + 0.5 (y down). */
const fragment = /* glsl */ `
precision highp float;
in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uAngle;
uniform float uFlat;

void main(void) {
  vec4 c = texture(uTexture, vUV);
  if (c.a < 0.5) discard;
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (uFlat < 0.5) {
    n = normalize(c.rgb * 2.0 - 1.0);
    // Maps store green = up (Laigter, SpriteIlluminator); the map's y points down.
    n.y = -n.y;
  }
  float s = sin(uAngle);
  float k = cos(uAngle);
  n.xy = vec2(k * n.x - s * n.y, s * n.x + k * n.y);
  finalColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

/** The flat normal, encoded, on no prop (alpha 0): what the buffer is cleared to. */
export const FLAT_NORMAL = [0.5, 0.5, 1, 0] as const;

export class NormalPass {
  readonly texture = RenderTexture.create({ width: 1, height: 1 });
  private root = new Container();
  /** Carries the camera transform; holds one mesh per prop in draw order. */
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
   */
  update(world: Container, width: number, height: number, resolution: number): boolean {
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
      // Without a map the image's own alpha is the silhouette, so it hides normals under it.
      const tex: Texture = normal ?? this.textures.get(o.sprite!);
      let m = this.meshes.get(o.id);
      if (!m) this.meshes.set(o.id, (m = this.newMesh(tex)));
      const r = m.shader!.resources;
      r.uTexture = tex.source;
      r.normal.uniforms.uAngle = (o.rotation * Math.PI) / 180;
      r.normal.uniforms.uFlat = normal ? 0 : 1;
      const [w, h] = this.textures.size(o.sprite!);
      m.position.set(o.pos[0] * TILE_SIZE, o.pos[1] * TILE_SIZE);
      m.angle = o.rotation;
      m.scale.set(o.scale * w * TILE_SIZE, o.scale * h * TILE_SIZE);
      this.inner.addChild(m);
    }
    this.app.renderer.render({ container: this.root, target: this.texture, clear: true, clearColor: [...FLAT_NORMAL] });
    return true;
  }

  private newMesh(tex: Texture) {
    const shader = Shader.from({
      gl: { vertex, fragment, name: "prop-normal" },
      resources: {
        uTexture: tex.source,
        normal: {
          uAngle: { value: 0, type: "f32" },
          uFlat: { value: 0, type: "f32" },
        },
      },
    });
    return new Mesh({ geometry: this.quad, shader });
  }
}
