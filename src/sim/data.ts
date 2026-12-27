/**
 * Tunable data. World units: metres, seconds. Vehicles face -Z; the starting
 * straight runs north (-Z) from the south end of the oval.
 */
export const DT = 1 / 60;
/** Deliberately light: long, floaty arcade jumps. */
export const GRAVITY = 10;

export interface Vec3 { x: number; y: number; z: number }

/** Collision groups: membership in the high 16 bits, filter in the low 16. */
const STATIC = 1, WALL = 2, CHASSIS = 4, WHEEL = 8, PROP = 16, DEBRIS = 32;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;
export const GROUPS = {
  static: groups(STATIC, CHASSIS | PROP | DEBRIS),
  wall: groups(WALL, CHASSIS | WHEEL | PROP | DEBRIS),
  chassis: groups(CHASSIS, STATIC | WALL | PROP),
  /** Wheels ride on raycasts. Their balls only shove props and slide on walls. */
  wheel: groups(WHEEL, WALL | PROP),
  prop: groups(PROP, STATIC | WALL | CHASSIS | WHEEL | PROP | DEBRIS),
  debris: groups(DEBRIS, STATIC | WALL | PROP | DEBRIS),
  rayGround: groups(0xffff, STATIC),
  queryProps: groups(0xffff, PROP),
};

export const ARENA = {
  halfX: 240,
  halfZ: 180,
  start: { x: 0, z: 160 },
  /** Quarter-pipe round the whole edge: flat to nearly vertical. */
  bank: { radius: 12, angle: 1.3 },
  glass: { pastLip: 20, width: 22, bottom: 5, top: 18 },
  pins: { pastLip: 109, rows: 5, spacing: 3.2, rowDepth: 3.4 },
};

const deg = Math.PI / 180;

/**
 * Ramps start at (x, z) and climb along their heading; yaw 0 faces -Z (north), -90° faces +X (east).
 * Curved ones are circular arcs, tangent to the ground at the base and steepest at the lip.
 */
export interface RampSpec {
  id: string; x: number; z: number; /** Ground level at its base. */ y?: number; yaw: number; width: number; rise: number; lipAngle: number; color: number;
  /** Straight slope instead of an arc. */
  linear?: boolean;
  /** Extra height on the left edge, as a fraction, to roll the car as it leaves. */
  twist?: number;
}
export const RAMPS = {
  main: { id: 'main', x: 0, z: 110, yaw: 0, width: 24, rise: 6, lipAngle: 25 * deg, color: 0xff6a13 },
  ski: { id: 'ski', x: -112, z: -110, yaw: -90 * deg, width: 16, rise: 12, lipAngle: 32 * deg, color: 0xe3202b },
  chute: { id: 'chute', x: 25, z: -78, yaw: 180 * deg, width: 5, rise: 8, lipAngle: Math.atan(8 / 28), color: 0x8a5cf0, linear: true },
  westA: { id: 'westA', x: -97, z: 30, yaw: -90 * deg, width: 11, rise: 3, lipAngle: 20 * deg, color: 0xffc21a },
  westB: { id: 'westB', x: -27, z: 30, yaw: 90 * deg, width: 11, rise: 3, lipAngle: 20 * deg, color: 0xffc21a },
  roller: { id: 'roller', x: 70, z: 52, yaw: 0, width: 11, rise: 3, lipAngle: 20 * deg, color: 0x1fb87a, twist: 0.55 },
  eastB: { id: 'eastB', x: 70, z: -46, yaw: 180 * deg, width: 11, rise: 3, lipAngle: 20 * deg, color: 0x1fb87a },
} satisfies Record<string, RampSpec>;

export function rampLength(r: RampSpec): number {
  return r.linear ? r.rise / Math.tan(r.lipAngle) : (r.rise * Math.sin(r.lipAngle)) / (1 - Math.cos(r.lipAngle));
}
/** Surface point `d` metres up the ramp and `u` metres right of its centreline. */
export function rampPoint(r: RampSpec, d: number, u: number): [number, number, number] {
  const radius = r.rise / (1 - Math.cos(r.lipAngle));
  const h = r.linear ? d * Math.tan(r.lipAngle) : radius - Math.sqrt(Math.max(0, radius * radius - d * d));
  const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
  const y = Math.max(0, h) * (1 - ((r.twist ?? 0) * u) / (r.width / 2));
  return [r.x - s * d + c * u, y + (r.y ?? 0), r.z - c * d - s * u];
}
export const LIP_Z = RAMPS.main.z - rampLength(RAMPS.main);

