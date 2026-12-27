import type { PadMap } from './input/input';
import { sanitize, STOCK, type BodyId, type Loadout } from './sim/garage';
import type { AirStyle } from './sim/data';
import type { LevelId } from './sim/level';

const KEY = 'crash-lab';
export interface Save {
  version: 2; muted: boolean; shake: boolean; volume: number; level: LevelId;
  loadout: Loadout;
  /** Flight style by level, once the player has touched the switch there. */
  air: Partial<Record<LevelId, AirStyle>>;
  /** The last build of every body, so switching back finds it as it was. */
  builds: Record<BodyId, Loadout>;
  bests: { airtime: number; pins: number; spins: number; chain: number; points: number };
  pads: Record<string, PadMap>;
}
export const calmDefault = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fresh = (): Save => ({
  version: 2, muted: false, shake: !calmDefault(), volume: 0.7, level: 'stadium',
  loadout: { ...STOCK.pickup }, builds: structuredClone(STOCK),
  bests: { airtime: 0, pins: 0, spins: 0, chain: 0, points: 0 }, pads: {}, air: {},
});

/** Anything missing, corrupt or unknown falls back to its default, field by field. */
export function loadSave(): Save {
  const save = fresh();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw?.version !== 1 && raw?.version !== 2) return save;
    if (typeof raw.muted === 'boolean') save.muted = raw.muted;
    if (typeof raw.shake === 'boolean') save.shake = raw.shake;
    if (Number.isFinite(raw.volume)) save.volume = Math.min(1, Math.max(0, raw.volume));
    if (raw.level === 'stunt') save.level = 'stunt';
    for (const id of ['stadium', 'stunt'] as const) if (raw.air?.[id] === 'free' || raw.air?.[id] === 'launch') save.air[id] = raw.air[id];
    if (raw.loadout) save.loadout = sanitize(raw.loadout);
    for (const body of Object.keys(STOCK) as BodyId[]) if (raw.builds?.[body]) save.builds[body] = { ...sanitize(raw.builds[body]), body };
    for (const k of Object.keys(save.bests) as (keyof Save['bests'])[]) if (Number.isFinite(raw.bests?.[k])) save.bests[k] = raw.bests[k];
    if (raw.pads && typeof raw.pads === 'object') save.pads = raw.pads;
  } catch { /* defaults */ }
  return save;
}
export function storeSave(save: Save): void {
  try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode or full */ }
}
