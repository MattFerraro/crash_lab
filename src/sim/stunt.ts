import RAPIER from '@dimforge/rapier3d-compat';
import { halfpipeMesh, rampMesh, sheet, type MeshData } from './arena';
import { GROUPS, rampLength, type Placed, type RampSpec } from './data';
import type { Level } from './level';

/**
 * The night stunt park. Two storeys, after the stunt track in Rush 2 on the N64, reconstructed by
 * eye from gameplay footage: lower floors north and south, a raised deck between them whose eastern
 * part is a see-through grid over a rock cave, and a dashed road round the rim that climbs to the
 * upper storey. Geometry, textures and names here are our own.
 */
/**
 * Everything below is drawn in plan units and blown up by this at the end, heights included.
 * By the original's speedometer its long straight is about 480 m; ours is 262 plan units.
 */
export const SCALE = 1.8;
export const PARK = {
  halfX: 220, halfZ: 240,
  deck: { y: 14, south: 110, north: -20 },
  cave: { west: 60, east: 165 },
  /** Distances in from the wall: trench, rock slope, road, bank, then open floor. */
  rim: { trench: 5, slope: 9, road: 17, bank: 29, rise: 4.5 },
  climb: 42,
};
const { halfX: W, halfZ: D, deck, cave, rim } = PARK;
export const INNER_X = W - rim.bank, INNER_Z = D - rim.bank;

export type Look = 'flat' | 'rock' | 'trench' | 'road' | 'bank' | 'grass';
export interface Piece { mesh: MeshData; look: Look; color: number; /** Colour for steep faces, on flat-coloured pieces. */ side?: number }
export interface Slab { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }

const smooth = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
const COLOR = { red: 0xff1408, blue: 0x0a16ff, green: 0x12f212, yellow: 0xfff000, orange: 0xff9a00, magenta: 0xf000e8, grey: 0x5c5f63, lilac: 0x9d8cff, pink: 0xff7ad0 };

const FOOTPRINTS: RampSpec[] = [];

// --- shapes -----------------------------------------------------------------

