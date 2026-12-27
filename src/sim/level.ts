import type RAPIER from '@dimforge/rapier3d-compat';
import type { GroupSpec, HALFPIPE, LOOP, StripSpec } from './data';

export type LevelId = 'stadium' | 'stunt';

/** Everything the vehicle and simulation need to know about a place. */
export interface Level {
  id: LevelId;
  start: { x: number; y: number; z: number; yaw: number };
  strips: StripSpec[];
  groups: GroupSpec[];
  /** The opening glass and pin rack. */
  bowling: boolean;
  /** Touching these while driving means a wreck. */
  hazards?: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[];
  loop: typeof LOOP | null;
  halfpipe: typeof HALFPIPE | null;
  inside(x: number, z: number, margin: number): boolean;
  /** Where a recovery must never drop the player. */
  badSpawn(x: number, z: number): boolean;
  build(world: RAPIER.World): void;
}
