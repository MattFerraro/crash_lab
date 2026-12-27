import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { ARENA, DT, GRAVITY, GROUPS, LIP_Z, REBUILD, type Vec3 } from './data';
import type { Emit } from './events';
import { Pose } from './pose';

export type GroupState = 'intact' | 'active' | 'spent' | 'rebuilding';
/** Whether the camera can see a sphere. The simulation has no camera, so it is handed in. */
export type Visible = (centre: Vec3, radius: number) => boolean;

export const PIN = { height: 3.2, mass: 55 };

export class Pin {
  readonly pose = new Pose();
  readonly body: RAPIER.RigidBody;
  down = false;
  private readonly lastVel = new Vector3();

  constructor(world: RAPIER.World, readonly home: Vec3) {
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(home.x, home.y, home.z)
        .setAngularDamping(0.5).setLinearDamping(0.1),
    );
    const add = (d: RAPIER.ColliderDesc, mass: number) => world.createCollider(
      d.setMass(mass).setFriction(0.5).setRestitution(0.3).setCollisionGroups(GROUPS.prop), this.body);
    // Origin at mid-height: fat belly on a flat foot, light neck and head.
    add(RAPIER.ColliderDesc.roundCylinder(0.72, 0.38, 0.12).setTranslation(0, -PIN.height / 2 + 0.84, 0), PIN.mass * 0.8);
    add(RAPIER.ColliderDesc.capsule(0.45, 0.28).setTranslation(0, PIN.height / 2 - 0.73, 0), PIN.mass * 0.2);
    this.pose.snap(this.body);
  }

  /** Returns the impact speed felt this step. */
  update(): number {
    this.pose.capture(this.body);
    if (this.body.isSleeping()) return 0;
    const v = this.body.linvel();
    const dv = Math.hypot(v.x - this.lastVel.x, v.y - this.lastVel.y + GRAVITY * DT, v.z - this.lastVel.z);
    this.lastVel.copy(v);
    return dv;
  }

  fallen(): boolean {
    const r = this.pose.rot;
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    return upY < 0.8 || this.pose.pos.distanceTo(this.home as Vector3) > 1.2;
  }

  rebuild(): void {
    this.down = false;
    this.lastVel.set(0, 0, 0);
    this.body.setTranslation(this.home, true);
    this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.sleep();
    this.pose.snap(this.body);
  }
}

export abstract class PropGroup {
  state: GroupState = 'intact';
  /** 0..1 while rebuilding, otherwise 1. Views scale by it. */
  growth = 1;
  private timer = 0;
  constructor(readonly id: string, readonly centre: Vec3, readonly radius: number, readonly pad?: [number, number]) {}
  /** Once spent, a pad beside the attraction rebuilds it on the spot. */
  get padReady(): boolean { return !!this.pad && this.state === 'spent' && this.timer > 1.5; }

  protected abstract settled(): boolean;
  protected abstract restore(): void;

  activate(): void {
    if (this.state === 'intact') { this.state = 'active'; this.timer = 0; }
  }
  rebuild(emit: Emit): void {
    this.restore();
    this.state = 'rebuilding';
    this.growth = 0;
    emit({ type: 'rebuild', group: this.id });
  }
  tick(vehicle: Vec3, visible: Visible, emit: Emit): void {
    if (this.state === 'rebuilding') {
      this.growth = Math.min(1, this.growth + DT / REBUILD.duration);
      if (this.growth === 1) this.state = 'intact';
      return;
    }
    if (this.state === 'intact') return;
    this.timer += DT;
    if (this.state === 'active' && this.settled()) { this.state = 'spent'; this.timer = 0; }
    if (this.padReady && Math.hypot(vehicle.x - this.pad![0], vehicle.z - this.pad![1]) < REBUILD.padRadius) {
      this.rebuild(emit);
      return;
    }
    if (this.state !== 'spent' || this.timer < REBUILD.delay) return;
    const gap = Math.hypot(vehicle.x - this.centre.x, vehicle.z - this.centre.z) - this.radius;
    // The start line looks straight at the pins, so a far rebuild is allowed on camera.
    if (gap > REBUILD.farDistance || (gap > REBUILD.minDistance && !visible(this.centre, this.radius))) {
      this.rebuild(emit);
    }
  }
  protected get age(): number { return this.timer; }
}

export class PinRack extends PropGroup {
  readonly pins: Pin[] = [];
  constructor(world: RAPIER.World) {
    const p = ARENA.pins;
    const firstZ = LIP_Z - p.pastLip;
    super('pins', { x: 0, y: 1.6, z: firstZ - ((p.rows - 1) * p.rowDepth) / 2 }, 14, [-19, -32]);
    for (let row = 0; row < p.rows; row++) {
      for (let i = 0; i <= row; i++) {
        this.pins.push(new Pin(world, new Vector3((i - row / 2) * p.spacing, PIN.height / 2, firstZ - row * p.rowDepth)));
      }
    }
  }
  update(emit: Emit): void {
    for (const pin of this.pins) {
      const strength = pin.update();
      if (this.state === 'rebuilding') continue;
      if (strength > 2.5) emit({ type: 'impact', at: pin.pose.pos, strength, what: 'pin' });
      if (!pin.down && pin.fallen()) {
        pin.down = true;
        this.activate();
        emit({ type: 'pin', down: this.pins.filter((q) => q.down).length, total: this.pins.length });
      }
    }
  }
  protected settled(): boolean {
    return this.age > 8 || this.pins.every((p) => p.body.isSleeping());
  }
  protected restore(): void { for (const p of this.pins) p.rebuild(); }
}

/** One big breakaway pane. A sensor, so it bursts without costing any speed. */
export class Glass extends PropGroup {
  readonly collider: RAPIER.Collider;
  constructor(world: RAPIER.World) {
    const g = ARENA.glass;
    const centre = { x: 0, y: (g.bottom + g.top) / 2, z: LIP_Z - g.pastLip };
    super('glass', centre, g.width / 2);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(g.width / 2, (g.top - g.bottom) / 2, 0.6)
        .setTranslation(centre.x, centre.y, centre.z).setSensor(true)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setCollisionGroups(GROUPS.prop),
    );
  }
  get broken(): boolean { return this.state === 'active' || this.state === 'spent'; }
  hit(other: RAPIER.Collider, emit: Emit): void {
    const body = other.parent();
    if (this.state !== 'intact' || !body) return;
    this.activate();
    this.collider.setEnabled(false);
    const at = body.translation();
    emit({ type: 'glass', at: { x: at.x, y: at.y, z: this.centre.z }, velocity: body.linvel() });
  }
  protected settled(): boolean { return true; }
  protected restore(): void { this.collider.setEnabled(true); }
}
