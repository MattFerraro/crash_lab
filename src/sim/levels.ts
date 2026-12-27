import { badSpawn, buildArena, insideArena } from './arena';
import { ARENA, GROUP_SPECS, HALFPIPE, LOOP, STRIPS } from './data';
import type { Level, LevelId } from './level';
import { STUNT } from './stunt';

const STADIUM: Level = {
  id: 'stadium', start: { x: ARENA.start.x, y: 0, z: ARENA.start.z, yaw: 0 },
  strips: STRIPS, groups: GROUP_SPECS, air: 'free', bowling: true, loop: LOOP, halfpipe: HALFPIPE,
  inside: insideArena, badSpawn, build: buildArena,
};
export const LEVELS: Record<LevelId, Level> = { stadium: STADIUM, stunt: STUNT };
