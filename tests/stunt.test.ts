import { beforeEach, describe, expect, it } from 'vitest';
import { IDLE, type Actions } from '../src/input/actions';
import type { SimEvent } from '../src/sim/events';
import { STOCK, OPTIONS } from '../src/sim/garage';
import { Sim } from '../src/sim/sim';
import { INNER_X, KEYS, MOUNTAIN, PARK, roadAt, SCALE, SLIDES, SPIKES } from '../src/sim/stunt';

let sim: Sim, log: { t: number; e: SimEvent; x: number; y: number; z: number }[], top: number;
beforeEach(async () => { sim = await Sim.create('stunt'); log = []; top = -99; });
function run(seconds: number, input: Partial<Actions>, until?: () => boolean) {
  const end = sim.time + seconds;
  while (sim.time < end && !until?.()) {
    sim.step({ ...IDLE, ...input });
    const { x, y, z } = at();
    top = Math.max(top, y);
    for (const e of sim.drainEvents()) log.push({ t: sim.time, e, x, y, z });
  }
}
const all = (type: SimEvent['type']) => log.filter((l) => l.e.type === type);
const at = () => sim.vehicle.pose.pos.clone().divideScalar(SCALE);
const upY = () => { const r = sim.vehicle.pose.rot; return 1 - 2 * (r.x ** 2 + r.z ** 2); };
/** Place and measure in plan units. */
const put = (x: number, z: number, yaw: number, speed: number, y = 0) => sim.vehicle.place(x * SCALE, z * SCALE, yaw, speed, y * SCALE);
const { deck } = PARK, E = -Math.PI / 2, S = Math.PI;

