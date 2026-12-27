import { expect, it } from 'vitest';
import { IDLE } from '../src/input/actions';
import { OPTIONS, STOCK, type WheelId } from '../src/sim/garage';
import { Sim } from '../src/sim/sim';

/** Throttle-only launches for every body and engine. One file per wheel size, so they run side by side. */
export function sweep(wheels: WheelId): void {
  it.each(OPTIONS.body.flatMap((body) => OPTIONS.engine.map((engine) => [body, engine] as const)))(`%s with %s on ${wheels} wheels clears the opening jump`, async (body, engine) => {
    const sim = await Sim.create('stadium', { ...STOCK[body], engine, wheels });
    let takeoff = 0, glass = false, land = 0, clean = false, wreck = false, pins = 0;
    for (let i = 0; i < 60 * 11; i++) {
      sim.step({ ...IDLE, throttle: 1 });
      for (const e of sim.drainEvents()) {
        if (e.type === 'takeoff' && !takeoff) takeoff = sim.time;
        if (e.type === 'glass') glass = true;
        if (e.type === 'land' && !land && glass) { land = sim.vehicle.pose.pos.z; clean = e.clean; }
        if (e.type === 'wreck' && !land) wreck = true;
        if (e.type === 'pin') pins = Math.max(pins, e.down);
      }
    }
    sim.dispose();
    expect({ glass, clean, wreck }).toEqual({ glass: true, clean: true, wreck: false });
    expect(takeoff).toBeLessThan(6.2);
    expect(land).toBeLessThan(0);
    expect(pins).toBeGreaterThanOrEqual(3);
  });
}
