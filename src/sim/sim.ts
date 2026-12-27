import RAPIER from '@dimforge/rapier3d-compat';
import type { Actions } from '../input/actions';
import { DT, GRAVITY, GROUPS } from './data';
import type { SimEvent } from './events';
import { presetFor, STOCK, type Loadout } from './garage';
import type { Level, LevelId } from './level';
import { LEVELS } from './levels';
import { Glass, PinRack, type PropGroup, type Visible } from './props';
import { ReactiveGroup, Reactions } from './reactions';
import { Vehicle } from './vehicle';

/** The whole game minus pixels and sound. Runs identically in the browser and in tests. */
export class Sim {
  readonly world: RAPIER.World;
  vehicle: Vehicle;
  /** Only where the level has a bowling lane. */
  readonly pins: PinRack | null;
  readonly glass: Glass | null;
  readonly reactive: ReactiveGroup[];
  /** Everything that can be rebuilt. */
  readonly groups: PropGroup[];
  time = 0;
  /** Replaced by the view. Assume visible until told otherwise. */
  visible: Visible = () => true;

  private readonly reactions: Reactions;
  private events: SimEvent[] = [];
  private readonly queue = new RAPIER.EventQueue(true);
  private readonly emit = (e: SimEvent) => { this.events.push(e); };

  static async create(level: LevelId = 'stadium', loadout: Loadout = STOCK.pickup): Promise<Sim> {
    await RAPIER.init();
    return new Sim(LEVELS[level], loadout);
  }

  private constructor(readonly level: Level, loadout: Loadout) {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = DT;
    level.build(this.world);
    this.pins = level.bowling ? new PinRack(this.world) : null;
    this.glass = level.bowling ? new Glass(this.world) : null;
    this.reactive = level.groups.map((s) => new ReactiveGroup(this.world, s));
    this.groups = [...(this.pins && this.glass ? [this.pins, this.glass] : []), ...this.reactive];
    this.world.step(this.queue); // primes the query structures the raycasts need
    this.queue.clear();
    for (const p of this.pins?.pins ?? []) p.rebuild();
    for (const g of this.reactive) for (const p of g.props) p.restore();
    this.vehicle = new Vehicle(this.world, presetFor(loadout), level, this.emit);
    this.reactions = new Reactions(this.reactive, this.pins?.pins ?? [], { blast: (at) => this.vehicle.blast(at) }, this.emit);
    this.events = [];
  }

  /** Swaps the car on the spot, back on its wheels. */
  setLoadout(loadout: Loadout): void {
    const old = this.vehicle, { pos, rot } = old.focus;
    const down = this.world.castRay(new RAPIER.Ray(pos, { x: 0, y: -1, z: 0 }), 200, true, undefined, GROUPS.rayGround);
    const yaw = Math.atan2(2 * (rot.w * rot.y + rot.x * rot.z), 1 - 2 * (rot.x * rot.x + rot.y * rot.y));
    const at = { x: pos.x, y: down ? pos.y - down.timeOfImpact : 0, z: pos.z };
    const spawns = old.spawnCount;
    old.dispose();
    this.vehicle = new Vehicle(this.world, presetFor(loadout), this.level, this.emit);
    this.vehicle.airStyle = old.airStyle;
    this.vehicle.place(at.x, at.z, yaw, 0, at.y);
    this.vehicle.spawnCount = spawns; // same place: the camera need not cut
  }
  dispose(): void { this.queue.free(); this.world.free(); }

  step(input: Actions): void {
    this.time += DT;
    this.vehicle.step(input);
    this.world.step(this.queue);
    this.vehicle.afterStep();
    this.queue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const pane = this.glass?.collider.handle ?? -1;
      if (this.glass && (h1 === pane || h2 === pane)) {
        const other = this.world.getCollider(h1 === pane ? h2 : h1);
        if (other) this.glass.hit(other, this.emit);
        return;
      }
      this.reactions.hit(h1, 0);
      this.reactions.hit(h2, 0);
    });
    this.queue.drainContactForceEvents((e) => {
      const force = e.totalForceMagnitude();
      for (const h of [e.collider1(), e.collider2()]) this.reactions.hitAbove(h, force);
    });
    this.reactions.step();
    this.pins?.update(this.emit);
    for (const g of this.reactive) g.update();
    for (const g of this.groups) {
      const was = g.state;
      g.tick(this.vehicle.pose.pos, this.visible, this.emit);
      if (was !== 'rebuilding' && g.state === 'rebuilding' && g instanceof ReactiveGroup) this.reactions.cancel(g);
    }
  }

  rebuildAll(): void {
    for (const g of this.groups) g.rebuild(this.emit);
    for (const g of this.reactive) this.reactions.cancel(g);
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
