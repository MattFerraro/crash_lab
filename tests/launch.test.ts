import { beforeEach, describe, expect, it } from 'vitest';
import { IDLE, type Actions } from '../src/input/actions';
import { LIP_Z } from '../src/sim/data';
import type { SimEvent } from '../src/sim/events';
import { Sim } from '../src/sim/sim';

let sim: Sim;
let log: { t: number; e: SimEvent; z: number; y: number }[];
beforeEach(async () => { sim = await Sim.create(); log = []; });

function run(seconds: number, input: Partial<Actions> | ((t: number) => Partial<Actions>), until?: () => boolean) {
  const end = sim.time + seconds;
  while (sim.time < end && !until?.()) {
    sim.step({ ...IDLE, ...(typeof input === 'function' ? input(sim.time) : input) });
    const p = sim.vehicle.pose.pos;
    for (const e of sim.drainEvents()) log.push({ t: sim.time, e, z: p.z, y: p.y });
  }
}
const first = (type: SimEvent['type']) => log.find((l) => l.e.type === type);
const upY = () => { const r = sim.vehicle.pose.rot; return 1 - 2 * (r.x ** 2 + r.z ** 2); };

describe('the opening jump', () => {
  it('works holding only the accelerator', () => {
    let to30 = 0;
    run(9, { throttle: 1 }, () => { if (!to30 && sim.vehicle.speed >= 30) to30 = sim.time; return false; });
    const takeoff = first('takeoff')!, glass = first('glass')!, land = first('land')!;
    const land_ = land.e as Extract<SimEvent, { type: 'land' }>;
    const pins = log.filter((l) => l.e.type === 'pin');
    expect(to30).toBeGreaterThan(1.2);
    expect(to30).toBeLessThan(2);
    expect(takeoff.t).toBeLessThan(5);
    expect(glass.t).toBeLessThan(land.t);
    expect(LIP_Z - land.z).toBeGreaterThan(80);
    expect(LIP_Z - land.z).toBeLessThan(105);
    expect(land_.clean).toBe(true);
    expect(land_.impact).toBeGreaterThan(10);
    expect(pins.length).toBeGreaterThanOrEqual(6);
    expect(first('wreck')).toBeUndefined();
    expect(sim.vehicle.speed).toBeGreaterThan(15);
  });

  it('does not carry a pin away under the chassis', () => {
    run(9, { throttle: 1 });
    const p = sim.vehicle.pose.pos;
    expect(Math.min(...sim.pins!.pins.map((q) => q.pose.pos.distanceTo(p)))).toBeGreaterThan(3);
  });

  it('bounces on landing but settles within two seconds', () => {
    for (const g of sim.reactive) for (const p of g.props) p.body.setEnabled(false);
    run(9, { throttle: 1 }, () => !!first('land'));
    run(2, { throttle: 1 });
    const heights: number[] = [];
    run(0.5, { throttle: 1 }, () => { heights.push(sim.vehicle.pose.pos.y); return false; });
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.3);
  });

  it('still works with boost, partial throttle or a crooked start', async () => {
    for (const input of [{ throttle: 1, boost: true }, { throttle: 0.7 }]) {
      sim = await Sim.create(); log = [];
      run(9, input);
      expect(first('glass'), JSON.stringify(input)).toBeDefined();
      expect(first('land'), JSON.stringify(input)).toBeDefined();
      expect(first('wreck')).toBeUndefined();
    }
    sim = await Sim.create(); log = [];
    run(9, (t) => ({ throttle: 1, steer: t < 0.3 ? 0.4 : 0 }));
    expect(first('takeoff')).toBeDefined();
  });
});