function grid(x0: number, x1: number, nx: number, z0: number, z1: number, nz: number, h: (x: number, z: number, u: number, v: number) => number): MeshData {
  return sheet(Array.from({ length: nx + 1 }, (_, i) => Array.from({ length: nz + 1 }, (_, j) => {
    const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz;
    return [x, h(x, z, i / nx, j / nz), z];
  })));
}
/** Rings of [radius, height], outermost first. `wobble` roughens the plan shape. */
function mound(x: number, z: number, y: number, rings: [number, number][], segments = 28, wobble = 0): MeshData {
  return sheet(Array.from({ length: segments + 1 }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    const k = 1 + wobble * (Math.sin(a * 3 + 1) * 0.6 + Math.sin(a * 7) * 0.4);
    return rings.map(([r, h]) => [x + Math.cos(a) * r * k, y + h, z + Math.sin(a) * r * k]);
  }));
}
/** Four concave sides up to a flat top. */
function pyramid(x: number, z: number, y: number, base: number, top: number, height: number, color: number, cap: number): Piece[] {
  const steps = 8, corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const rows = corners.map(([cx, cz]) => Array.from({ length: steps + 1 }, (_, i) => {
    const s = i / steps, half = base + (top - base) * s;
    return [x + cx! * half, y + height * s ** 1.6, z + cz! * half];
  }));
  return [
    { mesh: sheet(rows), look: 'flat', color },
    { mesh: grid(x - top, x + top, 1, z - top, z + top, 1, () => y + height), look: 'flat', color: cap },
  ];
}
function ramp(id: string, x: number, z: number, y: number, heading: 'north' | 'south' | 'east' | 'west', width: number, rise: number, lip: number, color: number, linear = false): Piece {
  const yaw = { north: 0, south: Math.PI, east: -Math.PI / 2, west: Math.PI / 2 }[heading];
  const spec: RampSpec = { id, x, z, y, yaw, width, rise, lipAngle: (lip * Math.PI) / 180, color, linear };
  FOOTPRINTS.push(spec);
  return { mesh: rampMesh(spec, 28), look: 'flat', color, side: COLOR.grey };
}
/** Off the deck, down a trough and up a kicker. `dir` +1 heads south, -1 north. */
function slide(x: number, edge: number, dir: 1 | -1, color: number): Piece {
  const down = 32, up = 18, rise = 7, angle = 2 * Math.atan(rise / up), radius = up / Math.sin(angle), half = 7;
  const rows = Array.from({ length: 41 }, (_, i) => {
    const d = (i / 40) * (down + up), z = edge + dir * d;
    const h = d < down ? (deck.y / 2) * (1 + Math.cos((Math.PI * d) / down)) : radius - Math.sqrt(Math.max(0, radius * radius - (d - down) ** 2));
    const lip = h + Math.min(1.1, d * 0.2);
    return [[-half - 0.7, 0], [-half - 0.6, lip], [-half, h + 0.04], [half, h + 0.04], [half + 0.6, lip], [half + 0.7, 0]].map(([u, y]) => [x + u!, y!, z]);
  });
  const mesh = sheet(rows), e = 40 * 6;
  return { mesh: { vertices: mesh.vertices, indices: new Uint32Array([...mesh.indices, e, e + 2, e + 3, e, e + 3, e + 5]) }, look: 'flat', color, side: COLOR.grey };
}
function peaks(x: number, z: number, y: number, hx: number, hz: number, height: number, nx: number, nz: number, color: number): Piece {
  const bump = (t: number, n: number) => Math.sin(Math.PI * t * n) ** 2;
  const edge = (t: number) => Math.min(1, Math.min(t, 1 - t) * 8);
  return {
    mesh: grid(x - hx, x + hx, 12 * nx, z - hz, z + hz, 12 * nz, (_x, _z, u, v) => y + 0.03 + height * (0.35 * edge(u) * edge(v) + 0.65) * bump(u, nx) * bump(v, nz) + height * 0.22 * edge(u) * edge(v)),
    look: 'flat', color,
  };
}
/** A low rounded bar lying across the floor. */
function bar(x: number, z: number, y: number, hx: number, hz: number, height: number, color: number): Piece {
  const alongX = hx > hz;
  return { mesh: grid(x - hx, x + hx, alongX ? 12 : 10, z - hz, z + hz, alongX ? 10 : 12, (_x, _z, u, v) => {
    const [across, along] = alongX ? [v, u] : [u, v];
    return y + 0.02 + height * Math.sin(Math.PI * across) * Math.min(1, Math.min(along, 1 - along) * 5);
  }), look: 'flat', color };
}
function fullPipe(x: number, open: number, closed: number, r: number): Piece[] {
  const ring = (z: number, radius: number) => Array.from({ length: 33 }, (_, i) => {
    const a = (i / 32) * Math.PI * 2;
    return [x + Math.sin(a) * radius, r + 0.05 - Math.cos(a) * radius, z];
  });
  const rows = Array.from({ length: 13 }, (_, i) => ring(open + ((closed - open) * i) / 12, r));
  // The closed end is a bowl, so arriving fast turns into going up.
  const bowl = Array.from({ length: 7 }, (_, i) => { const a = (i / 6) * (Math.PI / 2); return ring(closed + Math.sign(closed - open) * Math.sin(a) * 7, r * Math.cos(a) + 0.001); });
  return [{ mesh: sheet(rows), look: 'flat', color: COLOR.magenta }, { mesh: sheet(bowl), look: 'flat', color: COLOR.grey }];
}

// --- rim: trench, road and bank ---------------------------------------------

