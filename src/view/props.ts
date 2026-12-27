import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARENA, CRUSH, PROPS, type PropKind } from '../sim/data';
import type { SimEvent } from '../sim/events';
import type { Glass, PinRack } from '../sim/props';
import type { Sim } from '../sim/sim';
import type { Prop } from '../sim/reactions';
import type { Particles, Smoke } from './particles';

function pinGeometry(): THREE.BufferGeometry {
  // [radius, height], for a 3.2 m pin centred on its middle.
  const profile = [[0, -1.6], [0.36, -1.6], [0.42, -1.5], [0.66, -0.95], [0.74, -0.5], [0.66, -0.05], [0.42, 0.45], [0.3, 0.8], [0.29, 0.92], [0.36, 1.15], [0.38, 1.32], [0.32, 1.48], [0.18, 1.57], [0, 1.6]];
  const curve = new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x!, y!)));
  const g = new THREE.LatheGeometry(curve.getPoints(44).map((p) => p.setX(Math.max(0, p.x))), 24);
  const pos = g.getAttribute('position'), color = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const stripe = (y > 0.52 && y < 0.68) || (y > 0.78 && y < 0.94);
    color.set(stripe ? [0.8, 0.02, 0.03] : [0.96, 0.95, 0.9], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return g;
}

function bullseye(): THREE.CanvasTexture {
  const { width, top, bottom } = ARENA.glass;
  const c = document.createElement('canvas');
  c.width = 1024; c.height = Math.round((1024 * (top - bottom)) / width);
  const g = c.getContext('2d')!, x = c.width / 2, y = c.height / 2;
  g.fillStyle = 'rgba(150,215,255,.28)';
  g.fillRect(0, 0, c.width, c.height);
  ['#e8262c', '#ffffff', '#e8262c', '#ffffff', '#ffcf1f'].forEach((color, i) => {
    g.globalAlpha = 0.86;
    g.fillStyle = color;
    g.beginPath(); g.arc(x, y, (y - 16) * (1 - i * 0.2), 0, 7); g.fill();
  });
  g.globalAlpha = 0.5;
  g.strokeStyle = '#fff'; g.lineWidth = 5;
  for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo((c.width * i) / 6, 0); g.lineTo((c.width * i) / 6, c.height); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const tinted = (g: THREE.BufferGeometry, color: number | ((x: number, y: number, z: number) => number)): THREE.BufferGeometry => {
  const f = g.index ? g.toNonIndexed() : g;
  f.deleteAttribute('uv');
  const p = f.getAttribute('position'), out = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const mean = (get: (i: number) => number) => (get(i) + get(i + 1) + get(i + 2)) / 3;
    c.set(typeof color === 'number' ? color : color(mean((k) => p.getX(k)), mean((k) => p.getY(k)), mean((k) => p.getZ(k))));
    for (let k = 0; k < 3; k++) c.toArray(out, (i + k) * 3);
  }
  f.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return f;
};
const block = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const starShape = (r: number) => new THREE.Shape(Array.from({ length: 10 }, (_, i) => {
  const a = (i / 10) * Math.PI * 2 + Math.PI / 2, k = i % 2 ? r * 0.45 : r;
  return new THREE.Vector2(Math.cos(a) * k, Math.sin(a) * k);
}));

/** White areas take the instance colour, so each van and bus gets its own paint. */
function coach(w: number, h: number, l: number, wheels: number, bonnet: number): THREE.BufferGeometry[] {
  const parts = [
    block(w, h * 0.52, l, 0, -h * 0.12, 0, 0xffffff),
    block(w * 0.94, h * 0.34, l - bonnet, 0, h * 0.3, bonnet / 2, 0x16222f),
    block(w * 0.97, h * 0.08, l - bonnet, 0, h * 0.46, bonnet / 2, 0xffffff),
    block(w * 1.02, h * 0.07, l * 1.01, 0, -h * 0.2, 0, 0x22272d),
    block(w * 0.8, h * 0.1, 0.1, 0, -h * 0.02, -l / 2, 0xfff3c0), block(w * 0.8, h * 0.08, 0.1, 0, -h * 0.02, l / 2, 0xd01818),
  ];
  for (let i = 1; i < 6; i++) for (const s of [-1, 1]) parts.push(block(0.06, h * 0.34, 0.14, s * w * 0.475, h * 0.3, bonnet - l / 2 + ((l - bonnet) * i) / 6, 0xffffff));
  for (let i = 0; i < wheels; i++) for (const s of [-1, 1]) {
    const r = h * 0.19;
    parts.push(tinted(new THREE.CylinderGeometry(r, r, 0.35, 14).rotateZ(Math.PI / 2).translate(s * w * 0.46, -h / 2 + r, l * (i / (wheels - 1) - 0.5) * 0.66), 0x17181a));
  }
  return parts;
}

