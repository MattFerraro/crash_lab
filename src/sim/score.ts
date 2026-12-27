import type { SimEvent } from './events';

/** Stunt-park points: tricks add up in the air and only count once you land on your wheels. */
export class ScoreKeeper {
  best = 0;
  total = 0;
  private pending = 0;
  private kinds = new Set<string>();

  /** Returns the points just banked, if any. */
  on(e: SimEvent): number {
    switch (e.type) {
      case 'stunt': this.pending += e.kind === 'flip' ? 30 : e.kind === 'roll' ? 20 : 15; this.kinds.add(e.kind); return 0;
      case 'land': {
        const points = Math.round((this.pending + Math.max(0, e.airtime - 1) * 8) * Math.max(1, this.kinds.size));
        this.clear();
        if (!e.clean || points < 5) return 0;
        this.best = Math.max(this.best, points);
        this.total += points;
        return points;
      }
      case 'wreck': case 'respawn': case 'upright': this.clear(); return 0;
      default: return 0;
    }
  }
  private clear(): void { this.pending = 0; this.kinds.clear(); }
}
