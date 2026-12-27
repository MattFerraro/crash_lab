import { MONSTER_TRUCK, type VehiclePreset } from './data';

/** Handling only. Everything visual about these parts lives in the view, keyed by the same IDs. */
export type BodyId = 'pickup' | 'bus' | 'muscle' | 'wedge' | 'racer' | 'hatch';
export type EngineId = 'v8' | 'v10' | 'diesel' | 'jet' | 'mower';
export type WheelId = 'tiny' | 'normal' | 'huge';
export type PaintId = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'black' | 'white' | 'gold';
export type DecalId = 'none' | 'flames' | 'lightning' | 'stripes';
export type HatId = 'none' | 'cowboy' | 'party' | 'propeller' | 'crown';
export type WingId = 'none' | 'giant';
export type HornId = 'truck' | 'bus' | 'beep' | 'tune' | 'clown';

export interface Loadout {
  body: BodyId; engine: EngineId; wheels: WheelId; paint: PaintId; decal: DecalId; hat: HatId; wing: WingId; horn: HornId;
}
export const OPTIONS = {
  body: ['pickup', 'bus', 'muscle', 'wedge', 'racer', 'hatch'],
  engine: ['v8', 'v10', 'diesel', 'jet', 'mower'],
  wheels: ['tiny', 'normal', 'huge'],
  paint: ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'black', 'white', 'gold'],
  decal: ['none', 'flames', 'lightning', 'stripes'],
  hat: ['none', 'cowboy', 'party', 'propeller', 'crown'],
  wing: ['none', 'giant'],
  horn: ['truck', 'bus', 'beep', 'tune', 'clown'],
} as const satisfies { [K in keyof Loadout]: readonly Loadout[K][] };

export const STOCK: Record<BodyId, Loadout> = {
  pickup: { body: 'pickup', engine: 'v8', wheels: 'normal', paint: 'red', decal: 'none', hat: 'none', wing: 'none', horn: 'truck' },
  bus: { body: 'bus', engine: 'diesel', wheels: 'normal', paint: 'yellow', decal: 'none', hat: 'none', wing: 'none', horn: 'bus' },
  muscle: { body: 'muscle', engine: 'v8', wheels: 'normal', paint: 'blue', decal: 'stripes', hat: 'none', wing: 'none', horn: 'tune' },
  wedge: { body: 'wedge', engine: 'jet', wheels: 'normal', paint: 'orange', decal: 'none', hat: 'none', wing: 'none', horn: 'beep' },
  racer: { body: 'racer', engine: 'v10', wheels: 'normal', paint: 'green', decal: 'lightning', hat: 'none', wing: 'none', horn: 'beep' },
  hatch: { body: 'hatch', engine: 'mower', wheels: 'normal', paint: 'pink', decal: 'none', hat: 'none', wing: 'none', horn: 'clown' },
};

/** Anything unknown, from an old save or a typo, falls back to that body's stock part. */
export function sanitize(raw: unknown): Loadout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const body = (OPTIONS.body as readonly unknown[]).includes(r.body) ? (r.body as BodyId) : 'pickup';
  const out = { ...STOCK[body] } as Record<string, unknown>;
  for (const key of Object.keys(OPTIONS) as (keyof Loadout)[]) {
    if ((OPTIONS[key] as readonly unknown[]).includes(r[key])) out[key] = r[key];
  }
  return out as unknown as Loadout;
}

