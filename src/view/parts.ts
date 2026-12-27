import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehiclePreset } from '../sim/data';
import type { BodyId, DecalId, EngineId, HatId, PaintId, WingId } from '../sim/garage';

type V2 = [number, number];
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (a: number, b: number, h: number, n = 14) => new THREE.CylinderGeometry(a, b, h, n);

/** Extrudes a side profile given as [towards the nose, up] across the car's width. */
function slab(profile: V2[], width: number, bevel = 0.06): THREE.BufferGeometry {
  const shape = new THREE.Shape(profile.map(([f, y]) => new THREE.Vector2(f, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 })
    .translate(0, 0, -(width - bevel * 2) / 2).rotateY(Math.PI / 2);
}

const std = (o: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(o);
export const MATS = {
  glass: std({ color: 0x0b1420, metalness: 0.2, roughness: 0.05, clearcoat: 1 }),
  chrome: std({ color: 0xf2f5f8, metalness: 1, roughness: 0.12 }),
  dark: std({ color: 0x1b1e23, roughness: 0.6, metalness: 0.3 }),
  rubber: std({ color: 0x17181a, roughness: 0.92 }),
  yellow: std({ color: 0xffc21a, roughness: 0.3, clearcoat: 1 }),
  white: std({ color: 0xffffff, roughness: 0.4 }),
  red: std({ color: 0xe0201b, roughness: 0.35, clearcoat: 1 }),
  blue: std({ color: 0x2f7bff, roughness: 0.35, clearcoat: 1 }),
  brown: std({ color: 0x8a5528, roughness: 0.8 }),
  head: std({ color: 0xffffff, emissive: 0xfff2c4, emissiveIntensity: 1.3 }),
  tail: std({ color: 0xff2020, emissive: 0xff0808, emissiveIntensity: 0.6 }),
  glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.7, 0.2) }),
};
export const PAINTS: Record<PaintId, { color: number; metal: number }> = {
  red: { color: 0xe0121b, metal: 0.35 }, orange: { color: 0xff6a0a, metal: 0.3 }, yellow: { color: 0xffc400, metal: 0.15 },
  green: { color: 0x17b648, metal: 0.45 }, blue: { color: 0x1257ff, metal: 0.5 }, purple: { color: 0x7a24e8, metal: 0.55 },
  pink: { color: 0xff4fa8, metal: 0.3 }, black: { color: 0x14161a, metal: 0.6 }, white: { color: 0xf5f7fa, metal: 0.05 }, gold: { color: 0xffb52e, metal: 1 },
};
export function paintMaterial(id: PaintId): THREE.MeshPhysicalMaterial {
  const p = PAINTS[id];
  return std({ color: p.color, metalness: p.metal, roughness: p.metal === 1 ? 0.18 : 0.28, clearcoat: 1, clearcoatRoughness: 0.04 });
}

/** Collapses a static assembly into one mesh per material. */
export function bake(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true);
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    byMaterial.set(o.material, [...(byMaterial.get(o.material) ?? []), g]);
  });
  const out = new THREE.Group();
  for (const [material, parts] of byMaterial) out.add(new THREE.Mesh(mergeGeometries(parts), material));
  return out;
}
class Kit {
  readonly group = new THREE.Group();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    this.group.add(m);
    return this;
  }
  /** Mirrored left and right. */
  pair(f: (s: number) => void): this { f(-1); f(1); return this; }
  bake(): THREE.Group { return bake(this.group); }
}

// --- wheels -----------------------------------------------------------------

export function buildWheel({ radius: r, width: w }: VehiclePreset['wheel'], slick: boolean): THREE.Group {
  const k = new Kit();
  const profile: V2[] = [[r * 0.55, -w * 0.42], [r * 0.82, -w * 0.5], [r * 0.93, -w * 0.4], [r * (slick ? 1 : 0.95), 0], [r * 0.93, w * 0.4], [r * 0.82, w * 0.5], [r * 0.55, w * 0.42]];
  k.add(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 28).rotateZ(Math.PI / 2), MATS.rubber);
  if (!slick) for (let i = 0; i < 36; i++) {
    const side = i % 2 ? 1 : -1;
    k.add(box(w * 0.5, 0.14 * r, 0.2 * r).rotateY(side * 0.35).translate(side * w * 0.24, r * 0.945, 0).rotateX((i / 36) * Math.PI * 2), MATS.rubber);
  }
  k.add(cyl(r * 0.56, r * 0.56, w * 0.7, 24).rotateZ(Math.PI / 2), MATS.dark);
  for (const s of [-1, 1]) {
    k.add(new THREE.TorusGeometry(r * 0.54, 0.05 * r, 8, 28).rotateY(Math.PI / 2), MATS.chrome, s * w * 0.42);
    for (let i = 0; i < 5; i++) k.add(box(0.07 * r, r * 0.5, 0.18 * r).translate(s * w * 0.38, r * 0.27, 0).rotateX((i / 5) * Math.PI * 2), MATS.chrome);
    k.add(cyl(0.14 * r, 0.18 * r, 0.12, 12).rotateZ(Math.PI / 2), MATS.yellow, s * w * 0.42);
  }
  return k.bake();
}

