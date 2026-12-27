import type RAPIER from '@dimforge/rapier3d-compat';
import type { AirStyle, GroupSpec, HALFPIPE, LOOP, StripSpec } from './data';

export type LevelId = 'stadium' | 'stunt';

/** Everything the vehicle and simulation need to know about a place. */
export interface Level {
  id: LevelId;
  start: { x: number; y: number; z: number; yaw: number };
  strips: StripSpec[];
  groups: GroupSpec[];
  /** How cars behave in flight unless the player has chosen otherwise. */
  air: AirStyle;
  /** The opening glass and pin rack. */
  bowling: boolean;
  /** Touching these while driving means a wreck. */
  hazards?: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[];
  /** Overrides how fast walls may throw you upward, for places with taller ones. */
  maxClimb?: number;
  loop: typeof LOOP | null;
  halfpipe: typeof HALFPIPE | null;
  inside(x: number, z: number, margin: number): boolean;
  /** Where a recovery must never drop the player. */
  badSpawn(x: number, z: number): boolean;
  build(world: RAPIER.World): void;
}
