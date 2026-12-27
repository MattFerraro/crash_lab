import * as THREE from 'three';
import { BANK_HEIGHT } from '../sim/arena';
import { ARENA, LIP_Z, RAMPS } from '../sim/data';
import { buildAttractions } from './attractions';
import { canvasTexture as canvas, FollowLight, type World } from './world';

/** Sweeps a profile of [outward offset, height] points around the oval. */
function ovalSweep(profile: [number, number][], segments = 128): THREE.BufferGeometry {
  const v: number[] = [], t: number[] = [], uv: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const nx = c / ARENA.halfX, nz = s / ARENA.halfZ, n = Math.hypot(nx, nz);
    profile.forEach(([out, y], j) => {
      v.push(c * ARENA.halfX + (nx / n) * out, y, s * ARENA.halfZ + (nz / n) * out);
      uv.push(i, j / (profile.length - 1));
    });
  }
  const m = profile.length;
  for (let i = 0; i < segments; i++) for (let j = 0; j < m - 1; j++) {
    const a = i * m + j, b = a + m;
    t.push(a, a + 1, b + 1, a, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(t);
  g.computeVertexNormals();
  return g;
}

export class Stage implements World {
  readonly scene = new THREE.Scene();
  private readonly sun: FollowLight;
  private readonly time = { value: 0 };
  private readonly cheer = { value: 0 };
  private readonly attractions: { pulse: (t: number) => void };

  constructor(renderer: THREE.WebGLRenderer) {
    const { scene } = this;
    scene.fog = new THREE.Fog(0xbfdcf2, 260, 1100);
    const sky = this.sky();
    scene.add(sky);
    this.environment(renderer);

    scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x8a7a66, 0.5));
    this.sun = new FollowLight(scene, 0xfff1d8, 2.9, new THREE.Vector3(55, 95, 40));

    this.ground();
    this.attractions = buildAttractions(scene);
    this.scoreboard();
    this.stands();
    this.mountains();
  }

  update(dt: number, focus: THREE.Vector3): void {
    this.time.value += dt;
    this.attractions.pulse(this.time.value);
    this.cheer.value = Math.max(0, this.cheer.value - dt * 0.4);
    this.sun.follow(focus);
  }
  excite(): void { this.cheer.value = 1; }

  private sky(): THREE.Mesh {
    return new THREE.Mesh(
      new THREE.SphereGeometry(1500, 24, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: `varying vec3 d; void main(){ float h = max(normalize(d).y, 0.);
          vec3 c = mix(vec3(.62,.82,.96), vec3(.09,.36,.80), pow(h, .55)); gl_FragColor = vec4(c,1.); }`,
      }),
    );
  }

  /** A little studio: sky gradient plus softboxes, prefiltered once for glossy paint. */
  private environment(renderer: THREE.WebGLRenderer): void {
    const s = new THREE.Scene();
    s.add(this.sky());
    const box = (color: number, k: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) }));
      m.position.set(x, y, z);
      s.add(m);
    };
    box(0xffffff, 14, 0, 60, 0, 70, 2, 14);
    box(0xfff0d0, 10, 60, 40, 30, 10, 26, 26);
    box(0x99a0a8, 0.8, 0, -12, 0, 400, 2, 400);
    box(0x404a5a, 1, 0, 4, -160, 400, 22, 4);
    box(0x404a5a, 1, 0, 4, 160, 400, 22, 4);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(s, 0.02, 0.1, 2000).texture;
    this.scene.environmentIntensity = 0.6;
    pmrem.dispose();
  }

  private ground(): void {
    const concrete = canvas(512, 512, (g) => {
      g.fillStyle = '#6d7a80';
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '30,40,50'},${Math.random() * 0.07})`;
        g.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 4, 1 + Math.random() * 4);
      }
      g.strokeStyle = 'rgba(30,38,46,.55)';
      g.lineWidth = 3;
      g.strokeRect(0, 0, 512, 512);
    });
    concrete.wrapS = concrete.wrapT = THREE.RepeatWrapping;
    concrete.repeat.set(620 / 16, 500 / 16);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(620, 500), new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.95, envMapIntensity: 0.5 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const paint = (color: number, x: number, z: number, w: number, d: number, y = 0.02) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    };
    const { z: baseZ, width } = RAMPS.main;
    const top = ARENA.start.z + 7, mid = (top + baseZ) / 2;
    paint(0x3d4650, 0, mid, width, top - baseZ, 0.015);
    for (const s of [-1, 1]) paint(0xffffff, s * (width / 2 - 0.4), mid, 0.5, top - baseZ);
    const checks = canvas(256, 64, (g) => {
      for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) {
        g.fillStyle = (x + y) % 2 ? '#111' : '#fff';
        g.fillRect(x * 16, y * 16, 16, 16);
      }
    });
    const line = paint(0xffffff, 0, ARENA.start.z - 4.5, width - 2, 3.5, 0.03);
    (line.material as THREE.MeshStandardMaterial).map = checks;
    // Pin deck: a big wooden lane, so the pins read as bowling from the lip.
    const deck = canvas(256, 512, (g) => {
      for (let x = 0; x < 16; x++) {
        g.fillStyle = ['#e0a85c', '#d99c4e', '#e6b26a', '#d4954a'][(x * 7) % 4]!;
        g.fillRect(x * 16, 0, 16, 512);
        g.fillStyle = 'rgba(90,50,10,.35)';
        g.fillRect(x * 16, 0, 1, 512);
      }
      g.fillStyle = '#c8322b';
      for (let i = 0; i < 7; i++) {
        const x = 32 + i * 32, y = 420 - Math.abs(3 - i) * -18;
        g.beginPath(); g.moveTo(x, y - 24); g.lineTo(x + 9, y + 12); g.lineTo(x - 9, y + 12); g.fill();
      }
    });
    const lane = paint(0xffffff, 0, LIP_Z - ARENA.pins.pastLip - 6, 24, 56, 0.02);
    (lane.material as THREE.MeshStandardMaterial).map = deck;

    const chevrons = canvas(128, 256, (g) => {
      g.strokeStyle = '#ffd21f'; g.lineWidth = 26; g.lineJoin = 'miter';
      for (const y of [100, 228]) { g.beginPath(); g.moveTo(8, y); g.lineTo(64, y - 62); g.lineTo(120, y); g.stroke(); }
    });
    const len = 25;
    for (const x of [-6, 0, 6]) {
      const m = paint(0xffffff, x, baseZ + len / 2, 3.6, len - 2, 0.04).material as THREE.MeshStandardMaterial;
      m.map = chevrons; m.transparent = true; m.emissive.set(0xffb000); m.emissiveMap = chevrons; m.emissiveIntensity = 0.5;
    }
  }

  private scoreboard(): void {
    const g = ARENA.glass, z = LIP_Z - g.pastLip;
    const steel = new THREE.MeshStandardMaterial({ color: 0x23456e, metalness: 0.6, roughness: 0.35 });
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.2, g.top + 2, 1.2), steel);
      post.position.set(s * (g.width / 2 + 0.9), g.top / 2 + 1, z);
      post.castShadow = true;
      this.scene.add(post);
    }
    const sign = canvas(1024, 160, (c) => {
      c.fillStyle = '#10243f'; c.fillRect(0, 0, 1024, 160);
      c.fillStyle = '#ffd21f'; c.font = '900 118px "Arial Black", Impact, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('CRASH LAB', 512, 86);
    });
    const board = new THREE.Mesh(new THREE.BoxGeometry(g.width + 3, 3.6, 1), [steel, steel, steel, steel,
      new THREE.MeshStandardMaterial({ map: sign, emissiveMap: sign, emissive: 0xffffff, emissiveIntensity: 0.5 }), steel]);
    board.position.set(0, g.top + 3.4, z);
    board.castShadow = true;
    this.scene.add(board);
  }

  private stands(): void {
    const B = BANK_HEIGHT, base = B + 3;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      this.scene.add(m);
    };
    const wall = canvas(64, 32, (g) => {
      g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, 64, 32);
      g.fillStyle = '#d92b2b'; g.fillRect(0, 0, 32, 32);
    });
    wall.wrapS = THREE.RepeatWrapping;
    add(ovalSweep([[0.05, B - 0.1], [0.05, B + 1], [0.8, B + 1]]), new THREE.MeshStandardMaterial({ map: wall, roughness: 0.5, side: THREE.DoubleSide }));
    add(ovalSweep([[0.8, B + 1], [0.8, B + 3], [3, B + 3]]), new THREE.MeshStandardMaterial({ color: 0x2b5c94, roughness: 0.6, side: THREE.DoubleSide }));
    const rows = 14, depth = 2.6, rise = 1.7;
    const steps: [number, number][] = [];
    for (let r = 0; r < rows; r++) steps.push([3 + r * depth, base + r * rise], [3 + (r + 1) * depth, base + r * rise]);
    const back = 3 + rows * depth;
    steps.push([back, base + rows * rise + 3], [back + 2, base + rows * rise + 3], [back + 2, 0]);
    add(ovalSweep(steps, 96), new THREE.MeshStandardMaterial({ color: 0x9aa7b5, roughness: 0.9, flatShading: true, side: THREE.DoubleSide }));

    // Crowd: one draw call, bobbing in the vertex shader.
    const count = 5200;
    const mat = new THREE.MeshLambertMaterial();
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.time;
      s.uniforms.uCheer = this.cheer;
      s.vertexShader = `uniform float uTime; uniform float uCheer;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
        transformed.y += max(0., sin(uTime * (4. + 5. * uCheer) + ph)) * (.12 + .75 * uCheer);`);
    };
    const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.75, 1.3, 0.6), mat, count);
    const m = new THREE.Matrix4(), color = new THREE.Color();
    const colors = [0xff4d3d, 0xffc928, 0x35b5ff, 0xffffff, 0x4bd06b, 0xff7ac0, 0x7a5cff, 0x28334a];
    for (let i = 0; i < count; i++) {
      const row = Math.floor(Math.random() * rows), a = Math.random() * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a), nx = c / ARENA.halfX, nz = s / ARENA.halfZ, n = Math.hypot(nx, nz);
      const out = 3 + (row + 0.5) * depth;
      m.makeRotationY(-a).setPosition(c * ARENA.halfX + (nx / n) * out, base + 0.65 + row * rise, s * ARENA.halfZ + (nz / n) * out);
      crowd.setMatrixAt(i, m);
      crowd.setColorAt(i, color.set(colors[i % colors.length]!));
    }
    this.scene.add(crowd);

    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.7, 1.1, 58, 8), new THREE.MeshStandardMaterial({ color: 0xd5dbe2, roughness: 0.5 }), 8);
    const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(15, 8, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3cf, emissiveIntensity: 0.9 }), 8);
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      const x = Math.cos(a) * (ARENA.halfX + 46), z = Math.sin(a) * (ARENA.halfZ + 46);
      poles.setMatrixAt(i, m.makeTranslation(x, 29, z));
      lamps.setMatrixAt(i, m.makeRotationY(Math.atan2(x, z)).setPosition(x, 60, z));
    }
    this.scene.add(poles, lamps);
  }

  private mountains(): void {
    const v: number[] = [], t: number[] = [], n = 140;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const h = 70 + 55 * Math.sin(a * 5 + 1) * Math.sin(a * 3) + 32 * Math.sin(a * 17) + 18 * Math.sin(a * 41);
      v.push(Math.cos(a) * 950, -10, Math.sin(a) * 950, Math.cos(a) * 1050, Math.max(35, h) + 45, Math.sin(a) * 1050);
      if (i < n) t.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(t);
    this.scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x7d9cc0, side: THREE.DoubleSide, fog: false })));
  }
}