const onDeck = (z: number) => z <= deck.south && z >= deck.north;
const floorAt = (z: number) => (onDeck(z) ? deck.y : 0);
/** Road height. It climbs to the upper storey just outside the deck. */
export function roadAt(z: number): number {
  const past = z > deck.south ? z - deck.south : z < deck.north ? deck.north - z : 0;
  return rim.rise + deck.y * (1 - smooth(past / PARK.climb));
}
function rimPieces(): Piece[] {
  const bank = [0, 0.15, 0.35, 0.6, 0.8, 1];
  const sections: { look: Look; at: [number, (z: number) => number][] }[] = [
    { look: 'trench', at: [[0, (z) => roadAt(z) - 1.6], [rim.trench, (z) => roadAt(z) - 2.8], [rim.slope, roadAt]] },
    { look: 'road', at: [[rim.slope, roadAt], [rim.road, roadAt]] },
    { look: 'bank', at: bank.map((t): [number, (z: number) => number] => [rim.road + (rim.bank - rim.road) * t, (z) => floorAt(z) + 0.02 + (roadAt(z) - floorAt(z)) * (1 - t) ** 1.35]) },
  ];
  const steps = (half: number, extra: number[] = []) => {
    const out: number[] = [];
    for (let v = -half; v <= half; v += 4) out.push(v);
    return [...new Set([...out, half, ...extra])].sort((a, b) => a - b);
  };
  const clamp = (v: number, h: number) => Math.min(h, Math.max(-h, v));
  const zs = steps(D, [deck.south, deck.south + 0.02, deck.north, deck.north - 0.02]), xs = steps(W);
  return sections.flatMap(({ look, at }) => [-1, 1].flatMap((s): Piece[] => [
    // Clamping each offset to its own rectangle mitres the corners.
    { mesh: sheet(zs.map((z) => at.map(([o, h]) => [s * (W - o), h(z), clamp(z, D - o)]))), look, color: 0xffffff },
    { mesh: sheet(xs.map((x) => at.map(([o, h]) => [clamp(x, W - o), h(D), s * (D - o)]))), look, color: 0xffffff },
  ]));
}

// --- layout -----------------------------------------------------------------

export const MAGENTA_PIPE = { x: 110, fromZ: -78, toZ: -134, flat: 4, radius: 11, flare: 12, deck: 1.5, slope: 12 };
export const MOUNTAIN = { x: -30, z: -130, radius: 52, top: 28, height: 17 };
export const SLIDES = { orange: { x: 35, z: deck.south }, yellow: { x: 35, z: deck.north } };
export const SPIKES = { x0: 74, x1: 147, z: 45, half: 5 };
const BARS = [COLOR.red, COLOR.blue, COLOR.orange, COLOR.green, COLOR.yellow, COLOR.magenta, COLOR.red, COLOR.blue];

const rock = (x: number, z: number) => 2.1 + 1.3 * Math.sin(x * 0.11 + z * 0.05) + 1.1 * Math.sin(z * 0.13 - x * 0.04) + 0.5 * Math.sin(x * 0.31) * Math.sin(z * 0.27);

