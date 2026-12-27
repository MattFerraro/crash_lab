import * as THREE from 'three';

/** What the game needs from any place it can draw. */
export interface World {
  readonly scene: THREE.Scene;
  update(dt: number, focus: THREE.Vector3): void;
  excite(): void;
}

/** Sunlight or moonlight whose shadow region travels with the player. */
export class FollowLight {
  readonly light: THREE.DirectionalLight;
  constructor(scene: THREE.Scene, color: number, intensity: number, private readonly offset: THREE.Vector3) {
    this.light = new THREE.DirectionalLight(color, intensity);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(2048, 2048);
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.05;
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -45; cam.right = cam.top = 45; cam.near = 1; cam.far = 260;
    scene.add(this.light, this.light.target);
  }
  follow({ x, y, z }: THREE.Vector3): void {
    // Snap the region to whole texels so shadow edges do not crawl.
    const texel = 90 / 2048, sx = Math.round(x / texel) * texel, sz = Math.round(z / texel) * texel;
    this.light.target.position.set(sx, y * 0.5, sz);
    this.light.position.copy(this.offset).add(this.light.target.position);
  }
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function disposeScene(scene: THREE.Scene): void {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.geometry) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
  scene.environment?.dispose();
}
