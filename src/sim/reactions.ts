import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { BLAST, CRUSH, DT, GROUPS, PROPS, type GroupSpec, type Placed, type PropKind, type PropSpec, type Vec3 } from './data';
import type { Emit } from './events';
import { Pose } from './pose';
import { PropGroup, type Pin } from './props';

const UP = new Vector3(0, 1, 0);
const ZERO = { x: 0, y: 0, z: 0 };

export class Prop {
  readonly pose = new Pose();
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly spec: PropSpec;
  readonly home: Vector3;
  /** Exploded, crushed, splintered, popped or released. Each happens once per rebuild. */
  broken = false;
  private readonly crushed: RAPIER.Collider | null = null;
  private readonly homeRot: Quaternion;

  constructor(world: RAPIER.World, readonly kind: PropKind, placed: Placed, readonly group: ReactiveGroup) {
    const spec = (this.spec = PROPS[kind]);
    this.home = new Vector3(placed.x, placed.y, placed.z);
    this.homeRot = new Quaternion().setFromAxisAngle(UP, placed.yaw ?? 0);
    const held = spec.reaction === 'release' || spec.reaction === 'latch' || spec.reaction === 'pop';
    this.body = world.createRigidBody((held ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
      .setTranslation(placed.x, placed.y, placed.z).setRotation(this.homeRot).setLinearDamping(kind === 'bigTire' ? 0 : 0.15).setAngularDamping(kind === 'bigTire' ? 0 : 0.4));
    const [x, y, z] = spec.half;
    const shape = kind === 'bigTire'
      ? RAPIER.ColliderDesc.roundCylinder(x - 0.3, y - 0.3, 0.3).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 })
      : spec.round ? RAPIER.ColliderDesc.cylinder(y, x) : RAPIER.ColliderDesc.cuboid(x, y, z);
    this.collider = world.createCollider(shape.setMass(spec.mass).setFriction(kind === 'bigTire' ? 1 : 0.5).setRestitution(0.2)
      .setCollisionGroups(GROUPS.prop).setSensor(spec.reaction === 'pop')
      .setActiveEvents(spec.reaction === 'pop' ? RAPIER.ActiveEvents.COLLISION_EVENTS : RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold((spec.threshold * spec.mass) / DT), this.body);
    if (spec.reaction === 'crush') {
      this.crushed = world.createCollider(RAPIER.ColliderDesc.cuboid(x * 1.08, y * CRUSH, z).setTranslation(0, y * (CRUSH - 1), 0)
        .setMass(spec.mass).setFriction(0.6).setCollisionGroups(GROUPS.prop), this.body);
      this.crushed.setEnabled(false);
    }
    this.pose.snap(this.body);
  }

  get gone(): boolean { return this.broken && ['explode', 'splinter', 'pop'].includes(this.spec.reaction); }
  get isCrushed(): boolean { return this.broken && this.crushed !== null; }

  /** Applies the physical half of the reaction. */
  break(): void {
    this.broken = true;
    if (this.gone) this.body.setEnabled(false);
    if (this.crushed) { this.collider.setEnabled(false); this.crushed.setEnabled(true); }
    if (this.spec.reaction === 'latch') {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      this.body.setLinvel({ x: -2, y: 5, z: 2 }, true);
    }
    if (this.spec.reaction === 'release') {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      this.body.setEnabledRotations(true, false, false, true); // straight down the chute, whatever hit it
      this.body.setLinvel({ x: 0, y: -3, z: -11 }, true);
      this.body.setAngvel({ x: -3.7, y: 0, z: 0 }, true);
    }
  }
  restore(): void {
    this.broken = false;
    this.body.setEnabled(true);
    this.collider.setEnabled(true);
    this.crushed?.setEnabled(false);
    this.body.setLinvel(ZERO, true);
    this.body.setAngvel(ZERO, true);
    this.body.setTranslation(this.home, true);
    this.body.setRotation(this.homeRot, true);
    if (this.spec.reaction === 'release' || this.spec.reaction === 'latch') this.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
    else this.body.sleep();
    this.pose.snap(this.body);
  }
  update(): void {
    this.pose.capture(this.body);
    // Off the chute, the tire is free to wobble and topple.
    if (this.kind === 'bigTire' && this.broken && this.pose.pos.y < 3.3) this.body.setEnabledRotations(true, true, true, true);
  }
  displaced(): boolean { return this.pose.pos.distanceTo(this.home) > 0.8; }
}

