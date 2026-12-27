import RAPIER from '@dimforge/rapier3d-compat';
import { ARENA, GROUPS, HALFPIPE, LIP_Z, LOOP, NO_SPAWN, RAMPS, rampLength, rampPoint, type RampSpec } from './data';

export interface MeshData { vertices: Float32Array; indices: Uint32Array }

/** Joins rows of equally many points into a sheet. Shared by collision and rendering. */
export function sheet(rows: number[][][]): MeshData {
  const m = rows[0]!.length, t: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < m - 1; j++) {
    const a = i * m + j, b = a + m;
    t.push(a, a + 1, b + 1, a, b + 1, b);
  }
  return { vertices: new Float32Array(rows.flat(2)), indices: new Uint32Array(t) };
}

/** A closed-sided ramp: down one flank, across the surface, down the other, plus a back wall. */
export function rampMesh(r: RampSpec, segments = 48): MeshData {
  const w = r.width / 2, length = rampLength(r), y = r.y ?? 0;
  const rows: number[][][] = [];
  for (let i = 0; i <= segments; i++) {
    const d = (i / segments) * length;
    const l = rampPoint(r, d, -w), c = rampPoint(r, d, w);
    rows.push([[l[0], y, l[2]], l, c, [c[0], y, c[2]]]);
  }
  const mesh = sheet(rows), e = segments * 4;
  return { vertices: mesh.vertices, indices: new Uint32Array([...mesh.indices, e, e + 1, e + 2, e, e + 2, e + 3]) };
}

export function halfpipeMesh(h: typeof HALFPIPE = HALFPIPE): MeshData {
  const along = 60, arc = 16, length = h.fromZ - h.toZ;
  const rows: number[][][] = [];
  for (let i = 0; i <= along; i++) {
    const d = (i / along) * length;
    // The walls grow out of the ground at both ends, so there is no edge to hit.
    const k = Math.min(1, Math.min(d, length - d) / h.flare);
    const angle = (Math.PI / 2) * (k * k * (3 - 2 * k));
    const row: number[][] = [];
    const lip = h.radius * (1 - Math.cos(angle)), edge = h.flat + h.radius * Math.sin(angle) + h.deck;
    // Outside, a smooth hill up to the deck: nothing to wedge under, and another way in.
    const hill = (side: number, i: number) => {
      const t = i / 10;
      return [h.x + side * (edge + h.slope * (1 - t)), lip * t * t * (3 - 2 * t), h.fromZ - d];
    };
    for (let i = 0; i <= 10; i++) row.push(hill(-1, i));
    for (let j = -arc; j <= arc; j++) {
      const a = (Math.abs(j) / arc) * angle, side = j < 0 ? -1 : 1;
      if (j === 0) { row.push([h.x - h.flat, 0, h.fromZ - d], [h.x + h.flat, 0, h.fromZ - d]); continue; }
      row.push([h.x + side * (h.flat + h.radius * Math.sin(a)), h.radius * (1 - Math.cos(a)), h.fromZ - d]);
    }
    for (let i = 10; i >= 0; i--) row.push(hill(1, i));
    rows.push(row);
  }
  return sheet(rows);
}

/** Point on the oval, `out` metres outside the arena edge. */
export function ovalPoint(angle: number, out: number, y: number): [number, number, number] {
  const c = Math.cos(angle), s = Math.sin(angle), nx = c / ARENA.halfX, nz = s / ARENA.halfZ, n = Math.hypot(nx, nz);
  return [c * ARENA.halfX + (nx / n) * out, y, s * ARENA.halfZ + (nz / n) * out];
}
export const BANK_HEIGHT = ARENA.bank.radius * (1 - Math.cos(ARENA.bank.angle));
export const BANK_WIDTH = ARENA.bank.radius * Math.sin(ARENA.bank.angle);
export function bankMesh(segments = 240, arc = 12): MeshData {
  const { radius, angle } = ARENA.bank;
  return sheet(Array.from({ length: segments + 1 }, (_, i) => Array.from({ length: arc + 1 }, (_, j) => {
    const a = (j / arc) * angle;
    return ovalPoint((i / segments) * Math.PI * 2, radius * Math.sin(a) - BANK_WIDTH, radius * (1 - Math.cos(a)));
  })));
}