describe('stunt park', () => {
  it('starts level, facing down the south floor', () => {
    run(2, {});
    expect(sim.vehicle.speed).toBeLessThan(0.05);
    expect(upY()).toBeGreaterThan(0.999);
    run(3, { throttle: 1 });
    expect(at().x).toBeGreaterThan(-135);
  });
  it('drives straight through the cave under the grid', () => {
    put(112, 165, 0, 15);
    run(12, { throttle: 0.6 }, () => at().z < -62);
    console.log('cave', at().x.toFixed(0), at().y.toFixed(1), at().z.toFixed(0), 'top', top.toFixed(1), 'wrecks', all('wreck').length);
    expect(at().z).toBeLessThan(-62);
    expect(top).toBeLessThan(13);
  });
  it('carries cars across the grid above it', () => {
    put(40, 90, E, 15, deck.y);
    run(6, { throttle: 0.5 }, () => at().x > 150);
    expect(at().x).toBeGreaterThan(150);
    expect(at().y).toBeGreaterThan(deck.y);
  });
  it.each([['orange', SLIDES.orange, S, 1], ['yellow', SLIDES.yellow, 0, -1]] as const)('%s slide throws you off the deck', (_, s, yaw, dir) => {
    put(s.x, s.z - dir * 22, yaw, 12, deck.y);
    run(8, { throttle: 0.8 }, () => all('land').length > 0 && Math.abs(at().z - s.z) > 60);
    console.log('slide', at().y.toFixed(1), (dir * (at().z - s.z)).toFixed(0), 'wrecks', all('wreck').length, all('land').map((l) => l.y.toFixed(1)).join(' '));
    expect(dir * (at().z - s.z)).toBeGreaterThan(60);
    expect(all('wreck')).toHaveLength(0);
  });
  it('clears the spikes flat out, and wrecks when it does not', () => {
    put(-20, SPIKES.z, E, 15, deck.y);
    run(9, { throttle: 1 }, () => at().x > SPIKES.x1 + 5 || all('wreck').length > 0);
    expect(all('wreck')).toHaveLength(0);
    expect(at().x).toBeGreaterThan(SPIKES.x1);
    log = [];
    put(SPIKES.x0 + 20, SPIKES.z, E, 5, deck.y);
    run(4, {}, () => all('wreck').length > 0);
    expect(all('wreck').length).toBe(1);
    run(3, {});
    expect(all('respawn').length).toBe(1);
  });
  it('climbs the rim road to the upper storey', () => {
    const x = -(PARK.halfX - 13);
    put(x, deck.south + 70, 0, 20, roadAt(deck.south + 70));
    run(6, { throttle: 0.7 }, () => at().z < 60);
    console.log('road', at().x.toFixed(0), at().y.toFixed(1), at().z.toFixed(0));
    expect(at().y).toBeGreaterThan(deck.y);
  });
  it('goes over the mountain and through the pipes', () => {
    put(MOUNTAIN.x - 85, MOUNTAIN.z, E, 28);
    run(5, { throttle: 1 }, () => at().x > MOUNTAIN.x);
    expect(top).toBeGreaterThan(MOUNTAIN.height);
    put(162, -115, 0, 25);
    top = 0;
    run(5, { throttle: 0.8 });
    console.log('pipe', at().y.toFixed(1), at().z.toFixed(0), 'top', top.toFixed(1), all('wreck').length);
    expect(top).toBeGreaterThan(5);
  });
  it('green quarter pipe gives real air', () => {
    put(62, -140, 0, 28);
    run(4, { throttle: 1 });
    console.log('quarter top', top.toFixed(1));
    expect(top).toBeGreaterThan(18);
  });
  it('launch spin: straight flies flat, a clipped edge tumbles, and the stick only nudges', () => {
    const tricks = () => log.filter((l) => l.e.type === 'stunt').length;
    put(-45, 143, -Math.PI / 2, 28);
    run(7, { throttle: 0.7 }, () => all('land').length > 0);
    expect(tricks()).toBe(0);
    expect(all('wreck')).toHaveLength(0);
    log = [];
    put(-45, 128, -Math.PI / 2, 28);
    run(7, { throttle: 0.7 });
    expect(tricks()).toBeGreaterThan(0);
    // The same held stick that flips the car freely in one style barely turns it in the other.
    const held = (style: 'free' | 'launch') => {
      sim.vehicle.airStyle = style;
      sim.vehicle.place(0, 0, 0, 0, 60);
      run(0.9, { pitch: 1 });
      return Math.abs(sim.vehicle.body.angvel().x);
    };
    expect(held('free')).toBeGreaterThan(4);
    expect(held('launch')).toBeLessThan(2.5);
  });
  it('remembers collected keys until all are found', () => {
    for (const k of KEYS) { put(k.x, k.z, 0, 0, k.y - 1); run(0.05, {}); }
    expect(log.filter((l) => l.e.type === 'break' && l.e.kind === 'key')).toHaveLength(KEYS.length);
  });
  it.each(OPTIONS.body)('ten minutes of chaos in the %s: finite, inside, never stuck', (body) => {
    sim.setLoadout({ ...STOCK[body] });
    let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let held: Partial<Actions> = {}, still = 0, worst = 0, where = '';
    const t0 = performance.now(), n = 18000;
    for (let i = 0; i < n; i++) {
      if (i % 45 === 0) held = { throttle: rnd() < 0.9 ? 1 : 0, brake: rnd() < 0.08 ? 1 : 0, steer: rnd() < 0.4 ? 0 : rnd() * 2 - 1, pitch: rnd() < 0.6 ? 0 : rnd() * 2 - 1, boost: rnd() < 0.4 };
      sim.step({ ...IDLE, ...held, jump: rnd() < 0.01 });
      sim.drainEvents();
      still = sim.vehicle.speed < 1 ? still + 1 : 0;
      if (still > worst) { worst = still; where = `${at().x.toFixed(0)},${at().y.toFixed(1)},${at().z.toFixed(0)} up ${upY().toFixed(2)}`; }
    }
    console.log(body, 'ms/step', ((performance.now() - t0) / n).toFixed(3), 'worst still', (worst / 60).toFixed(1), where);
    expect(Math.abs(at().x)).toBeLessThan(PARK.halfX + 6);
    expect(Math.abs(at().z)).toBeLessThan(PARK.halfZ + 6);
    expect(at().y).toBeGreaterThan(-1);
    expect(worst / 60).toBeLessThan(5);
  }, 60000);
  it('has room to respawn on every storey', () => {
    const open = (x: number, z: number) => !sim.level.badSpawn(x * SCALE, z * SCALE);
    expect([open(-120, 165), open(-140, 65), open(30, -90), open(INNER_X - 20, -90)]).toEqual([true, true, true, true]);
  });
});