describe('driving', () => {
  it('sits still at rest and level', () => {
    run(3, {});
    expect(sim.vehicle.speed).toBeLessThan(0.05);
    expect(upY()).toBeGreaterThan(0.999);
  });
  it('steers right, brakes, then reverses', () => {
    run(1.2, { throttle: 1 });
    const x = sim.vehicle.pose.pos.x;
    run(0.8, { throttle: 0.5, steer: 1 });
    expect(sim.vehicle.pose.pos.x).toBeGreaterThan(x + 1);
    run(1.5, { brake: 1 });
    run(1.5, { brake: 1 });
    expect(sim.vehicle.forwardSpeed).toBeLessThan(-5);
  });
  it('drags like a light brake when the accelerator is released', () => {
    const stop = (input: Partial<Actions>) => { sim.vehicle.place(-60, 110, 0, 25); run(1, input); return 25 - sim.vehicle.speed; };
    const lifted = stop({}), braking = stop({ brake: 1 });
    expect(lifted).toBeGreaterThan(7);
    expect(lifted).toBeLessThan(braking * 0.5);
  });
  it('survives flat-out full lock without rolling over', () => {
    run(12, { throttle: 1, steer: 1 });
    expect(upY()).toBeGreaterThan(0.7); // it may be up on the bank
    expect(first('wreck')).toBeUndefined();
    expect(first('upright')).toBeUndefined();
  });
});

describe('air and recovery', () => {
  /** Rolls until the truck is this far over, then lets go for good. */
  const rollOnto = (tilt: number) => {
    let released = false;
    return () => ({ steer: (released ||= upY() < -tilt) ? 0 : 1 });
  };
  const launch = () => run(6, { throttle: 1 }, () => sim.vehicle.airborne && sim.vehicle.pose.pos.y > 5);

  it('awards a flip for a held stick and allows one air jump', () => {
    launch();
    run(0.05, { jump: true }); // held for several steps on purpose: only the first may count
    run(1.5, { pitch: -1 });
    expect(log.some((l) => l.e.type === 'stunt' && l.e.kind === 'flip')).toBe(true);
    expect(log.filter((l) => l.e.type === 'jump')).toHaveLength(1);
  });
  it('does not credit an ordinary jump as a stunt', () => {
    run(9, { throttle: 1 });
    expect(first('stunt')).toBeUndefined();
  });
  it('turns a roof landing into a wreck, then gives control back within two seconds', () => {
    launch();
    run(4, rollOnto(0.9), () => !!first('wreck'));
    const wreck = first('wreck')!;
    expect(wreck).toBeDefined();
    run(3, { throttle: 1 }, () => !!first('respawn'));
    expect(first('respawn')!.t - wreck.t).toBeLessThan(2);
    run(1, { throttle: 1 });
    expect(sim.vehicle.speed).toBeGreaterThan(10);
    expect(upY()).toBeGreaterThan(0.95);
    expect(log.filter((l) => l.e.type === 'wreck')).toHaveLength(1);
  });
  it.each([0.7, 0.8, 0.9, 0.98])('wrecks whichever way up it lands (roll until up.y < -%s)', (tilt) => {
    launch();
    run(4, rollOnto(tilt), () => !!first('wreck') || !!first('land'));
    expect(first('wreck')).toBeDefined();
  });
  it('survives a minute of random mashing and stays in the arena', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let held: Partial<Actions> = {};
    let next = 0;
    run(60, (t) => {
      if (t > next) {
        next = t + 0.2 + rnd();
        held = { throttle: rnd() < 0.8 ? 1 : 0, brake: rnd() < 0.15 ? 1 : 0, steer: rnd() * 2 - 1, pitch: rnd() * 2 - 1, boost: rnd() < 0.5, handbrake: rnd() < 0.2 };
      }
      return { ...held, jump: rnd() < 0.02, rescue: rnd() < 0.0005 };
    });
    const p = sim.vehicle.pose.pos;
    expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
    expect((p.x / 250) ** 2 + (p.z / 190) ** 2).toBeLessThan(1);
  });
});

describe('rebuilding', () => {
  it('restores pins and glass once the player is far away', () => {
    run(8, { throttle: 1 });
    expect(sim.glass!.broken).toBe(true);
    sim.vehicle.toStart();
    run(22, {});
    expect(sim.pins!.state).toBe('intact');
    expect(sim.glass!.state).toBe('intact');
    expect(sim.pins!.pins.every((p) => !p.down)).toBe(true);
    log = [];
    run(9, { throttle: 1 });
    expect(first('glass')).toBeDefined();
    expect(first('pin')).toBeDefined();
  });
});
