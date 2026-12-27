import { DT } from './data';
import type { Emit } from './events';

const TURN = Math.PI * 2;
const FIRST = (300 / 360) * TURN;

/** Accumulates rotation about the vehicle's own axes while it is airborne. */
export class StuntTracker {
  private pitch = 0;
  private roll = 0;
  private flips = 0;
  private rolls = 0;
  private yaw = 0;
  private spins = 0;

  reset(): void { this.pitch = this.roll = this.yaw = this.flips = this.rolls = this.spins = 0; }

  air(localPitchRate: number, localYawRate: number, localRollRate: number, emit: Emit): void {
    this.pitch += localPitchRate * DT;
    this.roll += localRollRate * DT;
    this.yaw += localYawRate * DT;
    if (Math.abs(this.yaw) >= FIRST + this.spins * TURN) emit({ type: 'stunt', kind: 'spin', count: ++this.spins });
    if (Math.abs(this.pitch) >= FIRST + this.flips * TURN) emit({ type: 'stunt', kind: 'flip', count: ++this.flips });
    if (Math.abs(this.roll) >= FIRST + this.rolls * TURN) emit({ type: 'stunt', kind: 'roll', count: ++this.rolls });
  }
}
