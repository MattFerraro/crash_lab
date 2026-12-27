import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bankMesh, halfpipeMesh, loopMesh, loopPoint, rampMesh, type MeshData } from '../sim/arena';
import { ARENA, HALFPIPE, LOOP, RAMPS, STRIPS, rampLength, rampPoint, type RampSpec } from '../sim/data';

export function geometry({ vertices, indices }: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  return g;
}

type Paint = (x: number, y: number, z: number, out: THREE.Color, index: number) => void;
/** A colour per triangle, or per quad for sheets, so stripes stay crisp and need no textures. */
function painted(source: THREE.BufferGeometry, paint: Paint, smooth = false, quads = false): THREE.BufferGeometry {
  if (smooth) source.computeVertexNormals();
  const g = source.index ? source.toNonIndexed() : source;
  if (!smooth) g.computeVertexNormals();
  const p = g.getAttribute('position'), colors = new Float32Array(p.count * 3), c = new THREE.Color();
  const n = quads ? 6 : 3;
  for (let i = 0; i < p.count; i += n) {
    let x = 0, y = 0, z = 0;
    for (let k = i; k < i + n; k++) { x += p.getX(k) / n; y += p.getY(k) / n; z += p.getZ(k) / n; }
    paint(x, y, z, c, i / n);
    for (let k = 0; k < n; k++) c.toArray(colors, (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** A thin painted patch lying on a ramp. */
function decal(r: RampSpec, u0: number, u1: number, d0: number, d1: number, color: number, lift = 0.04): THREE.BufferGeometry {
  const n = Math.max(1, Math.ceil((d1 - d0) / 1.5)), v: number[] = [], t: number[] = [];
  for (let i = 0; i <= n; i++) {
    const d = d0 + ((d1 - d0) * i) / n;
    for (const u of [u0, u1]) { const [x, y, z] = rampPoint(r, d, u); v.push(x, y + lift, z); }
    if (i < n) t.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
  }
  return painted(geometry({ vertices: new Float32Array(v), indices: new Uint32Array(t) }), (_x, _y, _z, c) => c.set(color));
}

function rampParts(r: RampSpec): THREE.BufferGeometry[] {
  const w = r.width / 2, len = rampLength(r), edge = Math.min(1.2, r.width * 0.07);
  const side = new THREE.Color(r.color).multiplyScalar(0.62);
  const parts = [
    painted(geometry(rampMesh(r, 24)), (x, y, z, c) => {
      const d = -(x - r.x) * Math.sin(r.yaw) - (z - r.z) * Math.cos(r.yaw), u = (x - r.x) * Math.cos(r.yaw) - (z - r.z) * Math.sin(r.yaw);
      const onTop = Math.abs(y - rampPoint(r, Math.min(d, len), u)[1]) < 0.15 && d < len - 0.01;
      c.copy(onTop ? new THREE.Color(r.color) : side);
    }),
    decal(r, -w, -w + edge, 0, len, 0xffffff), decal(r, w - edge, w, 0, len, 0xffffff),
  ];
  const checks = Math.round(r.width / 2), step = r.width / checks;
  for (let i = 0; i < checks; i++) parts.push(decal(r, -w + i * step, -w + (i + 1) * step, len - 1.4, len, i % 2 ? 0xffffff : 0x15181c, 0.06));
  if (r.id === 'chute') return parts;
  for (const u of r.width > 14 ? [-r.width / 4, 0, r.width / 4] : [0]) {
    for (let d = 3; d < len - 5; d += 6) parts.push(decal(r, u - 0.45, u + 0.45, d, d + 3, 0xffffff));
  }
  return parts;
}

const boxAt = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) =>
  painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), (_x, _y, _z, c) => c.set(color));

export function buildAttractions(scene: THREE.Scene): { pulse: (t: number) => void } {
  const enamel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide });
  const add = (parts: THREE.BufferGeometry[], material: THREE.Material = enamel, cast = true) => {
    const clean = parts.map((p) => {
      const g = p.index ? p.toNonIndexed() : p;
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name);
      return g;
    });
    const m = new THREE.Mesh(mergeGeometries(clean), material);
    m.castShadow = cast;
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };

  // One mesh per zone, so whole attractions can be culled.
  add(rampParts(RAMPS.main));
  add(rampParts(RAMPS.ski));
  add([...rampParts(RAMPS.westA), ...rampParts(RAMPS.westB)]);
  add([...rampParts(RAMPS.roller), ...rampParts(RAMPS.eastB)]);
  const chute: RampSpec = RAMPS.chute, len = rampLength(chute), rails: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) for (let i = 0; i < 14; i++) {
    const [x, y, z] = rampPoint(chute, ((i + 0.5) / 14) * len, s * (chute.width / 2 - 0.15));
    rails.push(painted(new THREE.BoxGeometry(0.3, 1, len / 14 + 0.1).rotateX(-chute.lipAngle).translate(x, y + 0.5, z), (_x, _y, _z, c) => c.set(i % 2 ? 0xffffff : 0xffc21a)));
  }
  add([...rampParts(chute), ...rails]);

  // Halfpipe: blue bowl, white hill, bright lip.
  const h = HALFPIPE;
  add([painted(geometry(halfpipeMesh()).translate(0, 0.05, 0), (_x, y, z, c, index) => {
    // Columns across: 10 of hill, 1 of deck, 33 of bowl, then the same mirrored.
    const column = index % 55;
    if (column < 10 || column > 44) c.set(Math.floor((z + 200) / 7.33) % 2 ? 0xeef3f8 : 0xdde6ef);
    else if (column === 10 || column === 44) c.set(0xffc21a);
    else if (y > h.radius * 0.72) c.set(0x7fd0ff);
    else c.set(Math.floor((z + 200) / 11) % 2 ? 0x1c86e8 : 0x1573d1);
  }, true, true)]);

  add([painted(geometry(bankMesh(192, 8)), (x, y, z, c) => {
    const k = Math.floor((Math.atan2(z / ARENA.halfZ, x / ARENA.halfX) / (Math.PI * 2) + 1) * 64);
    if (y > 7.2) c.set(k % 2 ? 0xffffff : 0xd92b2b);
    else if (y > 0.35) c.set(k % 2 ? 0x46525e : 0x3e4954);
    else c.set(0x55616c);
  }, true, true)], enamel, false);

  // Loop: ribbon, edge tubes, outriggers.
  const tube = (lateral: number) => {
    const pts = Array.from({ length: 65 }, (_, i) => new THREE.Vector3(...loopPoint((i / 64) * Math.PI * 2, lateral)));
    return painted(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 128, 0.32, 6), (_x, _y, _z, c) => c.set(0xffffff), true);
  };
  const ribs: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    ribs.push(boxAt(0.9, LOOP.radius * 2 + 2, 0.9, LOOP.x + s * 13, LOOP.radius + 1, LOOP.z, 0x23456e));
    ribs.push(boxAt(0.9, 0.9, 12, LOOP.x + s * 13, 0.45, LOOP.z, 0x23456e));
  }
  ribs.push(boxAt(27, 1, 1, LOOP.x, LOOP.radius * 2 + 1.7, LOOP.z, 0x23456e));
  add([painted(geometry(loopMesh()), (_x, y, z, c) => {
    const t = Math.atan2(LOOP.z - z, LOOP.radius - y);
    c.set(Math.floor((t + 7) * 4) % 2 ? 0xff6a13 : 0xff8a2b);
  }, true, true), tube(-LOOP.width / 2), tube(LOOP.width / 2), ...ribs]);

  // Glowing chevrons on every booster strip that is not already painted.
  const arrows: THREE.BufferGeometry[] = [];
  for (const s of STRIPS.slice(1)) {
    const shape = new THREE.Shape([[0, 1.6], [2.4, -0.6], [2.4, -1.8], [0, 0.4], [-2.4, -1.8], [-2.4, -0.6]].map(([x, y]) => new THREE.Vector2(x, y)));
    const flat = s.yaw === 0 ? s.length : 38;
    for (let d = 4; d < flat; d += 7) {
      arrows.push(painted(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).rotateY(s.yaw).translate(s.x - Math.sin(s.yaw) * d, 0.05, s.z - Math.cos(s.yaw) * d), (_x, _y, _z, c) => c.set(0xffd21f)));
    }
  }
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  add(arrows, glow, false);
  return { pulse: (t) => glow.color.setScalar(0.85 + 0.25 * Math.sin(t * 5)) };
}