const PLAN: Piece[] = [
  ...rimPieces(),
  // Cave floor, spilling a little way out of both mouths.
  { mesh: grid(cave.west, cave.east, 42, deck.north - 38, deck.south + 38, 74, (x, z, u) => 0.02 + Math.max(0, rock(x, z) + 2 * (2 * u - 1) ** 6)
    * smooth((deck.south + 38 - z) / 34) * smooth((z - deck.north + 38) / 34) * smooth(Math.min(u, 1 - u) * 60 + (onDeck(z) ? 1 : 0))), look: 'rock', color: 0xffffff },

  // South floor.
  peaks(-78, 140, 0, 20, 18, 6.5, 2, 2, COLOR.green),
  ...pyramid(0, 143, 0, 19, 6, 8.5, COLOR.blue, COLOR.lilac),
  ...pyramid(-166, 135, 0, 19, 6, 8.5, COLOR.blue, COLOR.lilac),
  slide(SLIDES.orange.x, deck.south, 1, COLOR.orange),
  ramp('kicker', 90, 178, 0, 'east', 18, 9, 42, COLOR.yellow),
  { mesh: mound(160, 199, 0, [[11, 0.02], [9, 0.8], [6.5, 3], [4.5, 5], [2.5, 6], [0.01, 6.3]]), look: 'flat', color: COLOR.red },
  ramp('tall-red', -14, 198, 0, 'west', 12, 10, 45, COLOR.red),
  ramp('slab-red', -92, 200, 0, 'west', 13, 1.6, 9, COLOR.red, true),
  ramp('slab-blue', -92, 184, 0, 'west', 13, 1.6, 9, COLOR.blue, true),
  ramp('box', 40, 196, 0, 'east', 14, 4.5, 24, COLOR.grey, true),

  // Deck.
  ramp('tall-deck', -120, 82, deck.y, 'west', 14, 8, 40, COLOR.red),
  ramp('launch', -72, 30, deck.y, 'north', 18, 5, 25, COLOR.green),
  ...pyramid(-8, 88, deck.y, 15, 5, 6, COLOR.blue, COLOR.lilac),
  ...pyramid(-15, 5, deck.y, 13, 6, 3.5, COLOR.green, COLOR.green),
  ramp('spikes-west', 46, SPIKES.z, deck.y, 'east', 13, 5, 30, COLOR.orange),
  ramp('spikes-east', 175, SPIKES.z, deck.y, 'west', 13, 5, 30, COLOR.orange),
  ...BARS.map((c, i) => bar(-170 + i * 12, 40, deck.y, 1.8, 8, 0.9, c)),
  bar(-105, 104, deck.y, 24, 4, 2, COLOR.pink),

  // North floor.
  { mesh: mound(MOUNTAIN.x, MOUNTAIN.z, 0, Array.from({ length: 11 }, (_, i): [number, number] => {
    const t = i / 10;
    return [MOUNTAIN.radius + (MOUNTAIN.top - MOUNTAIN.radius) * t, 0.02 + MOUNTAIN.height * t ** 1.45];
  }), 72, 0.07), look: 'rock', color: 0xffffff },
  { mesh: mound(MOUNTAIN.x, MOUNTAIN.z, MOUNTAIN.height, [[MOUNTAIN.top, 0.02], [MOUNTAIN.top - 2.5, -0.5], [MOUNTAIN.top * 0.6, -0.9], [0.01, -0.6]], 72, 0.07), look: 'grass', color: 0xffffff },
  slide(SLIDES.yellow.x, deck.north, -1, COLOR.yellow),
  { mesh: halfpipeMesh(MAGENTA_PIPE), look: 'flat', color: COLOR.magenta, side: COLOR.grey },
  ramp('quarter', 62, -178, 0, 'north', 84, 13, 85, COLOR.green),
  ...fullPipe(162, -138, -192, 9),
  { mesh: mound(-112, -112, 0, [[10, 0.02], [9, 1.6], [6, 2], [5.2, 4.6], [0.01, 4.9]], 12), look: 'flat', color: COLOR.red },
  ...BARS.map((c, i) => bar(-150, -188 + i * 13, 0, 9, 1.8, 0.9, c)),
  ...pyramid(-160, -56, 0, 19, 6, 8.5, COLOR.blue, COLOR.lilac),
  ...pyramid(-92, -186, 0, 16, 5, 7, COLOR.blue, COLOR.lilac),
  peaks(-36, -200, 0, 14, 8, 5, 2, 1, COLOR.red),
];

/** In world metres, like everything exported to the physics. */
export const PIECES: Piece[] = PLAN.map((p) => ({ ...p, mesh: { ...p.mesh, vertices: p.mesh.vertices.map((v) => v * SCALE) } }));

/** Solid blocks: storey, cave roof, spike rails. */
export const SLABS = {
  deckWest: { x0: -INNER_X, x1: cave.west, y0: 0, y1: deck.y, z0: deck.north, z1: deck.south },
  deckEast: { x0: cave.east, x1: INNER_X, y0: 0, y1: deck.y, z0: deck.north, z1: deck.south },
  glass: { x0: cave.west, x1: cave.east, y0: deck.y - 0.8, y1: deck.y, z0: deck.north, z1: deck.south },
  railNorth: { x0: SPIKES.x0, x1: SPIKES.x1, y0: deck.y, y1: deck.y + 1.8, z0: SPIKES.z - SPIKES.half - 1.6, z1: SPIKES.z - SPIKES.half },
  railSouth: { x0: SPIKES.x0, x1: SPIKES.x1, y0: deck.y, y1: deck.y + 1.8, z0: SPIKES.z + SPIKES.half, z1: SPIKES.z + SPIKES.half + 1.6 },
} satisfies Record<string, Slab>;

const key = (x: number, y: number, z: number): Placed => ({ kind: 'key', x, y, z });
/** Eight keys, each at the end of a different stunt. */
export const KEYS: Placed[] = [
  key(0, 17, 158), key(142, 19, 178), key(110, deck.y + 12, SPIKES.z), key(MOUNTAIN.x, MOUNTAIN.height + 3, MOUNTAIN.z),
  key(162, 4, -188), key(62, 21, -196), key(112, 7.5, 45), key(-W + 13, roadAt(45) + 3, 45),
];

