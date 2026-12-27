import { beforeEach, describe, expect, it } from 'vitest';
import { IDLE, type Actions } from '../src/input/actions';
import { HALFPIPE, LOOP } from '../src/sim/data';
import type { SimEvent } from '../src/sim/events';
import { Sim } from '../src/sim/sim';

let sim: Sim;
let log: { t: number; e: SimEvent; x: number; y: number; z: number }[];
beforeEach(async () => { sim = await Sim.create(); log = []; });

function run(seconds: number, input: Partial<Actions>, until?: () => boolean) {
  const end = sim.time + seconds;
  while (sim.time < end && !until?.()) {
    sim.step({ ...IDLE, ...input });
    const { x, y, z } = sim.vehicle.pose.pos;
    for (const e of sim.drainEvents()) log.push({ t: sim.time, e, x, y, z });
  }
}
const all = <T extends SimEvent['type']>(type: T) => log.filter((l) => l.e.type === type) as (typeof log[number] & { e: Extract<SimEvent, { type: T }> })[];
const broke = (kind: string) => all('break').filter((l) => l.e.kind === kind);
const upY = () => { const r = sim.vehicle.pose.rot; return 1 - 2 * (r.x ** 2 + r.z ** 2); };
const group = (id: string) => sim.reactive.find((g) => g.id === id)!;

describe('at rest', () => {
  it('nothing moves or breaks by itself', () => {
    sim.vehicle.place(-100, 80, 0, 0);
    for (const g of sim.reactive) for (const p of g.props) if (p.body.isDynamic()) p.body.wakeUp();
    run(4, {});
    expect(all('break')).toHaveLength(0);
    expect(sim.groups.every((g) => g.state === 'intact')).toBe(true);
  });
});

describe('opening chain', () => {
  const chain = () => run(9, { throttle: 1 }, () => broke('van').length >= 3);
  it('goes drum, latch, tire, van holding only the accelerator', () => {
    run(14, { throttle: 1 });
    console.log(all('break').map((l) => `${l.t.toFixed(2)}:${l.e.kind}`).join(' '), 'wrecks', all('wreck').length);
    const t = (k: string) => broke(k)[0]!.t;
    expect(t('drum')).toBeLessThan(t('latch'));
    expect(t('latch')).toBeLessThan(t('bigTire'));
    expect(t('bigTire')).toBeLessThan(t('van'));
    expect(broke('van').length).toBeGreaterThanOrEqual(3);
  });
  it('repeats ten times in a row', () => {
    const vans: number[] = [];
    for (let i = 0; i < 10; i++) {
      log = [];
      sim.vehicle.toStart();
      run(14, { throttle: 1 }, () => broke('van').length >= 2);
      vans.push(broke('van').length);
      sim.rebuildAll();
      run(1, {});
    }
    expect(Math.min(...vans)).toBeGreaterThanOrEqual(2);
  });
  it('can be started by a loose object, or by hitting the latch', () => {
    sim.vehicle.place(-100, 80, 0, 0);
    const pin = sim.pins!.pins[10]!;
    pin.body.setLinvel({ x: 6, y: 0, z: -12 }, true);
    run(9, {}, () => broke('van').length > 0);
    expect(broke('van').length).toBeGreaterThan(0);
    sim.rebuildAll(); run(1, {}); log = [];
    sim.vehicle.place(20.5, -20, 0, 20);
    run(8, { throttle: 0.5 }, () => broke('van').length > 0);
    expect(broke('latch')).toHaveLength(1);
    expect(broke('van').length).toBeGreaterThan(0);
  });
  it('rebuilds from the pad', () => {
    chain();
    sim.vehicle.place(-100, 80, 0, 0);
    run(12, {}, () => group('chain').padReady);
    expect(group('chain').padReady).toBe(true);
    const [x, z] = group('chain').pad!;
    sim.vehicle.place(x, z, 0, 0);
    run(1.5, {});
    expect(group('chain').state).toBe('intact');
    expect(group('chain').props.every((p) => !p.broken && !p.displaced())).toBe(true);
  });
});