// --- bodies -----------------------------------------------------------------

export interface Sockets {
  /** Where the engine bursts out, and how big. */
  engine: [number, number, number]; engineScale: number;
  roof: [number, number]; wing: [number, number, number];
  /** Flat flank for decals: x, y, centre z, length, height. */
  flank: [number, number, number, number, number];
  /** Hood for stripes: y, z, length, tilt. */
  hood: [number, number, number, number];
  exhaust: [number, number, number][];
}
const wells = (k: Kit, p: VehiclePreset, x: number, r = p.wheel.radius * 1.12) => k.pair((s) => {
  for (const z of [p.wheel.frontZ, p.wheel.rearZ]) k.add(cyl(r, r, 0.05, 24).rotateZ(Math.PI / 2), MATS.dark, s * x, p.wheel.mountY - p.suspension.rest + p.suspension.sag + 0.06, z);
});
const lamps = (k: Kit, x: number, y: number, front: number, rear: number, r = 0.13) => k.pair((s) => {
  k.add(cyl(r, r, 0.08, 18), MATS.head, s * x, y, front, Math.PI / 2);
  k.add(box(r * 2.2, r * 1.2, 0.06), MATS.tail, s * x, y + 0.03, rear);
});

export function buildBody(id: BodyId, preset: VehiclePreset, paint: THREE.Material): { group: THREE.Group; sockets: Sockets } {
  const k = new Kit(), { chrome, dark, glass, yellow, head, tail } = MATS;
  switch (id) {
    case 'pickup': {
      k.add(slab([[-2.45, 0.3], [2.3, 0.3], [2.5, 0.42], [2.5, 0.82], [2.35, 0.98], [0.85, 1.1], [-0.75, 1.1], [-2.45, 1.02]], 2.1), paint);
      k.add(slab([[-0.75, 1.05], [0.95, 1.05], [0.42, 1.68], [-0.5, 1.74]], 1.72, 0.1), glass);
      k.add(slab([[-0.62, 1.7], [0.42, 1.65], [0.36, 1.77], [-0.52, 1.84]], 1.7, 0.05), paint);
      k.add(box(1.75, 0.1, 1.35), dark, 0, 1.06, 1.6);
      k.pair((s) => {
        k.add(box(0.14, 0.24, 1.6), paint, s * 0.96, 1.16, 1.6);
        for (const z of [-1.6, 1.6]) k.add(new THREE.TorusGeometry(0.82, 0.13, 10, 20, Math.PI), dark, s * 1.08, 0.38, z, 0, Math.PI / 2);
        k.add(cyl(0.06, 0.06, 1), chrome, s * 0.8, 1.55, 0.95, -0.12);
        k.add(cyl(0.1, 0.1, 1.5), chrome, s * 0.98, 1.5, 1.05, 0.12);
        for (const z of [-1.65, 1.65]) k.add(cyl(0.1, 0.1, 0.9), yellow, s * 0.72, 0.05, z, 0, 0, s * 0.35);
      });
      lamps(k, 0.72, 0.72, -2.58, 2.55, 0.19);
      k.add(cyl(0.06, 0.06, 1.6), chrome, 0, 2.03, 0.9, 0, 0, Math.PI / 2);
      for (const x of [-0.6, -0.2, 0.2, 0.6]) k.add(cyl(0.15, 0.12, 0.16), head, x, 2.12, 0.84, Math.PI / 2);
      k.add(box(1.0, 0.3, 0.06), chrome, 0, 0.7, -2.58);
      for (const z of [-2.55, 2.5]) k.add(box(2.15, 0.2, 0.22), chrome, 0, 0.32, z);
      for (const x of [-0.45, 0.45]) k.add(box(0.16, 0.2, 4.6), dark, x, 0.15, 0);
      return { group: k.bake(), sockets: { engine: [0, 1, -1.45], engineScale: 1, roof: [1.84, 0.1], wing: [1.35, 2.2, 1], flank: [1.06, 0.72, 0, 2.2, 0.55], hood: [1.02, -1.6, 1.4, 0.08], exhaust: [[-0.98, 2.25, 1.15], [0.98, 2.25, 1.15]] } };
    }
    case 'bus': {
      k.add(slab([[-3.2, 0.12], [3.1, 0.12], [3.25, 0.3], [3.25, 1.0], [3.1, 1.15], [2.15, 1.25], [2.0, 2.0], [1.8, 2.14], [-3.1, 2.14], [-3.2, 2.0]], 2.3, 0.08), paint);
      k.add(box(2.33, 0.5, 4.7), glass, 0, 1.62, 0.55);
      for (let i = 0; i <= 5; i++) k.add(box(2.35, 0.56, 0.12), paint, 0, 1.62, -1.75 + i * 0.93);
      k.add(box(1.9, 0.6, 0.1), glass, 0, 1.62, -2.02, -0.2);
      for (const y of [0.45, 1.08]) k.add(box(2.36, 0.09, 6.1), dark, 0, y, 0.1);
      lamps(k, 0.85, 0.72, -3.35, 3.31, 0.19);
      // Emergency door and rear windows.
      k.add(box(0.75, 1.5, 0.05), dark, 0, 1.18, 3.29).add(box(0.62, 0.55, 0.05), glass, 0, 1.55, 3.32).add(box(0.62, 0.62, 0.05), paint, 0, 0.82, 3.32);
      k.pair((s) => k.add(box(0.5, 0.5, 0.05), glass, s * 0.72, 1.58, 3.29).add(cyl(0.09, 0.09, 0.08), MATS.red, s * 0.75, 2.0, 3.31, Math.PI / 2));
      k.pair((s) => {
        k.add(cyl(0.09, 0.09, 0.14), MATS.red, s * 0.75, 2.12, -1.75, Math.PI / 2);
        for (const z of [-2.05, 2.05]) k.add(cyl(0.1, 0.1, 1), yellow, s * 0.75, 0, z, 0, 0, s * 0.35);
        for (const z of [-2.05, 2.05]) k.add(new THREE.TorusGeometry(0.88, 0.12, 10, 20, Math.PI), dark, s * 1.17, 0.35, z, 0, Math.PI / 2);
      });
      // The stop paddle, permanently out.
      k.add(cyl(0.3, 0.3, 0.05, 8).rotateX(Math.PI / 2), MATS.red, -1.45, 1.1, -1.2).add(box(0.35, 0.05, 0.05), chrome, -1.25, 1.1, -1.17).add(box(0.4, 0.09, 0.07), MATS.white, -1.45, 1.1, -1.2);
      k.add(box(1.2, 0.4, 0.06), chrome, 0, 0.75, -3.35);
      for (const z of [-3.38, 3.36]) k.add(box(2.35, 0.22, 0.2), dark, 0, 0.22, z);
      return { group: k.bake(), sockets: { engine: [0, 1.18, -2.65], engineScale: 1.05, roof: [2.2, 0.2], wing: [2.2, 2.8, 1.1], flank: [1.17, 0.77, 0.2, 3.4, 0.5], hood: [2.23, 0.4, 4.6, 0], exhaust: [[-1.05, 2.3, 2.9], [1.05, 2.3, 2.9]] } };
    }
    case 'muscle': {
      k.add(slab([[-2.4, -0.12], [-2.3, -0.24], [2.25, -0.24], [2.42, -0.1], [2.42, 0.2], [2.2, 0.3], [0.7, 0.38], [-1.3, 0.4], [-2.35, 0.36], [-2.45, 0.2]], 1.9, 0.08), paint);
      k.add(slab([[-1.75, 0.38], [0.75, 0.36], [0.1, 0.78], [-0.75, 0.82]], 1.5, 0.08), glass);
      k.add(slab([[-1.6, 0.46], [-0.72, 0.83], [0.12, 0.79], [0.05, 0.86], [-0.78, 0.9], [-1.75, 0.5]], 1.4, 0.03), paint);
      wells(k, preset, 0.965);
      k.add(box(1.75, 0.2, 0.08), dark, 0, 0.1, -2.5);
      k.pair((s) => k.add(cyl(0.1, 0.1, 0.06), head, s * 0.68, 0.1, -2.54, Math.PI / 2).add(cyl(0.1, 0.1, 0.06), head, s * 0.42, 0.1, -2.54, Math.PI / 2).add(box(0.6, 0.12, 0.06), tail, s * 0.52, 0.2, 2.54).add(cyl(0.07, 0.07, 1.9), chrome, s * 0.92, -0.26, 0, Math.PI / 2));
      for (const z of [-2.55, 2.55]) k.add(box(1.8, 0.09, 0.12), chrome, 0, -0.1, z);
      return { group: k.bake(), sockets: { engine: [0, 0.34, -1.35], engineScale: 0.85, roof: [0.88, 0.35], wing: [0.42, 2.1, 0.85], flank: [0.96, 0.08, 0, 2, 0.36], hood: [0.37, -1.5, 1.7, 0.05], exhaust: [[-0.92, -0.15, 1.15], [0.92, -0.15, 1.15]] } };
    }
    case 'wedge': {
      k.add(slab([[-2.2, -0.1], [-2.1, -0.24], [2.2, -0.26], [2.35, -0.2], [2.3, -0.12], [0.9, 0.16], [-1.6, 0.34], [-2.2, 0.3]], 2, 0.05), paint);
      k.add(slab([[-1.5, 0.3], [1.0, 0.12], [0.1, 0.52], [-0.45, 0.56]], 1.4, 0.07), glass);
      k.add(slab([[-1.7, 0.33], [-0.42, 0.57], [0.02, 0.54], [-0.05, 0.6], [-0.5, 0.63], [-1.75, 0.4]], 1.3, 0.02), paint);
      wells(k, preset, 1.01);
      k.pair((s) => {
        k.add(box(0.5, 0.05, 0.14), head, s * 0.65, 0.0, -1.75, 0.2);
        k.add(slab([[-1.3, -0.1], [0.1, -0.14], [-0.5, 0.18], [-1.2, 0.24]], 0.1, 0.02), dark, s * 1.0);
        k.add(cyl(0.1, 0.1, 0.12), chrome, s * 0.2, 0.0, 2.24, Math.PI / 2);
        k.add(box(0.05, 0.34, 0.5), paint, s * 0.85, 0.48, 1.95);
      });
      k.add(box(1.9, 0.1, 0.05), tail, 0, 0.16, 2.27).add(box(1.9, 0.06, 0.45), paint, 0, 0.66, 1.98).add(box(2.0, 0.05, 0.4), dark, 0, -0.27, -2.2);
      return { group: k.bake(), sockets: { engine: [0, 0.3, 1.3], engineScale: 0.8, roof: [0.62, 0.3], wing: [0.42, 1.95, 1], flank: [1.03, 0.05, -0.5, 1.4, 0.26], hood: [0.05, -1.45, 1.3, 0.2], exhaust: [[-0.35, 0.05, 2.3], [0.35, 0.05, 2.3]] } };
    }
    case 'racer': {
      k.add(slab([[-2.3, -0.2], [1.2, -0.24], [2.7, -0.18], [2.75, -0.1], [1.2, 0.18], [0.45, 0.22], [-0.4, 0.2], [-0.6, 0.5], [-0.95, 0.52], [-2.3, 0.1]], 0.75, 0.1), paint);
      k.pair((s) => {
        k.add(slab([[-1.2, -0.22], [0.5, -0.22], [0.55, 0.12], [-0.4, 0.14], [-1.2, -0.02]], 0.5, 0.07), paint, s * 0.6);
        k.add(box(0.36, 0.24, 0.03), dark, s * 0.6, -0.05, -0.59);
        for (const z of [preset.wheel.frontZ, preset.wheel.rearZ]) for (const y of [-0.12, 0.08]) k.add(cyl(0.025, 0.025, 0.9), dark, s * 0.6, y, z, 0, 0, Math.PI / 2 + s * 0.08);
        k.add(box(0.04, 0.5, 0.6), dark, s * 0.72, 0.42, 2.25);
        k.add(box(0.04, 0.2, 0.5), dark, s * 0.95, -0.12, -2.6);
      });
      k.add(box(1.9, 0.05, 0.5), paint, 0, -0.2, -2.6).add(box(1.4, 0.05, 0.45), paint, 0, 0.62, 2.28).add(box(0.12, 0.6, 0.25), dark, 0, 0.3, 2.2);
      k.add(new THREE.TorusGeometry(0.27, 0.05, 8, 20), dark, 0, 0.24, 0.05, Math.PI / 2).add(new THREE.SphereGeometry(0.2, 16, 12), yellow, 0, 0.36, 0.12).add(box(0.3, 0.09, 0.1), glass, 0, 0.38, -0.05);
      k.add(box(0.2, 0.1, 0.05), tail, 0, 0.05, 2.42);
      return { group: k.bake(), sockets: { engine: [0, 0.32, 1.35], engineScale: 0.75, roof: [0.56, 0.2], wing: [0.35, 2.25, 0.85], flank: [0.92, -0.04, 0.35, 1.1, 0.24], hood: [0.14, -1.6, 1.5, 0.17], exhaust: [[-0.22, 0.15, 2.45], [0.22, 0.15, 2.45]] } };
    }
    case 'hatch': {
      k.add(slab([[-1.25, -0.2], [1.2, -0.2], [1.3, -0.08], [1.28, 0.25], [1.1, 0.42], [0.6, 0.52], [-1.25, 0.56], [-1.32, 0.4], [-1.32, -0.08]], 1.5, 0.12), paint);
      k.add(slab([[-1.2, 0.52], [0.68, 0.5], [0.3, 0.98], [-1.0, 1.02]], 1.3, 0.1), glass);
      k.add(slab([[-1.08, 1.0], [0.28, 0.96], [0.2, 1.07], [-1.0, 1.12]], 1.26, 0.06), paint);
      k.pair((s) => k.add(box(0.05, 0.5, 0.1), paint, s * 0.7, 0.76, 0.28));
      wells(k, preset, 0.765);
      lamps(k, 0.48, 0.2, -1.43, 1.46, 0.16);
      k.add(box(0.6, 0.1, 0.05), dark, 0, 0, -1.43);
      for (const z of [-1.46, 1.48]) k.add(box(1.4, 0.12, 0.1), chrome, 0, -0.12, z);
      return { group: k.bake(), sockets: { engine: [0, 0.48, -0.88], engineScale: 0.68, roof: [1.12, 0.35], wing: [1.05, 1.15, 0.75], flank: [0.77, 0.2, 0, 1.1, 0.34], hood: [0.5, -0.95, 0.5, 0.2], exhaust: [[-0.35, -0.1, 1.45], [0.35, -0.1, 1.45]] } };
    }
  }
}