function propGeometry(kind: PropKind): THREE.BufferGeometry {
  const [x, y, z] = PROPS[kind].half;
  switch (kind) {
    case 'drum': {
      const parts = [tinted(new THREE.CylinderGeometry(x, x, y * 2, 20, 6), (_x, py) => (Math.abs(py) > y * 0.98 ? 0x8d1616 : Math.floor((py + y) / (y / 3)) % 2 ? 0xffd21f : 0xe0201b))];
      for (const s of [-0.62, 0, 0.62]) parts.push(tinted(new THREE.TorusGeometry(x, 0.06, 6, 20).rotateX(Math.PI / 2).translate(0, y * s, 0), 0x3a0d0d));
      for (let i = 0; i < 3; i++) parts.push(tinted(new THREE.ShapeGeometry(starShape(0.55)).translate(0, 0, x + 0.03).rotateY((i * Math.PI * 2) / 3), 0xffffff));
      return mergeGeometries(parts);
    }
    case 'van': return mergeGeometries(coach(x * 2, y * 2, z * 2, 2, 1.1));
    case 'bus': return mergeGeometries(coach(x * 2, y * 2, z * 2, 3, 0));
    case 'tire': return mergeGeometries([
      tinted(new THREE.TorusGeometry(x * 0.7, 0.33, 8, 18).rotateX(Math.PI / 2), 0x202327),
      tinted(new THREE.TorusGeometry(x * 0.7, 0.335, 4, 18).rotateX(Math.PI / 2).scale(1.0, 0.3, 1.0), 0xffffff)]);
    case 'crate': {
      const parts = [block(x * 1.9, y * 1.9, z * 1.9, 0, 0, 0, 0xc98d4a)];
      for (const a of [-1, 1]) for (const b of [-1, 1]) parts.push(block(0.24, y * 2, 0.24, a * (x - 0.12), 0, b * (z - 0.12), 0x8f5a26), block(x * 2, 0.24, 0.24, 0, a * (y - 0.12), b * (z - 0.12), 0x8f5a26), block(0.24, 0.24, z * 2, a * (x - 0.12), b * (y - 0.12), 0, 0x8f5a26));
      return mergeGeometries(parts);
    }
    case 'box': return mergeGeometries([block(x * 2, y * 2, z * 2, 0, 0, 0, 0xd9ab6d), block(0.3, y * 2.01, z * 2.01, 0, 0, 0, 0xf3e3c0)]);
    case 'bigTire': {
      const parts = [
        tinted(new THREE.LatheGeometry([[1.35, -1.1], [2.5, -1.3], [2.9, -1], [2.95, 0], [2.9, 1], [2.5, 1.3], [1.35, 1.1]].map(([a, b]) => new THREE.Vector2(a, b)), 32).rotateZ(Math.PI / 2), 0x1b1d20),
        tinted(new THREE.CylinderGeometry(1.4, 1.4, 1.7, 24).rotateZ(Math.PI / 2), 0xffc21a)];
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) parts.push(tinted(new THREE.CircleGeometry(0.27, 12).rotateY((s * Math.PI) / 2).translate(s * 0.87, Math.cos(i * 1.2566) * 0.85, Math.sin(i * 1.2566) * 0.85), 0x3a2b05));
      for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2; parts.push(tinted(new THREE.BoxGeometry(1.15, 0.3, 0.42).translate(i % 2 ? 0.6 : -0.6, 2.92, 0).rotateX(a), 0x101113)); }
      return mergeGeometries(parts);
    }
    case 'latch': return mergeGeometries([
      ...[0, 1, 2, 3].map((i) => block(0.6, 0.7, 0.6, 0, -1.25 + i * 0.7, 0, i % 2 ? 0xffffff : 0xe0201b)),
      tinted(new THREE.SphereGeometry(0.62, 16, 10).translate(0, 1.75, 0), 0xffd21f), block(4, 0.28, 0.28, 2, 1.1, 0, 0x54606c)]);
    case 'key': return mergeGeometries([
      tinted(new THREE.TorusGeometry(0.75, 0.22, 10, 24).translate(0, 1.1, 0), 0xffc814), block(0.34, 2, 0.34, 0, -0.6, 0, 0xffc814),
      block(0.8, 0.3, 0.3, 0.45, -1.4, 0, 0xffc814), block(0.6, 0.3, 0.3, 0.38, -0.85, 0, 0xffc814)]);
    case 'star': return tinted(new THREE.ExtrudeGeometry(starShape(x), { depth: 0.35, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 2 }).translate(0, 0, -0.17), 0xffc814);
  }
}
const CAR_PAINT = [0x2f9bff, 0xff7ab8, 0x58d068, 0xffa02e, 0x9b6bff, 0xf2f2f2, 0x25c9c0, 0xffd21f];
const DEBRIS: Partial<Record<PropKind, number[]>> = {
  drum: [0xffd21f, 0xe0201b, 0x3a0d0d], crate: [0xc98d4a, 0x8f5a26, 0xe0b070], star: [0xffe25a, 0xffffff, 0xffb000], key: [0xffe25a, 0xffffff, 0xffb000],
  van: [0x9fd8ff, 0xffffff, 0x22272d], bus: [0x9fd8ff, 0xffffff, 0x22272d], latch: [0xe0201b, 0xffffff],
};