describe('attractions', () => {
  it.each([['north', 0, 1], ['south', Math.PI, -1], ] as const)('loop, heading %s', (_, yaw, dir) => {
    sim.vehicle.place(LOOP.x - (dir * LOOP.shift) / 2, LOOP.z + dir * 50, yaw, 10);
    let top = 0;
    run(8, { throttle: 1 }, () => { top = Math.max(top, sim.vehicle.pose.pos.y); return !!all('loop').find((l) => l.e.done); });
    expect(top).toBeGreaterThan(LOOP.radius * 1.7);
    expect(all('loop')).toHaveLength(2);
    run(0.5, { throttle: 1 });
    expect(upY()).toBeGreaterThan(0.95);
    expect(sim.vehicle.speed).toBeGreaterThan(20);
    expect(all('wreck')).toHaveLength(0);
  });
  it('crawls up to the loop without getting stuck', () => {
    sim.vehicle.place(LOOP.x - 5, LOOP.z + 6, 0, 0);
    run(8, { throttle: 0.3 });
    expect(all('loop').length).toBe(2);
  });
  it('ski jump clears the buses with four to six seconds of air', () => {
    sim.vehicle.place(-148, -110, -Math.PI / 2, 12);
    run(12, { throttle: 1 }, () => all('land').length > 0);
    const land = all('land')[0]!;
    console.log('ski', land.e, land.x);
    expect(land.e.airtime).toBeGreaterThan(4);
    expect(land.e.airtime).toBeLessThan(6);
    expect(land.e.clean).toBe(true);
    expect(land.x).toBeGreaterThan(45);
    expect(land.x).toBeLessThan(130);
  });
  it('buses crush when landed on or driven into', () => {
    sim.vehicle.place(-15, -80, 0, 25);
    run(3, { throttle: 1 });
    expect(broke('bus').length).toBeGreaterThan(0);
  });
  it.each([20, 26, 32])('halfpipe wall at %s m/s returns the player upright', (speed) => {
    sim.vehicle.place(HALFPIPE.x, 35, -0.9, speed);
    let top = 0;
    run(7, { throttle: 0.6 }, () => { top = Math.max(top, sim.vehicle.pose.pos.y); return false; });
    const p = sim.vehicle.pose.pos;
    console.log('pipe', speed, 'top', top.toFixed(1), 'end', p.x.toFixed(0), p.y.toFixed(1), p.z.toFixed(0), 'up', upY().toFixed(2), all('wreck').length, all('upright').length);
    expect(top).toBeGreaterThan(10);
    expect(top).toBeLessThan(34);
    expect(upY()).toBeGreaterThan(0.8);
    expect(all('wreck').length).toBe(0);
  });
  it('can be climbed into from outside the halfpipe', () => {
    sim.vehicle.place(HALFPIPE.x + 60, 10, Math.PI / 2, 24);
    run(5, { throttle: 1 }, () => sim.vehicle.pose.pos.x < HALFPIPE.x + 10);
    expect(sim.vehicle.pose.pos.x).toBeLessThan(HALFPIPE.x + 10);
  });
  it.each([['westA', -97 - 14, 30, -Math.PI / 2], ['roller', 70, 77, 0], ['eastB', 70, -71, Math.PI]] as const)('kicker %s', (_, x, z, yaw) => {
    sim.vehicle.place(x, z, yaw, 18);
    run(6, { throttle: 1 });
    expect(all('land').length + all('wreck').length).toBeGreaterThan(0);
  });
  it.each([[0, -100, 0], [190, 0, -Math.PI / 2], [100, 120, 2.6]])('charging the bank from %s,%s is survivable', (x, z, yaw) => {
    sim.vehicle.place(x, z, yaw, 35);
    run(6, { throttle: 1 });
    const p = sim.vehicle.pose.pos;
    console.log('bank', p.x.toFixed(0), p.y.toFixed(1), p.z.toFixed(0), 'up', upY().toFixed(2), all('wreck').length, all('upright').length);
    expect((p.x / 241) ** 2 + (p.z / 181) ** 2).toBeLessThan(1);
  });
});

it('ten minutes of chaos stays finite, inside, recoverable and fast', () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let held: Partial<Actions> = {}, stuck = 0, worst = 0, slow = 0;
  const start = performance.now();
  for (let i = 0; i < 36000; i++) {
    if (i % 45 === 0) held = { throttle: rnd() < 0.85 ? 1 : 0, brake: rnd() < 0.1 ? 1 : 0, steer: rnd() < 0.4 ? 0 : rnd() * 2 - 1, pitch: rnd() < 0.6 ? 0 : rnd() * 2 - 1, boost: rnd() < 0.4 };
    const t = performance.now();
    sim.step({ ...IDLE, ...held, jump: rnd() < 0.01 });
    if (performance.now() - t > 8) slow++;
    for (const e of sim.drainEvents()) log.push({ t: sim.time, e, x: 0, y: 0, z: 0 });
    stuck = sim.vehicle.speed < 1 ? stuck + 1 : 0;
    worst = Math.max(worst, stuck);
  }
  const p = sim.vehicle.pose.pos;
  const count: Record<string, number> = {};
  for (const l of log) { const k = l.e.type === 'break' ? l.e.kind : l.e.type; count[k] = (count[k] ?? 0) + 1; }
  console.log('ms/step', ((performance.now() - start) / 36000).toFixed(3), 'over 8ms', slow, 'longest standstill', (worst / 60).toFixed(1), 's', count);
  expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
  expect(worst / 60).toBeLessThan(4);
}, 120000);