/** Booster strips ease a committed run toward `speed`, from either side of it. */
export interface StripSpec { x: number; z: number; yaw: number; width: number; length: number; speed: number; boostSpeed: number; accel: number }
export const STRIP = { minSpeed: 10, brake: 30 };
export const LOOP = { x: 150, z: 10, radius: 13, shift: 10, width: 8, minSpeed: 27 };
export const STRIPS: StripSpec[] = [
  { x: 0, z: 135, yaw: 0, width: 24, length: 25 + rampLength(RAMPS.main), speed: 33, boostSpeed: 35, accel: 14 },
  { x: -150, z: -110, yaw: -90 * deg, width: 16, length: 38 + rampLength(RAMPS.ski), speed: 39, boostSpeed: 40, accel: 24 },
  { x: LOOP.x - LOOP.shift / 2, z: LOOP.z + 60, yaw: 0, width: 9, length: 58, speed: 32, boostSpeed: 38, accel: 14 },
];
export const HALFPIPE = { x: -158, fromZ: 65, toZ: -45, flat: 6, radius: 14, flare: 18, deck: 1.5, slope: 20 };

/** Where a recovery must never drop the player: x0, x1, z0, z1. */
export const NO_SPAWN: [number, number, number, number][] = [
  [-17, 17, -75, 135], [5, 50, -102, -40], [-160, 65, -125, -92], [-202, -114, -55, 75],
  [135, 165, -40, 75], [-102, -22, 16, 44], [56, 84, -52, 58],
];

export interface VehiclePreset {
  id: string;
  mass: number;
  hull: { half: Vec3; y: number };
  cabin: { half: Vec3; y: number; z: number };
  wheel: { radius: number; width: number; x: number; frontZ: number; rearZ: number; mountY: number };
  suspension: { rest: number; sag: number; damping: number; rebound: number };
  drive: {
    accel: number; topSpeed: number; boostAccel: number; boostTopSpeed: number;
    brake: number; /** Drag with the accelerator released: like resting a foot on the brake. */ coast: number; reverseSpeed: number;
  };
  steer: { maxAngle: number; maxLateral: number; grip: number; slideGrip: number; response: number };
  jump: number;
  /** Fastest climb on a wall. Sets how high the halfpipe and bank can throw you. */
  maxClimb: number;
  /** How long a full boost lasts. */
  boostSeconds: number;
  /** Feeble at first, then a sudden rush of power. */
  surge: boolean;
}

/** The body origin is the centre of mass, deliberately far below the visual one. */
export const MONSTER_TRUCK: VehiclePreset = {
  id: 'monster-pickup',
  mass: 1500,
  hull: { half: { x: 1.05, y: 0.42, z: 2.35 }, y: 0.5 },
  cabin: { half: { x: 0.85, y: 0.42, z: 0.8 }, y: 1.3, z: 0.1 },
  wheel: { radius: 0.95, width: 0.8, x: 1.3, frontZ: -1.65, rearZ: 1.65, mountY: 0.3 },
  suspension: { rest: 0.85, sag: 0.22, damping: 0.42, rebound: 1.1 },
  drive: {
    accel: 23, topSpeed: 46, boostAccel: 18, boostTopSpeed: 58,
    brake: 28, coast: 9, reverseSpeed: 12,
  },
  steer: { maxAngle: 0.62, maxLateral: 25, grip: 28, slideGrip: 6, response: 13 },
  jump: 7.5,
  maxClimb: 17,
  boostSeconds: 1.6,
  surge: false,
};

export const AIR = {
  controlDelay: 0.22,
  spinRate: (Math.PI * 2) / 1.2,
  spinResponse: 9,
  releaseDamping: 4.5,
  landingWindow: 0.4,
  /** Beyond this tilt the assist gives up, so a roof landing stays a roof landing. */
  landingMaxTilt: 1.75,
};
/**
 * free: the stick spins the car at will and letting go settles it.
 * launch: you keep the rotation you left the ramp with, and the stick only nudges it.
 */
export type AirStyle = 'free' | 'launch';
export const LAUNCH = {
  /** Rotation is exaggerated once, at takeoff, so a clipped corner really throws the car. */
  kick: 1.7, maxSpin: 7.5,
  /** Slower than `calm` fades away, so straight jumps fly flat. Faster than `wild` never fades. */
  calm: 0.9, wild: 1.6, fade: 4,
  /** Stick authority, rad/s². */
  nudge: 2.2,
};
export const BOOST = { recharge: 1 / 3 };
export const RECOVERY = {
  roofImpact: 9, wreckTime: 1.5, immunity: 2, rolloverDelay: 0.8, respawnSpeed: 10,
};
export const REBUILD = { delay: 12, duration: 0.7, minDistance: 35, farDistance: 70, padRadius: 4.5 };