const base = MONSTER_TRUCK;
export const BODIES: Record<BodyId, VehiclePreset> = {
  pickup: base,
  bus: {
    ...base, id: 'bus', mass: 2100,
    hull: { half: { x: 1.15, y: 0.95, z: 3.1 }, y: 1.05 }, cabin: { half: { x: 0.9, y: 0.15, z: 2.4 }, y: 2.1, z: 0.3 },
    wheel: { radius: 0.95, width: 0.8, x: 1.4, frontZ: -2.05, rearZ: 2.05, mountY: 0.3 },
    suspension: { ...base.suspension, sag: 0.26, damping: 0.4 },
    steer: { ...base.steer, maxAngle: 0.66, response: 10 },
  },
  muscle: {
    ...base, id: 'muscle', mass: 1300,
    hull: { half: { x: 0.95, y: 0.3, z: 2.35 }, y: 0 }, cabin: { half: { x: 0.72, y: 0.26, z: 0.85 }, y: 0.55, z: 0.35 },
    wheel: { radius: 0.5, width: 0.42, x: 0.9, frontZ: -1.45, rearZ: 1.42, mountY: 0.15 },
    suspension: { rest: 0.5, sag: 0.15, damping: 0.42, rebound: 1.2 },
    steer: { ...base.steer, maxAngle: 0.55, maxLateral: 24, slideGrip: 5 },
  },
  wedge: {
    ...base, id: 'wedge', mass: 1150,
    hull: { half: { x: 1, y: 0.24, z: 2.2 }, y: -0.05 }, cabin: { half: { x: 0.7, y: 0.18, z: 0.95 }, y: 0.36, z: 0.15 },
    wheel: { radius: 0.45, width: 0.42, x: 0.92, frontZ: -1.4, rearZ: 1.4, mountY: 0.12 },
    suspension: { rest: 0.42, sag: 0.11, damping: 0.5, rebound: 1.4 },
    steer: { ...base.steer, maxAngle: 0.52, maxLateral: 30, grip: 34, response: 16 },
  },
  racer: {
    ...base, id: 'racer', mass: 900,
    hull: { half: { x: 0.45, y: 0.2, z: 2.45 }, y: -0.05 }, cabin: { half: { x: 0.28, y: 0.2, z: 0.5 }, y: 0.4, z: 0.35 },
    wheel: { radius: 0.48, width: 0.52, x: 0.98, frontZ: -1.7, rearZ: 1.55, mountY: 0.12 },
    suspension: { rest: 0.42, sag: 0.1, damping: 0.5, rebound: 1.4 },
    steer: { ...base.steer, maxAngle: 0.5, maxLateral: 33, grip: 38, response: 18 },
  },
  hatch: {
    ...base, id: 'hatch', mass: 800,
    hull: { half: { x: 0.74, y: 0.4, z: 1.25 }, y: 0.14 }, cabin: { half: { x: 0.62, y: 0.28, z: 0.75 }, y: 0.8, z: 0.2 },
    wheel: { radius: 0.36, width: 0.28, x: 0.7, frontZ: -0.88, rearZ: 0.88, mountY: 0.1 },
    suspension: { rest: 0.5, sag: 0.11, damping: 0.5, rebound: 1.2 },
    steer: { ...base.steer, maxAngle: 0.42, maxLateral: 26, response: 17 },
  },
};

interface EngineTune { accel: number; top: number; boostAccel: number; boostSeconds: number; mass?: number; surge?: boolean }
export const ENGINES: Record<EngineId, EngineTune> = {
  v8: { accel: 1, top: 1, boostAccel: 1, boostSeconds: 1.6 },
  v10: { accel: 1.06, top: 1.18, boostAccel: 1, boostSeconds: 1.6 },
  diesel: { accel: 0.95, top: 0.92, boostAccel: 0.9, boostSeconds: 1.8, mass: 1.6 },
  jet: { accel: 0.9, top: 1.08, boostAccel: 1.35, boostSeconds: 3.6 },
  mower: { accel: 0.4, top: 0.95, boostAccel: 0.9, boostSeconds: 1.6, surge: true },
};
export const WHEEL_SCALE: Record<WheelId, number> = { tiny: 0.65, normal: 1, huge: 1.4 };

export function presetFor(l: Loadout): VehiclePreset {
  const b = BODIES[l.body], e = ENGINES[l.engine], k = WHEEL_SCALE[l.wheels];
  const width = b.wheel.width * (k > 1 ? 1.2 : k < 1 ? 0.75 : 1);
  return {
    ...b,
    mass: b.mass * (e.mass ?? 1),
    wheel: { ...b.wheel, radius: b.wheel.radius * k, width, x: b.wheel.x + (width - b.wheel.width) / 2 },
    drive: {
      ...b.drive, accel: b.drive.accel * e.accel, topSpeed: b.drive.topSpeed * e.top,
      boostAccel: b.drive.boostAccel * e.boostAccel, boostTopSpeed: b.drive.boostTopSpeed * e.top,
    },
    boostSeconds: e.boostSeconds,
    surge: e.surge ?? false,
  };
}
