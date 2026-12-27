import { describe, expect, it } from 'vitest';
import { IDLE, type Actions } from '../src/input/actions';
import { OPTIONS, sanitize, STOCK } from '../src/sim/garage';
import { Sim } from '../src/sim/sim';

describe('garage', () => {
  it('every body drives, turns and rests level', async () => {
    for (const body of OPTIONS.body) for (const wheels of OPTIONS.wheels) {
      const sim = await Sim.create('stadium', { ...STOCK[body], engine: 'v8', wheels });
      const go = (s: number, a: Partial<Actions>) => { for (let i = 0; i < s * 60; i++) sim.step({ ...IDLE, ...a }); };
      const up = () => { const r = sim.vehicle.pose.rot; return 1 - 2 * (r.x ** 2 + r.z ** 2); };
      go(1.5, {});
      expect(sim.vehicle.speed, body).toBeLessThan(0.1);
      expect(up(), body).toBeGreaterThan(0.995);
      sim.vehicle.place(60, 110, 0.6, 10);
      go(3, { throttle: 1, steer: 1 });
      expect(up(), `${body}/${wheels} turning`).toBeGreaterThan(0.85);
      sim.dispose();
    }
  }, 60000);

  it('swaps cars mid-session, in place, and cleans up after itself', async () => {
    const sim = await Sim.create();
    for (let i = 0; i < 60; i++) sim.step({ ...IDLE, throttle: 1 });
    const { x, z } = sim.vehicle.pose.pos.clone(), bodies = sim.world.bodies.len();
    for (const body of OPTIONS.body) sim.setLoadout(STOCK[body]);
    expect(sim.world.bodies.len()).toBe(bodies);
    expect(Math.hypot(sim.vehicle.pose.pos.x - x, sim.vehicle.pose.pos.z - z)).toBeLessThan(0.1);
    for (let i = 0; i < 60; i++) sim.step(IDLE);
    expect(sim.vehicle.speed).toBeLessThan(0.2);
  });

  it('survives junk saves', () => {
    expect(sanitize(null)).toEqual(STOCK.pickup);
    expect(sanitize({ body: 'tank', engine: 'jet', paint: 7 })).toEqual({ ...STOCK.pickup, engine: 'jet' });
  });
});