// --- engines ----------------------------------------------------------------

export function buildEngine(id: EngineId): { group: THREE.Group; spinner: THREE.Object3D | null } {
  const k = new Kit(), { chrome, dark, yellow, red } = MATS;
  let spinner: THREE.Object3D | null = null;
  if (id === 'v8') {
    k.add(box(0.7, 0.3, 0.95), dark, 0, 0.1).add(box(0.52, 0.26, 0.8), chrome, 0, 0.35).add(box(0.66, 0.3, 0.5), yellow, 0, 0.6, -0.02).add(box(0.56, 0.18, 0.06), dark, 0, 0.62, -0.28);
    k.pair((s) => { for (let i = 0; i < 4; i++) k.add(cyl(0.055, 0.055, 0.42, 8), chrome, s * 0.5, 0.12, -0.36 + i * 0.24, 0, 0, s); });
  } else if (id === 'v10') {
    k.add(box(0.62, 0.26, 1.2), dark, 0, 0.1);
    k.pair((s) => {
      k.add(box(0.26, 0.2, 1.15), red, s * 0.24, 0.28, 0, 0, 0, -s * 0.5);
      for (let i = 0; i < 5; i++) {
        k.add(cyl(0.12, 0.05, 0.36, 14), chrome, s * 0.17, 0.62, -0.46 + i * 0.23, 0, 0, -s * 0.12);
        k.add(cyl(0.1, 0.1, 0.02, 14), dark, s * 0.19, 0.8, -0.46 + i * 0.23, 0, 0, -s * 0.12);
        k.add(cyl(0.04, 0.04, 0.4, 8), chrome, s * 0.48, 0.1, -0.46 + i * 0.23, 0, 0, s * 1.1);
      }
    });
  } else if (id === 'diesel') {
    k.add(box(0.75, 0.62, 1.25), dark, 0, 0.28).add(box(0.5, 0.16, 1.15), yellow, 0, 0.66);
    for (let i = 0; i < 6; i++) k.add(cyl(0.07, 0.07, 0.1, 10), chrome, 0, 0.78, -0.48 + i * 0.19);
    k.pair((s) => k.add(cyl(0.12, 0.12, 1.5, 16), chrome, s * 0.55, 1.05, 0.42).add(cyl(0.13, 0.12, 0.25, 16), chrome, s * 0.55, 1.88, 0.5, 0.5).add(cyl(0.16, 0.16, 0.6, 12), dark, s * 0.55, 0.85, 0.42));
  } else if (id === 'jet') {
    k.add(cyl(0.44, 0.38, 1.5, 24).rotateX(-Math.PI / 2), chrome, 0, 0.5).add(new THREE.TorusGeometry(0.43, 0.07, 10, 28), red, 0, 0.5, -0.76).add(cyl(0.38, 0.3, 0.3, 24).rotateX(-Math.PI / 2), dark, 0, 0.5, 0.86);
    k.add(new THREE.CircleGeometry(0.29, 24), MATS.glow, 0, 0.5, 1.02).add(cyl(0.4, 0.4, 0.02, 24).rotateX(Math.PI / 2), dark, 0, 0.5, -0.74);
    for (const z of [-0.35, 0.4]) k.add(new THREE.TorusGeometry(0.44, 0.04, 8, 24), yellow, 0, 0.5, z);
    k.pair((s) => k.add(box(0.08, 0.4, 0.12), dark, s * 0.25, 0.1, -0.3).add(box(0.08, 0.4, 0.12), dark, s * 0.25, 0.1, 0.35));
    const fan = new Kit();
    for (let i = 0; i < 9; i++) fan.add(box(0.07, 0.34, 0.03).translate(0, 0.19, 0).rotateY(0.6).rotateZ((i / 9) * Math.PI * 2), chrome);
    fan.add(new THREE.ConeGeometry(0.11, 0.24, 14).rotateX(-Math.PI / 2), yellow, 0, 0, -0.08);
    spinner = fan.bake();
    spinner.position.set(0, 0.5, -0.79);
  } else {
    k.add(cyl(0.2, 0.22, 0.2, 16), red, 0, 0.32).add(cyl(0.14, 0.14, 0.04, 16), dark, 0, 0.44).add(box(0.3, 0.18, 0.3), dark, 0, 0.13);
    for (let i = 0; i < 4; i++) k.add(box(0.26, 0.02, 0.2), chrome, 0.02, 0.1 + i * 0.045, -0.2);
    k.add(cyl(0.05, 0.05, 0.14, 10), chrome, 0.2, 0.2, 0.05, 0, 0, Math.PI / 2).add(cyl(0.008, 0.008, 0.4, 5), MATS.white, -0.25, 0.52, 0, 0, 0, 1.1).add(box(0.04, 0.04, 0.16), dark, -0.43, 0.61);
  }
  const group = new THREE.Group();
  group.add(k.bake());
  if (spinner) group.add(spinner);
  return { group, spinner };
}