class RebuildPad {
  readonly mesh: THREE.Mesh;
  constructor(scene: THREE.Scene, [x, z]: [number, number]) {
    const arrow = new THREE.Shape([[-1.3, 0], [1.3, 0], [0, 1.7]].map(([a, b]) => new THREE.Vector2(a, b)));
    const parts = [new THREE.CircleGeometry(4.4, 40).toNonIndexed()];
    const white: THREE.BufferGeometry[] = [];
    for (const a of [0, Math.PI]) {
      white.push(new THREE.RingGeometry(2, 3, 24, 1, 0.5, 2.1).rotateZ(a).toNonIndexed(), new THREE.ShapeGeometry(arrow).toNonIndexed().translate(2.5, 0, 0).rotateZ(a + 2.6));
    }
    const merged = mergeGeometries([tinted(parts[0]!, 0x16b364), ...white.map((g) => tinted(g.translate(0, 0, 0.03), 0xffffff))]).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.mesh.position.set(x, 0.07, z);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
}

export class PropsView {
  private readonly kinds: { mesh: THREE.InstancedMesh; props: Prop[] }[] = [];
  private readonly pads = new Map<string, RebuildPad>();
  private t = 0;
  private pins: THREE.InstancedMesh | null = null;
  private glass: THREE.Mesh | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly sim: Sim, private readonly particles: Particles, private readonly smoke: Smoke) {
    if (sim.pins && sim.glass) this.bowling(scene, sim.pins, sim.glass);

    const color = new THREE.Color();
    for (const kind of Object.keys(PROPS) as PropKind[]) {
      const props = sim.reactive.flatMap((r) => r.props).filter((p) => p.kind === kind);
      if (!props.length) continue;
      const flat = kind === 'crate' || kind === 'box';
      const mesh = new THREE.InstancedMesh(propGeometry(kind), new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: flat ? 0.85 : 0.35, metalness: kind === 'star' || kind === 'key' ? 0.5 : 0.05, side: kind === 'drum' ? THREE.DoubleSide : THREE.FrontSide,
        ...(kind === 'star' || kind === 'key' ? { emissive: 0x8a5a00 } : {}),
      }), props.length);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      props.forEach((_, i) => mesh.setColorAt(i, color.set(
        kind === 'van' || kind === 'bus' ? CAR_PAINT[(i * 3 + 1) % CAR_PAINT.length]! : 0xffffff)));
      this.kinds.push({ mesh, props });
      scene.add(mesh);
    }
    for (const r of sim.groups) if (r.pad) this.pads.set(r.id, new RebuildPad(scene, r.pad));
  }

  private bowling(scene: THREE.Scene, rack: PinRack, pane: Glass): void {
    this.pins = new THREE.InstancedMesh(pinGeometry(),
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 }), rack.pins.length);
    this.pins.castShadow = this.pins.receiveShadow = true;
    this.pins.frustumCulled = false;
    const g = ARENA.glass;
    this.glass = new THREE.Mesh(new THREE.PlaneGeometry(g.width, g.top - g.bottom),
      new THREE.MeshStandardMaterial({ map: bullseye(), transparent: true, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
    this.glass.position.copy(pane.centre as THREE.Vector3);
    scene.add(this.pins, this.glass);
  }

  private updateReactive(alpha: number, pop: (k: number) => number): void {
    for (const { mesh, props } of this.kinds) {
      props.forEach((prop, i) => {
        prop.pose.sample(alpha, this.p, this.q);
        const k = prop.gone ? 0 : pop(prop.group.growth);
        this.s.setScalar(k);
        if (prop.isCrushed) {
          this.s.set(k * 1.1, k * CRUSH, k);
          this.p.add(this.up.set(0, prop.spec.half[1] * (CRUSH - 1), 0).applyQuaternion(this.q));
        }
        if (prop.kind === 'drum') this.s.multiplyScalar(1 + 0.035 * Math.sin(this.t * 6 + i));
        if (prop.kind === 'star' || prop.kind === 'key') this.q.setFromAxisAngle(this.up.set(0, 1, 0), this.t * 1.6 + i);
        mesh.setMatrixAt(i, this.m.compose(this.p, this.q, this.s));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const g of this.sim.groups) {
      const pad = this.pads.get(g.id);
      if (!pad) continue;
      pad.mesh.visible = g.padReady;
      pad.mesh.rotation.y = -this.t * 1.5;
      pad.mesh.scale.setScalar(1 + 0.06 * Math.sin(this.t * 5));
    }
  }

  update(dt: number, alpha: number): void {
    this.t += dt;
    const { pins, glass } = this.sim;
    const pop = (k: number) => (k >= 1 ? 1 : Math.max(0.001, 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2));
    this.updateReactive(alpha, pop);
    if (!pins || !glass || !this.pins || !this.glass) return;
    const mesh = this.pins;
    pins.pins.forEach((pin, i) => {
      pin.pose.sample(alpha, this.p, this.q);
      mesh.setMatrixAt(i, this.m.compose(this.p, this.q, this.s.setScalar(pop(pins.growth))));
    });
    this.pins.instanceMatrix.needsUpdate = true;
    this.glass.visible = !glass.broken;
    this.glass.scale.setScalar(pop(glass.growth));
  }

  onEvent(e: SimEvent): void {
    if (e.type === 'glass') this.shatter(e);
    if (e.type === 'break') {
      const colors = DEBRIS[e.kind];
      const big = e.kind === 'bus' ? 26 : e.kind === 'latch' ? 8 : 16;
      if (colors) this.particles.burst(e.at, big, { speed: 12, up: 12, size: e.kind === 'crate' ? 0.6 : 0.4, life: 1.2, colors });
      if (e.kind === 'drum') { this.smoke.fireball(e.at); this.smoke.ring(e.at, 16); }
    }
    if (e.type === 'impact' && e.what === 'pin' && e.strength > 5) {
      this.particles.burst(e.at, 4, { speed: 5, up: 4, size: 0.14, life: 0.7, colors: [0xffffff, 0xf3e6c8] });
    }
  }

  private shatter(e: Extract<SimEvent, { type: 'glass' }>): void {
    const g = ARENA.glass, centreY = (g.top + g.bottom) / 2, ring = (g.top - g.bottom) / 2;
    const colors = ['#e8262c', '#ffffff', '#e8262c', '#ffffff', '#ffcf1f'];
    const cols = 26, rows = 15;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = ((i + Math.random()) / cols - 0.5) * g.width, y = g.bottom + ((j + Math.random()) / rows) * (g.top - g.bottom);
      const dx = x - e.at.x, dy = y - e.at.y, d = Math.hypot(dx, dy) + 0.8;
      const near = 1 / (1 + d * 0.22), r = Math.hypot(x, y - centreY) / ring;
      const color = r < 1 ? colors[Math.min(4, Math.floor((1 - r) * 5))]! : '#bfe8ff';
      this.particles.spawn({
        x, y, z: e.at.z,
        vx: (dx / d) * 16 * near + (Math.random() - 0.5) * 3,
        vy: (dy / d) * 13 * near + Math.random() * 4,
        vz: e.velocity.z * near * (0.5 + Math.random() * 0.7),
        size: 0.25 + Math.random() * 0.55, life: 1.6 + Math.random() * 1.4, color, flat: true,
      });
    }
  }
}
