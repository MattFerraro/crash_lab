import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { deckRect, KEYS, PARK, PIECES, roadAt, SCALE, SLABS, SLIDES, SPIKES, type Piece } from '../sim/stunt';
import { geometry } from './attractions';
import { canvasTexture, FollowLight, type World } from './world';

/** One real metre, in plan units: for details that should not grow with the park. */
const M = 1 / SCALE;
const { halfX: W, halfZ: D, deck, rim } = PARK;

/** Deterministic noise, so the place looks the same every time. */
function random(seed: number): () => number { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

function cobble(g: CanvasRenderingContext2D, size: number): void {
  const n = 5, rnd = random(9), pts = Array.from({ length: n * n }, (_, i) => [((i % n) + 0.2 + rnd() * 0.6) / n, (Math.floor(i / n) + 0.2 + rnd() * 0.6) / n, rnd()] as const);
  const img = g.createImageData(size, size), m = 0.07;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let a = 9, b = 9, tint = 0;
    for (const [px, py, k] of pts) {
      const d = Math.hypot(((u - px + 1.5) % 1) - 0.5, ((v - py + 1.5) % 1) - 0.5);
      if (d < a) { b = a; a = d; tint = k; } else if (d < b) b = d;
    }
    const seam = Math.min(1, (b - a) * 16), edge = Math.min(u, v, 1 - u, 1 - v);
    let c = [130 + seam * (66 + tint * 26), 132 + seam * (88 + tint * 18), 158 + seam * (78 + tint * 10)];
    if (edge < m) { const k = 1 - edge / m; c = [128 - 62 * k, 108 - 64 * k, 206 - 60 * k]; }
    img.data.set([c[0]!, c[1]!, c[2]!, 255], (y * size + x) * 4);
  }
  g.putImageData(img, 0, 0);
}
function speckle(g: CanvasRenderingContext2D, size: number, base: string, marks: string[], count: number, big: number): void {
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  const rnd = random(4);
  for (let i = 0; i < count; i++) {
    g.fillStyle = marks[i % marks.length]!;
    g.globalAlpha = 0.05 + rnd() * 0.22;
    const x = rnd() * size, y = rnd() * size, w = 2 + rnd() * big, h = 2 + rnd() * big * 0.5;
    for (const dx of [0, -size]) for (const dy of [0, -size]) { g.beginPath(); g.ellipse(x + dx, y + dy, w, h, rnd() * 3, 0, 7); g.fill(); }
  }
  g.globalAlpha = 1;
}
const repeat = (t: THREE.Texture) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };

export class ParkStage implements World {
  readonly scene = new THREE.Scene();
  /** Built in the same plan units as the simulation's layout, then blown up as one. */
  private readonly plan = new THREE.Group();
  private readonly moon: FollowLight;
  private readonly flags: THREE.Mesh[] = [];
  private readonly beacons: THREE.MeshBasicMaterial;
  private t = 0;
  private party = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    const { scene } = this;
    scene.background = new THREE.Color(0x010104);
    scene.fog = new THREE.Fog(0x020207, 280, 1150);
    this.environment(renderer);
    scene.add(new THREE.HemisphereLight(0xdfe4ff, 0x6a6580, 1.5));
    this.moon = new FollowLight(scene, 0xffffff, 2.1, new THREE.Vector3(-40, 120, 50));
    this.plan.scale.setScalar(SCALE);
    scene.add(this.plan);
    this.stars();
    this.floors();
    this.pieces();
    this.walls();
    this.spikes();
    this.beacons = new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.goals();
  }

  update(dt: number, focus: THREE.Vector3): void {
    this.t += dt;
    this.party = Math.max(0, this.party - dt);
    this.moon.follow(focus);
    this.flags.forEach((f, i) => { f.rotation.y = Math.sin(this.t * 3 + i) * 0.25; });
    this.beacons.opacity = 0.14 + 0.05 * Math.sin(this.t * 3) + this.party * 0.1;
  }
  excite(): void { this.party = 1; }

  private environment(renderer: THREE.WebGLRenderer): void {
    const s = new THREE.Scene();
    s.background = new THREE.Color(0x0a0a18);
    const lamp = (c: number, k: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) }));
      m.position.set(x, y, z);
      s.add(m);
    };
    lamp(0xffffff, 9, 0, 60, 0, 90, 2, 16);
    lamp(0xb9a8ff, 5, 70, 25, 20, 4, 30, 60);
    lamp(0x8fd0ff, 5, -70, 25, -20, 4, 30, 60);
    lamp(0xb8c4e0, 0.7, 0, -12, 0, 400, 2, 400);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(s, 0.03, 0.1, 1000).texture;
    this.scene.environmentIntensity = 0.7;
    pmrem.dispose();
  }

  private stars(): void {
    const rnd = random(21), v: number[] = [];
    for (let i = 0; i < 1800; i++) {
      const a = rnd() * Math.PI * 2, y = 0.06 + rnd() * 0.94, r = Math.sqrt(1 - y * y);
      v.push(Math.cos(a) * r * 1200, y * 1200, Math.sin(a) * r * 1200);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    this.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false })));
  }

  /** A flat sheet whose texture is laid out in world metres, so neighbouring sheets line up. */
  private sheet(x0: number, x1: number, z0: number, z1: number, y: number, tile: number, material: THREE.Material): THREE.Mesh {
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
    const p = g.getAttribute('position'), uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (tile * M), -p.getZ(i) / (tile * M));
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = true;
    this.plan.add(m);
    return m;
  }

  private floors(): void {
    const X = W - rim.bank, Z = D - rim.bank;
    const tiles = new THREE.MeshStandardMaterial({ map: repeat(canvasTexture(256, 256, (g) => cobble(g, 256))), roughness: 0.5 });
    this.sheet(-X, X, deck.south, Z, 0.01, 12, tiles);
    this.sheet(-X, X, -Z, deck.north, 0.01, 12, tiles);
    this.sheet(-X, PARK.cave.west, deck.north, deck.south, deck.y + 0.02, 12, tiles);
    this.sheet(PARK.cave.east, X, deck.north, deck.south, deck.y + 0.02, 12, tiles);

    const discs = new THREE.MeshStandardMaterial({ roughness: 0.4, map: repeat(canvasTexture(256, 256, (g) => {
      g.fillStyle = '#b9d8dc'; g.fillRect(0, 0, 256, 256);
      for (const [x, y, r] of [[128, 128, 92], [0, 0, 70], [256, 0, 70], [0, 256, 70], [256, 256, 70]] as const) {
        g.fillStyle = '#05051c'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        g.fillStyle = '#1418a8'; g.beginPath(); g.arc(x, y, r * 0.84, 0, 7); g.fill();
      }
    })) });
    const c = deckRect;
    this.sheet(c.x0, c.x1, c.z0, c.z1, deck.y + 0.04, 34, discs);

    // The see-through deck: opaque bars, open squares, rock showing below.
    const grid = new THREE.MeshStandardMaterial({ alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.4, map: repeat(canvasTexture(256, 256, (g) => {
      g.clearRect(0, 0, 256, 256);
      g.strokeStyle = '#c4c6f4'; g.lineWidth = 9;
      for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 256); g.moveTo(0, i * 64); g.lineTo(256, i * 64); g.stroke(); }
      g.strokeStyle = '#8f86d8'; g.lineWidth = 34; g.strokeRect(0, 0, 256, 256);
    })) });
    this.sheet(PARK.cave.west, PARK.cave.east, deck.north, deck.south, deck.y + 0.02, 12, grid).castShadow = false;

    // Storey faces and cave walls, minus the grid.
    const stone = new THREE.MeshStandardMaterial({ color: 0x7d848c, roughness: 0.85, map: repeat(canvasTexture(256, 256, (g) => {
      speckle(g, 256, '#a8b0b6', ['#fff', '#59626a'], 900, 12);
      g.strokeStyle = '#4b5258'; g.lineWidth = 3;
      for (let i = 0; i < 4; i++) g.strokeRect(i % 2 ? -64 : 0, i * 64, 128, 64), g.strokeRect(i % 2 ? 64 : 128, i * 64, 128, 64);
    })) });
    for (const s of [SLABS.deckWest, SLABS.deckEast, SLABS.railNorth, SLABS.railSouth]) {
      const rail = s.y0 > 0, g = new THREE.BoxGeometry(s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0), uv = g.getAttribute('uv');
      const n = g.getAttribute('normal');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * (Math.abs(n.getX(i)) > 0.5 ? s.z1 - s.z0 : s.x1 - s.x0)) / (14 * M), (uv.getY(i) * (s.y1 - s.y0)) / (14 * M));
      const m = new THREE.Mesh(g, rail ? new THREE.MeshStandardMaterial({ color: 0xff1408, roughness: 0.4 }) : stone);
      // Stone stops short of the tiles laid over it, or the two would flicker at a distance.
      m.position.set((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2 - (rail ? 0 : 0.3), (s.z0 + s.z1) / 2);
      m.receiveShadow = true;
      this.plan.add(m);
    }
    const lintel = new THREE.MeshStandardMaterial({ color: 0x8f86d8, roughness: 0.5 });
    for (const z of [deck.south, deck.north]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(PARK.cave.east - PARK.cave.west, 0.9, 0.5), lintel);
      m.position.set((PARK.cave.east + PARK.cave.west) / 2, deck.y - 0.44, z);
      this.plan.add(m);
    }

    // Embossed floor letters.
    const letters = (word: string, x: number, z: number, y: number) => [...word].forEach((ch, i) => {
      const map = canvasTexture(256, 256, (g) => {
        g.fillStyle = '#8fc0e4'; g.fillRect(0, 0, 256, 256);
        g.font = '900 210px "Arial Rounded MT Bold", "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const [o, col] of [[-5, '#ffffff'], [5, '#3f6d94'], [0, '#a9d2ef']] as const) { g.fillStyle = col; g.fillText(ch, 128 + o, 140 + o); }
        g.strokeStyle = '#6a58b8'; g.lineWidth = 12; g.strokeRect(0, 0, 256, 256);
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, roughness: 0.4 }));
      m.position.set(x + i * 12, y + 0.03, z);
      m.receiveShadow = true;
      this.plan.add(m);
    });
    letters('CRASH', -138, 162, 0);
    letters('STUNT', -114, -42, 0);
  }

  private pieces(): void {
    const rockMap = repeat(canvasTexture(512, 512, (g) => speckle(g, 512, '#4c5a58', ['#93a39f', '#141b1c', '#6f807c', '#28312f'], 2600, 16)));
    const looks: Record<Piece['look'], THREE.MeshStandardMaterial> = {
      flat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, side: THREE.DoubleSide }),
      rock: new THREE.MeshStandardMaterial({ map: rockMap, roughness: 0.95, side: THREE.DoubleSide }),
      trench: new THREE.MeshStandardMaterial({ map: rockMap, roughness: 0.95, side: THREE.DoubleSide, color: 0xb0b8b8 }),
      road: new THREE.MeshStandardMaterial({ color: 0x707880, roughness: 0.8, side: THREE.DoubleSide }),
      bank: new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide, map: repeat(canvasTexture(256, 256, (g) => speckle(g, 256, '#a9bdbf', ['#e8f4f4', '#6d8285'], 900, 22))) }),
      grass: new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide, map: repeat(canvasTexture(256, 256, (g) => speckle(g, 256, '#1f7a28', ['#4fc04a', '#0c3d14', '#2f9a35'], 1500, 10))) }),
    };
    const color = new THREE.Color(), n = new THREE.Vector3();
    const flats: THREE.BufferGeometry[][] = [[], [], []]; // south floor, deck, north floor
    for (const piece of PIECES) {
      let g = geometry(piece.mesh).scale(M, M, M); // pieces arrive in metres
      if (piece.look !== 'flat') {
        g.computeVertexNormals();
        const p = g.getAttribute('position'), uv = new Float32Array(p.count * 2);
        for (let i = 0; i < p.count; i++) uv.set([(p.getX(i) / 22 + p.getY(i) / 40) * SCALE, (p.getZ(i) / 22 + p.getY(i) / 40) * SCALE], i * 2);
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        this.add(g, looks[piece.look], piece.look === 'rock');
        continue;
      }
      // Dark at the foot, blazing at the top, like the originals.
      g = g.toNonIndexed();
      g.computeVertexNormals();
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!, p = g.getAttribute('position'), normal = g.getAttribute('normal'), c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        n.fromBufferAttribute(normal, i);
        const k = 0.42 + 0.58 * Math.sqrt((p.getY(i) - min.y) / Math.max(0.5, max.y - min.y));
        color.set(piece.side !== undefined && Math.abs(n.y) < 0.02 ? piece.side : piece.color).multiplyScalar(k).toArray(c, i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      const z = (min.z + max.z) / 2;
      flats[z > deck.south ? 0 : z > deck.north ? 1 : 2]!.push(g);
    }
    for (const zone of flats) this.add(mergeGeometries(zone), looks.flat, true);

    // Red dashes round the rim road.
    const quads: number[] = [], w = 0.45, X = W - 13, Z = D - 13;
    const quad = (a: number[], b: number[], c: number[], d: number[]) => quads.push(...a, ...b, ...c, ...a, ...c, ...d);
    const lift = (z: number) => roadAt(z) + 0.06;
    for (const s of [-1, 1]) {
      for (let z = -Z + 4; z < Z - 4; z += 5.5) quad([s * X - w, lift(z), z], [s * X - w, lift(z + 2.2), z + 2.2], [s * X + w, lift(z + 2.2), z + 2.2], [s * X + w, lift(z), z]);
      for (let x = -X + 4; x < X - 4; x += 5.5) quad([x, lift(Z), s * Z - w], [x, lift(Z), s * Z + w], [x + 2.2, lift(Z), s * Z + w], [x + 2.2, lift(Z), s * Z - w]);
    }
    const dash = new THREE.BufferGeometry();
    dash.setAttribute('position', new THREE.Float32BufferAttribute(quads, 3));
    dash.computeVertexNormals();
    this.add(dash, new THREE.MeshBasicMaterial({ color: 0xd01010, side: THREE.DoubleSide }), false);
  }
  private add(g: THREE.BufferGeometry, m: THREE.Material, cast: boolean): void {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    this.plan.add(mesh);
  }

  private walls(): void {
    const map = repeat(canvasTexture(256, 256, (g) => {
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#8d8a88'); grad.addColorStop(1, '#b9b6b4');
      g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#4a4848'; g.lineWidth = 6; g.strokeRect(0, 0, 256, 256);
      g.fillStyle = '#dedbd8'; g.fillRect(3, 5, 250, 5);
      g.fillStyle = '#5a5654';
      for (let i = 0; i < 6; i++) for (const y of [24, 232]) { g.beginPath(); g.arc(22 + i * 42, y, 5, 0, 7); g.fill(); }
    }));
    const high = 40;
    const wall = (len: number, x: number, z: number, ry: number) => {
      const t = map.clone();
      t.repeat.set(len / (14 * M), high / (10 * M));
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, high), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0.2 }));
      m.position.set(x, high / 2, z);
      m.rotation.y = ry;
      this.plan.add(m);
    };
    wall(D * 2, -W, 0, Math.PI / 2);
    wall(D * 2, W, 0, -Math.PI / 2);
    wall(W * 2, 0, -D, 0);
    wall(W * 2, 0, D, Math.PI);
  }

  private spikes(): void {
    const rnd = random(33), rows = 50, mesh = new THREE.InstancedMesh(new THREE.ConeGeometry(0.55 * M, 2.6 * M, 4).translate(0, 1.1 * M, 0), new THREE.MeshStandardMaterial({ color: 0xffa6dc, roughness: 0.3, emissive: 0x501038 }), rows * 7);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < rows * 7; i++) {
      const x = SPIKES.x0 + 2 + ((Math.floor(i / 7) + rnd() * 0.6) * (SPIKES.x1 - SPIKES.x0 - 4)) / rows, z = SPIKES.z + ((i % 7) - 3) * 1.35 + (rnd() - 0.5) * 0.7;
      mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, deck.y, z), q.setFromEuler(e.set((rnd() - 0.5) * 0.9, rnd() * 3, (rnd() - 0.5) * 0.9)), new THREE.Vector3(1, 0.7 + rnd() * 0.5, 1)));
    }
    mesh.castShadow = true;
    this.plan.add(mesh);
  }

  /** Flag gates over the slides, and a soft column of light over each key. */
  private goals(): void {
    const pole = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    for (const [slide, color] of [[SLIDES.yellow, 0xff1010], [SLIDES.orange, 0x1a30ff]] as const) for (const s of [-1, 1]) {
      const z = slide.z + (slide.z === deck.south ? -1 : 1);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22 * M, 0.22 * M, 7, 10), pole);
      p.position.set(slide.x + s * 9, deck.y + 3.5, z);
      const f = new THREE.Mesh(new THREE.PlaneGeometry(3.4 * M, 2 * M).translate(1.7 * M, 0, 0), new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.35 }));
      f.position.set(slide.x + s * 9, deck.y + 6.4, z);
      this.flags.push(f);
      this.plan.add(p, f);
    }
    const beam = new THREE.CylinderGeometry(1.6, 1.6, 26, 16, 1, true);
    const beams = new THREE.InstancedMesh(beam, this.beacons, KEYS.length);
    KEYS.forEach((k, i) => beams.setMatrixAt(i, new THREE.Matrix4().makeTranslation(k.x, k.y + 14, k.z)));
    this.plan.add(beams);
  }
}