// --- extras -----------------------------------------------------------------

export function buildHat(id: HatId): { group: THREE.Group; spinner: THREE.Object3D | null } | null {
  if (id === 'none') return null;
  const k = new Kit();
  let spinner: THREE.Object3D | null = null;
  if (id === 'cowboy') {
    const brim = new THREE.CylinderGeometry(0.75, 0.75, 0.05, 28, 3);
    const p = brim.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + p.getX(i) ** 2 * 0.45);
    brim.computeVertexNormals();
    k.add(brim, MATS.brown, 0, 0.05).add(new THREE.CylinderGeometry(0.3, 0.4, 0.45, 20).scale(0.9, 1, 1.15), MATS.brown, 0, 0.27).add(new THREE.TorusGeometry(0.4, 0.04, 8, 24).scale(0.9, 1.15, 1).rotateX(Math.PI / 2), MATS.yellow, 0, 0.12);
  } else if (id === 'party') {
    k.add(new THREE.ConeGeometry(0.4, 0.95, 24), MATS.blue, 0, 0.48).add(new THREE.SphereGeometry(0.13, 12, 10), MATS.yellow, 0, 0.98);
    for (const [y, r] of [[0.2, 0.33], [0.45, 0.225], [0.7, 0.12]] as const) k.add(new THREE.TorusGeometry(r, 0.035, 6, 20).rotateX(Math.PI / 2), MATS.white, 0, y);
  } else if (id === 'propeller') {
    k.add(new THREE.SphereGeometry(0.45, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), MATS.red).add(cyl(0.6, 0.6, 0.04, 24).scale(0.7, 1, 1), MATS.blue, 0, 0.02, -0.25).add(cyl(0.03, 0.03, 0.2), MATS.chrome, 0, 0.52);
    spinner = new Kit().add(box(1.1, 0.03, 0.14), MATS.yellow).bake();
    spinner.position.y = 0.62;
  } else {
    k.add(new THREE.CylinderGeometry(0.44, 0.4, 0.25, 24, 1, true), MATS.yellow, 0, 0.13).add(cyl(0.4, 0.4, 0.03, 24), MATS.red, 0, 0.06);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      k.add(new THREE.ConeGeometry(0.13, 0.3, 4), MATS.yellow, Math.cos(a) * 0.42, 0.38, Math.sin(a) * 0.42).add(new THREE.SphereGeometry(0.055, 8, 6), i % 2 ? MATS.red : MATS.blue, Math.cos(a) * 0.43, 0.55, Math.sin(a) * 0.43);
    }
  }
  const group = new THREE.Group();
  group.add(k.bake());
  if (spinner) group.add(spinner);
  return { group, spinner };
}

