import type { PropKind, Vec3 } from './data';

/** Everything the simulation tells the outside world. Views, audio and HUD only listen. */
export type SimEvent =
  | { type: 'takeoff' }
  | { type: 'jump'; air: boolean }
  | { type: 'land'; airtime: number; clean: boolean; impact: number }
  | { type: 'flight'; airtime: number }
  | { type: 'stunt'; kind: 'flip' | 'roll' | 'spin'; count: number }
  | { type: 'glass'; at: Vec3; velocity: Vec3 }
  | { type: 'pin'; down: number; total: number }
  | { type: 'impact'; at: Vec3; strength: number; what: 'pin' | 'prop' | 'vehicle' }
  /** Something broke. `chain` counts everything set off since things last went quiet. */
  | { type: 'break'; kind: PropKind; at: Vec3; velocity: Vec3; chain: number }
  | { type: 'loop'; done: boolean }
  | { type: 'wreck'; at: Vec3 }
  | { type: 'respawn'; at: Vec3 }
  | { type: 'upright' }
  | { type: 'rebuild'; group: string };
export type Emit = (event: SimEvent) => void;