const RIM_COUNT = rimPieces().length;
/** Keep-out boxes for respawns, around everything that is not flat floor. */
const RECTS: [number, number, number, number][] = [
  ...PLAN.slice(RIM_COUNT).map(({ mesh }): [number, number, number, number] => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < mesh.vertices.length; i += 3) {
      x0 = Math.min(x0, mesh.vertices[i]!); x1 = Math.max(x1, mesh.vertices[i]!);
      z0 = Math.min(z0, mesh.vertices[i + 2]!); z1 = Math.max(z1, mesh.vertices[i + 2]!);
    }
    return [x0 - 3, x1 + 3, z0 - 3, z1 + 3];
  }),
  [SPIKES.x0 - 8, SPIKES.x1 + 8, SPIKES.z - 10, SPIKES.z + 10],
  // Too close to a storey edge to be handed back with momentum.
  [-W, W, deck.south - 12, deck.south + 4], [-W, W, deck.north - 4, deck.north + 12],
];

export const STUNT: Level = {
  id: 'stunt',
  start: { x: -172 * SCALE, y: 0, z: 172 * SCALE, yaw: -Math.PI / 2 },
  strips: [
    { x: 4, z: SPIKES.z, yaw: -Math.PI / 2, width: 13, length: 42 + 19, speed: 43, boostSpeed: 45, accel: 24 },
    { x: 60, z: 178, yaw: -Math.PI / 2, width: 18, length: 30 + rampLength(FOOTPRINTS.find((r) => r.id === 'kicker')!), speed: 42, boostSpeed: 45, accel: 20 },
  ].map((s) => ({ ...s, x: s.x * SCALE, z: s.z * SCALE, width: s.width * SCALE, length: s.length * SCALE })),
  groups: [{ id: 'keys', keep: true, props: KEYS.map((k) => ({ ...k, x: k.x * SCALE, y: k.y * SCALE, z: k.z * SCALE })) }],
  air: 'launch', bowling: false, loop: null, maxClimb: 27,
  halfpipe: Object.fromEntries(Object.entries(MAGENTA_PIPE).map(([k, v]) => [k, v * SCALE])) as typeof MAGENTA_PIPE,
  hazards: [{ x0: SPIKES.x0 + 1, x1: SPIKES.x1 - 1, z0: SPIKES.z - SPIKES.half, z1: SPIKES.z + SPIKES.half, y0: deck.y - 0.5, y1: deck.y + 1.4 }]
    .map((h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, v * SCALE])) as typeof h),
  inside: (x, z, margin) => Math.abs(x) < W * SCALE - margin && Math.abs(z) < D * SCALE - margin,
  badSpawn: (wx, wz) => {
    const x = wx / SCALE, z = wz / SCALE;
    return Math.abs(x) > INNER_X - 4 || Math.abs(z) > INNER_Z - 4 || RECTS.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
  },
  build(world) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const add = (d: RAPIER.ColliderDesc, group = GROUPS.static, friction = 0.2) => world.createCollider(d.setCollisionGroups(group).setFriction(friction), body);
    add(RAPIER.ColliderDesc.cuboid(W * SCALE + 40, 5, D * SCALE + 40).setTranslation(0, -5, 0), GROUPS.static, 0.6);
    for (const { mesh } of PIECES) add(RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices));
    for (const s of Object.values(SLABS)) {
      add(RAPIER.ColliderDesc.cuboid((s.x1 - s.x0) * SCALE / 2, (s.y1 - s.y0) * SCALE / 2, (s.z1 - s.z0) * SCALE / 2)
        .setTranslation((s.x0 + s.x1) * SCALE / 2, (s.y0 + s.y1) * SCALE / 2, (s.z0 + s.z1) * SCALE / 2));
    }
    for (const s of [-1, 1]) {
      add(RAPIER.ColliderDesc.cuboid(3, 120, D * SCALE + 6).setTranslation(s * (W * SCALE + 3), 118, 0), GROUPS.wall, 0.05);
      add(RAPIER.ColliderDesc.cuboid(W * SCALE + 6, 120, 3).setTranslation(0, 118, s * (D * SCALE + 3)), GROUPS.wall, 0.05);
    }
  },
};

/** The blue-disc floor on the western deck. */
export const deckRect = { x0: -186, x1: -28, z0: 52, z1: 100 };