export function buildWing(id: WingId, [y, z, half]: Sockets['wing'], paint: THREE.Material): THREE.Group | null {
  if (id === 'none') return null;
  const k = new Kit(), w = half * 2.5;
  k.pair((s) => k.add(box(0.07, 0.95, 0.2), MATS.dark, s * half * 0.6, y + 0.45, z, -0.15).add(box(0.05, 0.42, 0.85), paint, s * w / 2, y + 0.98, z));
  k.add(slab([[-0.4, 0], [0.35, 0.02], [0.4, 0.06], [-0.4, 0.14]], w, 0.02), paint, 0, y + 0.92, z);
  return k.bake();
}

export function buildDecal(id: DecalId, s: Sockets, paint: PaintId): THREE.Group | null {
  if (id === 'none') return null;
  const k = new Kit(), [x, y, z, len, h] = s.flank;
  const main = paint === 'yellow' || paint === 'gold' || paint === 'orange' ? MATS.red : MATS.yellow;
  const both = (points: V2[], mat: THREE.Material, out = 0) => {
    // Points run nose to tail (0..1) and up (-0.5..0.5).
    const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u * len, v * h)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false });
    k.add(g.clone().rotateY(-Math.PI / 2), mat, x + out + 0.012, y, z - len / 2);
    k.add(g.clone().rotateY(-Math.PI / 2), mat, -x - out, y, z - len / 2);
  };
  if (id === 'flames') {
    both([[0, -0.45], [0, 0.45], [0.3, 0.48], [0.62, 0.35], [0.4, 0.25], [0.75, 0.12], [1, 0.1], [0.72, 0], [0.45, -0.02], [0.7, -0.18], [0.92, -0.3], [0.6, -0.33], [0.35, -0.3], [0.5, -0.45]], main);
    both([[0, -0.28], [0, 0.3], [0.28, 0.28], [0.22, 0.12], [0.5, 0.05], [0.25, -0.05], [0.4, -0.2], [0.2, -0.26]], MATS.white, 0.012);
  } else if (id === 'lightning') {
    both([[0, 0.1], [0.45, 0.45], [0.4, 0.12], [0.72, 0.28], [0.66, 0.0], [1, 0.02], [0.52, -0.42], [0.57, -0.1], [0.28, -0.25], [0.33, 0.0]], main);
  } else {
    const [hy, hz, hl, tilt] = s.hood;
    for (const u of [-0.17, 0.17]) k.add(box(0.2, 0.015, hl), paint === 'white' ? MATS.blue : MATS.white, u, hy + 0.03, hz, tilt);
    both([[0, 0.08], [0, 0.22], [1, 0.22], [1, 0.08]], paint === 'white' ? MATS.blue : MATS.white);
  }
  return k.bake();
}
