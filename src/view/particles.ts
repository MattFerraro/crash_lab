import * as THREE from 'three';
import { GRAVITY, type Vec3 } from '../sim/data';

interface Particle {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  size: number; life: number; age: number; spin: number; axis: THREE.Vector3; flat: boolean;
}
interface Spawn extends Vec3 {
  vx: number; vy: number; vz: number; size: number; life: number; color: THREE.ColorRepresentation; flat?: boolean;
}

/** Instanced cosmetic fragments: ballistic with a floor bounce, no physics engine involved. */
export class Particles {
  private readonly mesh: THREE.InstancedMesh;
  private readonly pool: Particle[] = [];
  private next = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene, private readonly max = 700) {
    this.mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.8),
      new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.1 }), max);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) {
      this.pool.push({ x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0, size: 0, life: 0, age: 1, spin: 0, axis: new THREE.Vector3().randomDirection(), flat: false });
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, this.c.set(0xffffff));
    }
    scene.add(this.mesh);
  }

  spawn(o: Spawn): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const { color, flat = false, ...rest } = o;
    Object.assign(this.pool[i]!, rest, { flat, age: 0, spin: 4 + Math.random() * 12 });
    this.mesh.setColorAt(i, this.c.set(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  burst(at: Vec3, count: number, o: { speed: number; up: number; size: number; life: number; colors: number[] }): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, k = Math.random() * o.speed;
      this.spawn({
        x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * k, vz: Math.sin(a) * k, vy: Math.random() * o.up,
        size: o.size * (0.5 + Math.random()), life: o.life * (0.6 + Math.random() * 0.8), color: o.colors[i % o.colors.length]!,
      });
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      const p = this.pool[i]!;
      if (p.age >= p.life) continue;
      p.age += dt;
      p.vy -= GRAVITY * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.06 && p.vy < 0) { p.y = 0.06; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; p.spin *= 0.5; }
      const k = p.age >= p.life ? 0 : p.size * Math.min(1, (p.life - p.age) * 3);
      this.q.setFromAxisAngle(p.axis, p.age * p.spin);
      this.mesh.setMatrixAt(i, this.m.compose(this.p.set(p.x, p.y, p.z), this.q, this.s.set(k, k, p.flat ? k * 0.15 : k)));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Soft camera-facing puffs for tyre smoke and landing dust. */
export class Smoke {
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly data: Float32Array;
  private readonly alpha: Float32Array;
  private readonly tint: Float32Array;
  private readonly puffs: { vx: number; vy: number; vz: number; age: number; life: number; size: number; opacity: number }[] = [];
  private next = 0;

  constructor(scene: THREE.Scene, private readonly max = 160) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.data = new Float32Array(max * 4);
    this.alpha = new Float32Array(max);
    this.geo.setAttribute('puff', new THREE.InstancedBufferAttribute(this.data, 4));
    this.geo.setAttribute('alpha', new THREE.InstancedBufferAttribute(this.alpha, 1));
    this.tint = new Float32Array(max * 3);
    this.geo.setAttribute('tint', new THREE.InstancedBufferAttribute(this.tint, 3));
    for (let i = 0; i < max; i++) this.puffs.push({ vx: 0, vy: 0, vz: 0, age: 1, life: 0, size: 0, opacity: 0 });
    const mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 puff; attribute float alpha; attribute vec3 tint; varying vec2 p; varying float a; varying vec3 c;
        void main(){ p = position.xy * 2.; a = alpha; c = tint; vec4 v = viewMatrix * vec4(puff.xyz, 1.); v.xy += position.xy * puff.w; gl_Position = projectionMatrix * v; }`,
      fragmentShader: `varying vec2 p; varying float a; varying vec3 c;
        void main(){ float k = max(0., 1. - dot(p,p)); gl_FragColor = vec4(c, min(1., k * a)); }`,
    }));
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  puff(at: Vec3, vx: number, vy: number, vz: number, size: number, life: number, color: [number, number, number] = [0.93, 0.92, 0.9], opacity = 0.42): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.tint.set(color, i * 3);
    this.geo.getAttribute('tint').needsUpdate = true;
    this.data.set([at.x, at.y, at.z, size], i * 4);
    Object.assign(this.puffs[i]!, { vx, vy, vz, size, life, age: 0, opacity });
  }
  ring(at: Vec3, speed: number): void {
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      this.puff({ x: at.x, y: 0.4, z: at.z }, Math.cos(a) * speed, 1, Math.sin(a) * speed, 1.6, 0.8);
    }
  }
  /** Fireball first, a little dark smoke after, both gone within a second or so. */
  fireball(at: Vec3): void {
    const r = () => Math.random() - 0.5;
    for (let i = 0; i < 7; i++) this.puff({ x: at.x + r() * 2, y: at.y + 1 + r(), z: at.z + r() * 2 }, r() * 5, 3 + Math.random() * 5, r() * 5, 2.2, 1.1, [0.2, 0.18, 0.18], 0.5);
    for (let i = 0; i < 12; i++) {
      const hot = Math.random();
      this.puff({ x: at.x + r(), y: at.y + 0.5, z: at.z + r() }, r() * 17, Math.random() * 10, r() * 17, 2.4 + Math.random() * 1.6, 0.35 + Math.random() * 0.3, [1, 0.35 + hot * 0.5, 0.05 + hot * 0.25], 2.2);
    }
  }
  update(dt: number): void {
    this.puffs.forEach((p, i) => {
      if (p.age >= p.life) { this.alpha[i] = 0; return; }
      p.age += dt;
      const k = p.age / p.life, drag = Math.exp(-2.5 * dt);
      p.vx *= drag; p.vz *= drag;
      this.data[i * 4]! += p.vx * dt;
      this.data[i * 4 + 1]! += p.vy * dt;
      this.data[i * 4 + 2]! += p.vz * dt;
      this.data[i * 4 + 3] = p.size * (1 + 2 * k);
      this.alpha[i] = Math.max(0, p.opacity * (1 - k));
    });
    this.geo.getAttribute('puff').needsUpdate = true;
    this.geo.getAttribute('alpha').needsUpdate = true;
  }
}