export const BLAST = { radius: 11, speed: 15, playerSpeed: 6, minDelay: 0.12, maxDelay: 0.25 };

export type PropKind = 'key' | 'drum' | 'van' | 'bus' | 'tire' | 'crate' | 'box' | 'bigTire' | 'latch' | 'star';
export type Reaction = 'tumble' | 'explode' | 'crush' | 'splinter' | 'release' | 'latch' | 'pop';
export interface PropSpec {
  /** Box half extents, or [radius, half height] for a round one standing upright. */
  half: [number, number, number]; round?: boolean; mass: number; reaction: Reaction;
  /** Speed change (m/s) in one step that sets it off. */
  threshold: number;
}
export const PROPS: Record<PropKind, PropSpec> = {
  drum: { half: [0.75, 1, 0.75], round: true, mass: 45, reaction: 'explode', threshold: 2.5 },
  van: { half: [1.15, 1.2, 2.5], mass: 260, reaction: 'crush', threshold: 4 },
  bus: { half: [1.5, 1.6, 5.2], mass: 480, reaction: 'crush', threshold: 4 },
  tire: { half: [0.95, 0.34, 0.95], round: true, mass: 22, reaction: 'tumble', threshold: 6 },
  crate: { half: [0.9, 0.9, 0.9], mass: 30, reaction: 'splinter', threshold: 9 },
  box: { half: [0.9, 0.9, 0.9], mass: 6, reaction: 'tumble', threshold: 6 },
  bigTire: { half: [1.3, 3, 3], mass: 700, reaction: 'release', threshold: 4 },
  latch: { half: [0.5, 1.6, 0.5], mass: 60, reaction: 'latch', threshold: 2 },
  star: { half: [1.5, 1.5, 1.5], mass: 1, reaction: 'pop', threshold: 0 },
  key: { half: [3.6, 3.6, 3.6], mass: 1, reaction: 'pop', threshold: 0 },
};
/** Crushed vehicles keep this fraction of their height. */
export const CRUSH = 0.42;

export interface Placed { kind: PropKind; x: number; y: number; z: number; yaw?: number }
export interface GroupSpec { id: string; /** Stays broken until every last piece is gone. */ keep?: boolean; pad?: [number, number]; props: Placed[] }

const at = (kind: PropKind, x: number, z: number, yaw = 0, lift = 0): Placed => ({ kind, x, y: PROPS[kind].half[1] + lift, z, yaw });
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const stack = (x: number, z: number, n: number) => range(n).map((i) => at('tire', x, z, 0, i * 0.68));
const pyramid = (x: number, z: number, n: number) => range(n).flatMap((row) =>
  range(n - row).map((i) => at('crate', x + (i - (n - row - 1) / 2) * 1.95, z, 0, row * 1.8)));

export const GROUP_SPECS: GroupSpec[] = [
  { id: 'chain', pad: [-19, -58], props: [
    at('drum', -3.5, -45), at('drum', 3.5, -46), at('drum', 10, -48), at('drum', 17, -50),
    { kind: 'latch', x: 20.5, y: 1.6, z: -53 }, { kind: 'bigTire', x: 25, y: 10.2, z: -53 },
    at('drum', 25, -90), at('van', 25, -86, 0.1), at('van', 20.5, -89, 1.5), at('van', 29.5, -90, 1.7), at('van', 25, -94.5, -0.2), at('van', 17.5, -94, 0.3), at('van', 33, -95, -0.4),
  ] },
  { id: 'buses', pad: [-8, -90], props: range(8).map((i) => at('bus', -48 + i * 11, -110)) },
  { id: 'west', pad: [-62, 52], props: [
    ...stack(-62, 30, 5), ...stack(-59.8, 31.4, 4), ...stack(-64.2, 28.6, 4), ...stack(-59.8, 28.4, 4), ...stack(-64.2, 31.6, 4),
    at('drum', -62, 36), at('drum', -62, 24), at('drum', -56, 30), at('drum', -68, 30),
  ] },
  { id: 'east', pad: [92, 3], props: [...pyramid(70, 3, 5), at('drum', 65, 0), at('drum', 75, 0), at('drum', 70, 7)] },
  { id: 'boxes', pad: [128, -30], props: range(4).flatMap((row) => range(6).map((i) => at('box', LOOP.x + LOOP.shift / 2 + (i - 2.5) * 1.85, -32, 0, row * 1.8))) },
  { id: 'stars', props: [-1, 1].flatMap((side) => range(5).map((i): Placed => (
    { kind: 'star', x: HALFPIPE.x + side * 17.5, y: 17.5 + (i % 2) * 2.5, z: 42 - i * 16 }))) },
];