export class ReactiveGroup extends PropGroup {
  readonly props: Prop[];
  private readonly keep: boolean;
  constructor(world: RAPIER.World, spec: GroupSpec) {
    const mid = new Vector3();
    for (const p of spec.props) mid.add(p as Vec3 as Vector3);
    mid.divideScalar(spec.props.length);
    super(spec.id, mid, Math.max(...spec.props.map((p) => mid.distanceTo(p as Vec3 as Vector3))) + 2, spec.pad);
    this.keep = spec.keep ?? false;
    this.props = spec.props.map((p) => new Prop(world, p.kind, p, this));
  }
  update(): void {
    for (const p of this.props) {
      p.update();
      if (this.state === 'intact' && p.displaced()) this.activate();
    }
  }
  protected settled(): boolean {
    if (this.keep) return this.props.every((p) => p.gone);
    return this.age > 9 || this.props.every((p) => !p.body.isDynamic() || p.body.isSleeping() || p.gone);
  }
  protected restore(): void { for (const p of this.props) p.restore(); }
}

interface Pending { prop: Prop; delay: number }
export interface Blastable { blast(at: Vec3): void }

/** Turns contacts into breakage, and breakage into more breakage, a few at a time. */
export class Reactions {
  private readonly byCollider = new Map<number, Prop>();
  private pending: Pending[] = [];
  private chain = 0;
  private quiet = 0;
  private readonly d = new Vector3();

  constructor(readonly groups: ReactiveGroup[], private readonly pins: Pin[], private readonly player: Blastable, private readonly emit: Emit) {
    for (const g of groups) for (const p of g.props) this.byCollider.set(p.collider.handle, p);
  }

  /** A contact above the prop's own threshold, or a sensor touched. */
  hit(collider: number, force: number): void {
    const prop = this.byCollider.get(collider);
    if (!prop) return;
    if (prop.spec.reaction === 'tumble') {
      this.emit({ type: 'impact', at: prop.pose.pos, strength: (force * DT) / prop.spec.mass, what: 'prop' });
    } else this.schedule(prop, 0);
  }

  /** Force events fire when either collider's threshold is met, so check this one's own. */
  hitAbove(collider: number, force: number): void {
    const prop = this.byCollider.get(collider);
    if (prop && force * DT >= prop.spec.threshold * prop.spec.mass) this.hit(collider, force);
  }

  step(): void {
    this.quiet += DT;
    if (this.quiet > 2.5) this.chain = 0;
    let budget = 8;
    const due: Prop[] = [];
    this.pending = this.pending.filter((p) => {
      p.delay -= DT;
      if (p.prop.broken) return false;
      if (p.delay > 0 || budget <= 0) return true;
      budget--;
      due.push(p.prop);
      return false;
    });
    for (const prop of due) this.break(prop);
  }

  /** Forget anything still queued for a group that is being rebuilt. */
  cancel(group: ReactiveGroup): void { this.pending = this.pending.filter((p) => p.prop.group !== group); }

  private schedule(prop: Prop, delay: number): void {
    if (prop.broken || prop.group.state === 'rebuilding') return;
    const waiting = this.pending.find((p) => p.prop === prop);
    if (waiting) waiting.delay = Math.min(waiting.delay, delay);
    else this.pending.push({ prop, delay });
  }

  private break(prop: Prop): void {
    if (prop.broken) return;
    const v = prop.body.linvel();
    prop.group.activate();
    prop.break();
    this.quiet = 0;
    this.chain++;
    this.emit({ type: 'break', kind: prop.kind, at: { x: prop.pose.pos.x, y: prop.pose.pos.y, z: prop.pose.pos.z }, velocity: { x: v.x, y: v.y, z: v.z }, chain: this.chain });
    // Whatever was leaning on it should notice.
    for (const p of prop.group.props) if (p !== prop && !p.gone && p.body.isDynamic()) p.body.wakeUp();
    if (prop.spec.reaction === 'latch') {
      for (const p of prop.group.props) if (p.spec.reaction === 'release') this.schedule(p, 0.15);
    }
    if (prop.spec.reaction === 'explode') this.explode(prop.pose.pos);
  }

  private explode(at: Vector3): void {
    const push = (body: RAPIER.RigidBody): number => {
      const d = this.d.copy(body.translation()).sub(at), gap = d.length();
      const k = 1 - gap / BLAST.radius;
      if (k <= 0) return 0;
      if (body.isDynamic()) {
        d.y += 2.5; // lift, so things fly instead of skidding
        d.setLength(BLAST.speed * k * body.mass() * Math.min(1, 90 / body.mass()));
        body.applyImpulse(d, true);
        body.applyTorqueImpulse({ x: d.z * 0.25, y: 0, z: -d.x * 0.25 }, true);
      }
      return k;
    };
    for (const pin of this.pins) push(pin.body);
    for (const g of this.groups) for (const p of g.props) {
      if (p.gone || p.spec.reaction === 'pop') continue;
      const k = push(p.body);
      if (!k || p.broken || p.spec.reaction === 'tumble') continue;
      // The big tire only goes when its latch does, so the cause stays visible.
      if (p.spec.reaction === 'release' || (p.spec.reaction !== 'explode' && p.spec.reaction !== 'latch' && k < 0.35)) continue;
      this.schedule(p, BLAST.minDelay + (BLAST.maxDelay - BLAST.minDelay) * (1 - k));
    }
    this.player.blast(at);
  }
}