/** Loop centreline by angle: 0 and 2π are both on the ground, `shift` apart, heading north. */
export function loopPoint(theta: number, lateral = 0): [number, number, number] {
  return [
    LOOP.x + LOOP.shift * (theta / (Math.PI * 2) - 0.5) + lateral,
    LOOP.radius * (1 - Math.cos(theta)), LOOP.z - LOOP.radius * Math.sin(theta),
  ];
}
export function loopMesh(segments = 72): MeshData {
  return sheet(Array.from({ length: segments + 1 }, (_, i) => {
    const t = (i / segments) * Math.PI * 2;
    return [loopPoint(t, -LOOP.width / 2), loopPoint(t, LOOP.width / 2)];
  }));
}

export function buildArena(world: RAPIER.World): void {
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const add = (desc: RAPIER.ColliderDesc, group = GROUPS.static, friction = 0.6) =>
    world.createCollider(desc.setCollisionGroups(group).setFriction(friction), fixed);
  const mesh = (m: MeshData) => add(RAPIER.ColliderDesc.trimesh(m.vertices, m.indices), GROUPS.static, 0.2);

  add(RAPIER.ColliderDesc.cuboid(ARENA.halfX + 60, 5, ARENA.halfZ + 60).setTranslation(0, -5, 0));
  for (const r of Object.values(RAMPS)) mesh(rampMesh(r));
  mesh(halfpipeMesh());
  mesh(bankMesh());

  // Rails keep the giant tire on its chute.
  const chute: RampSpec = RAMPS.chute, length = rampLength(chute);
  for (const side of [-1, 1]) {
    const [x, y, z] = rampPoint(chute, length / 2, side * (chute.width / 2 - 0.15));
    add(RAPIER.ColliderDesc.cuboid(0.15, 0.5, length / 2 / Math.cos(chute.lipAngle)).setTranslation(x, y + 0.5, z)
      .setRotation({ x: Math.sin(-chute.lipAngle / 2), y: 0, z: 0, w: Math.cos(chute.lipAngle / 2) }));
  }

  // Containment: tall, slippery and invisible above the bank.
  const n = 96, thickness = 2;
  for (let i = 0; i < n; i++) {
    const p = ovalPoint((i / n) * Math.PI * 2, 0, 0), q = ovalPoint(((i + 1) / n) * Math.PI * 2, 0, 0);
    const dx = q[0] - p[0], dz = q[2] - p[2], len = Math.hypot(dx, dz), yaw = Math.atan2(-dz, dx);
    // Going round this way, (dz, -dx) points outward.
    add(
      RAPIER.ColliderDesc.cuboid(len / 2 + 0.5, 60, thickness)
        .setTranslation((p[0] + q[0]) / 2 + (dz / len) * (thickness + 0.4), 58, (p[2] + q[2]) / 2 - (dx / len) * (thickness + 0.4))
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
      GROUPS.wall, 0.05,
    );
  }

  // Scoreboard posts are structure: permanent.
  const g = ARENA.glass;
  for (const side of [-1, 1]) {
    add(RAPIER.ColliderDesc.cuboid(0.6, g.top / 2 + 1, 0.6)
      .setTranslation(side * (g.width / 2 + 0.9), g.top / 2 + 1, LIP_Z - g.pastLip), GROUPS.wall, 0.1);
  }
}

export function insideArena(x: number, z: number, margin = 0): boolean {
  return (x / (ARENA.halfX - margin)) ** 2 + (z / (ARENA.halfZ - margin)) ** 2 < 1;
}
export function badSpawn(x: number, z: number): boolean {
  return !insideArena(x, z, BANK_WIDTH + 5) || NO_SPAWN.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
}
