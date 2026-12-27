import RAPIER from '@dimforge/rapier3d-compat';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Actions } from '../input/actions';
import { loopPoint } from './arena';
import {
  AIR, type AirStyle, BLAST, BOOST, DT, GRAVITY, GROUPS, LAUNCH, RECOVERY, STRIP, type Vec3, type VehiclePreset,
} from './data';
import type { Emit } from './events';
import type { Level } from './level';
import { Pose } from './pose';
import { StuntTracker } from './stunts';

export interface Wheel {
  readonly mount: Vector3;
  readonly front: boolean;
  /** Current strut length from the mount to the hub. */
  length: number;
  grounded: boolean;
}
export interface DebrisPiece { kind: 'wheel' | 'panel' | 'hat'; index: number; body: RAPIER.RigidBody; pose: Pose }

interface SafePose { x: number; y: number; z: number; yaw: number; time: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const approach = (rate: number) => 1 - Math.exp(-rate * DT);
const UP = new Vector3(0, 1, 0);
const DOWN = { x: 0, y: -1, z: 0 };

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly pose = new Pose();
  readonly wheels: Wheel[];
  readonly velocity = new Vector3();
  readonly debris: DebrisPiece[] = [];
  forwardSpeed = 0;
  steerAngle = 0;
  boost = 1;
  boosting = false;
  airTime = 0;
  wrecked = false;
  airStyle: AirStyle;
  /** Bumped on every teleport so the camera knows to cut. */
  spawnCount = 0;

  private readonly stunts = new StuntTracker();
  private readonly rideHeight: number;
  private grounded = 0;
  private groundTime = 0;
  private airJumps = 1;
  private restTime = 0;
  private jammed = 0;
  /** Where the car last made progress, and how long it has been trying since. */
  private readonly anchor = new Vector3();
  private trying = 0;
  /** Seconds of continuous throttle, for engines that wake up late. */
  private spool = 0;
  private reversing = false;
  /** Fastest descent this flight. Pins can cushion the final contact; this still knows. */
  private fall = 0;
  private rollover = 0;
  private wreckTimer = 0;
  private immunity = 0;
  private clock = 0;
  private safe: SafePose[] = [];
  /** Riding the loop: angle round it, direction of travel, sideways offset. */
  private guide: { theta: number; dir: 1 | -1; lateral: number; speed: number } | null = null;

  // Scratch, refreshed every step.
  private readonly up = new Vector3();
  private readonly fwd = new Vector3();
  private readonly right = new Vector3();
  private readonly normal = new Vector3();
  private readonly spin = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly q = new Quaternion();
  private readonly m = new Matrix4();

  constructor(private readonly world: RAPIER.World, readonly preset: VehiclePreset, private readonly level: Level, private readonly emit: Emit) {
    this.airStyle = level.air;
    const { mass, hull, cabin, wheel, suspension } = preset;
    this.rideHeight = suspension.rest - suspension.sag + wheel.radius - wheel.mountY;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false).setGravityScale(0));
    const size = Math.max(0.55, (hull.half.z / 2.35) ** 2);
    const inertia = { x: mass * 2.2 * size, y: mass * 2.4 * size, z: mass * 0.9 * size };
    this.body.setAdditionalMassProperties(mass, { x: 0, y: 0, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 }, true);

    const add = (d: RAPIER.ColliderDesc, group: number) => world.createCollider(
      d.setDensity(0).setFriction(0.25).setRestitution(0.1).setCollisionGroups(group), this.body);
    const r = 0.12;
    add(RAPIER.ColliderDesc.roundCuboid(hull.half.x - r, hull.half.y - r, hull.half.z - r, r)
      .setTranslation(0, hull.y, 0), GROUPS.chassis);
    add(RAPIER.ColliderDesc.roundCuboid(cabin.half.x - r, cabin.half.y - r, cabin.half.z - r, r)
      .setTranslation(0, cabin.y, cabin.z), GROUPS.chassis);

    // A belly skirt only props can feel: shoves pins aside instead of swallowing them.
    add(RAPIER.ColliderDesc.roundCuboid(hull.half.x - 0.3, 0.2, hull.half.z - 0.1, 0.2)
      .setTranslation(0, -0.35, 0), GROUPS.wheel).setFriction(0.02);

    this.wheels = [];
    for (const z of [wheel.frontZ, wheel.rearZ]) {
      for (const side of [-1, 1]) {
        const mount = new Vector3(side * wheel.x, wheel.mountY, z);
        this.wheels.push({ mount, front: z < 0, length: suspension.rest, grounded: false });
        add(RAPIER.ColliderDesc.ball(wheel.radius * 0.95)
          .setTranslation(mount.x, mount.y - suspension.rest + suspension.sag, z), GROUPS.wheel).setFriction(0.05);
      }
    }
    this.toStart();
  }

  get speed(): number { return this.velocity.length(); }
  get looping(): boolean { return this.guide !== null; }
  get airborne(): boolean { return this.airTime > 0.15; }
  /** Centre of mass to rooftop: how high it sits when upside down. */
  get roof(): number { return this.preset.cabin.y + this.preset.cabin.half.y; }
  /** Lying on something other than its wheels. */
  private get toppled(): boolean { return this.up.y < 0.4 && this.heightAbove() < Math.max(1.3, this.roof) + 0.15; }
  dispose(): void { this.clearDebris(); this.world.removeRigidBody(this.body); }
  /** What the camera should follow: the car, or its biggest piece. */
  get focus(): Pose { return this.wrecked && this.debris[0] ? this.debris[0].pose : this.pose; }

  toStart(): void {
    this.clearDebris();
    const s = this.level.start;
    this.place(s.x, s.z, s.yaw, 0, s.y);
    this.emit({ type: 'respawn', at: this.pose.pos });
  }

  step(input: Actions): void {
    this.clock += DT;
    this.immunity = Math.max(0, this.immunity - DT);
    if (this.wrecked) {
      this.wreckTimer -= DT;
      if (this.wreckTimer <= 0 || input.rescue) this.recover();
      return;
    }
    if (input.rescue) { this.recover(); return; }

    // Whatever has gone wrong, two and a half seconds of gas without moving is enough.
    if (this.anchor.distanceTo(this.pose.pos) > 2) { this.anchor.copy(this.pose.pos); this.trying = 0; }
    if (input.throttle > 0.5 && input.brake < 0.1) this.trying += DT;
    if (this.trying > 2.5) { this.recover(); return; }

    this.refresh();
    if (this.guide || this.enterLoop()) { this.updateBoost(input); this.rideLoop(input); return; }
    // Gravity goes in with the suspension impulses. Rapier would spread it over its
    // substeps, and the two would never quite cancel at rest.
    this.body.applyImpulse({ x: 0, y: -this.preset.mass * GRAVITY * DT, z: 0 }, true);
    this.suspend();
    this.updateBoost(input);
    this.updateJump(input);
    if (this.grounded >= 1) this.drive(input); else this.fly(input);
    this.updateRollover();
    this.recordSafePose();
  }

  /** Call after the world has stepped. */
  afterStep(): void {
    for (const d of this.debris) d.pose.capture(d.body);
    if (this.wrecked) return;
    this.a.copy(this.velocity); // velocity going into the step
    this.pose.capture(this.body);
    this.velocity.copy(this.body.linvel());
    const p = this.pose.pos;
    const jolt = this.a.sub(this.velocity).length();
    if (jolt > 5) this.emit({ type: 'impact', at: p, strength: jolt, what: 'vehicle' });

    const upY = this.up.set(0, 1, 0).applyQuaternion(this.pose.rot).y;
    if (!this.guide && upY < -0.2 && this.fall > RECOVERY.roofImpact && this.immunity === 0 && this.heightAbove() < this.roof + 0.4) this.wreck();
    const spiked = this.level.hazards?.some((h) => p.x > h.x0 && p.x < h.x1 && p.z > h.z0 && p.z < h.z1 && p.y > h.y0 && p.y < h.y1);
    if (spiked && this.immunity === 0 && !this.wrecked) this.wreck();
    if (p.y < -3 || !this.level.inside(p.x, p.z, -6)) this.recover();
  }

  // --- grounded -----------------------------------------------------------

  private refresh(): void {
    const { rot } = this.pose;
    this.velocity.copy(this.body.linvel());
    this.up.set(0, 1, 0).applyQuaternion(rot);
    this.fwd.set(0, 0, -1).applyQuaternion(rot);
    this.right.set(1, 0, 0).applyQuaternion(rot);
    this.spin.copy(this.body.angvel());
    this.forwardSpeed = this.velocity.dot(this.fwd);
  }

  private suspend(): void {
    const { suspension: s, wheel, mass } = this.preset;
    const quarter = mass / 4;
    const k = (quarter * GRAVITY) / s.sag;
    const c = 2 * s.damping * Math.sqrt(k * quarter);
    const down = this.b.copy(this.up).negate();
    this.normal.set(0, 0, 0);
    this.grounded = 0;
    for (const w of this.wheels) {
      const origin = this.a.copy(w.mount).applyQuaternion(this.pose.rot).add(this.pose.pos);
      const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(origin, down), s.rest + wheel.radius, true, undefined, GROUPS.rayGround);
      w.grounded = hit !== null;
      if (!hit) { w.length += (s.rest - w.length) * approach(12); continue; }
      w.length = hit.timeOfImpact - wheel.radius;
      this.grounded++;
      this.normal.add(hit.normal as Vector3);

      const v = this.body.velocityAtPoint(origin);
      const closing = -(v.x * hit.normal.x + v.y * hit.normal.y + v.z * hit.normal.z);
      let force = k * (s.rest - w.length) + c * closing * (closing > 0 ? 1 : s.rebound);
      // The bump stop mostly resists. Springing back would turn big landings into a trampoline.
      if (w.length < 0.1) force += k * (closing > 0 ? 4 : 1.2) * (0.1 - w.length);
      const impulse = Math.max(0, force) * DT;
      this.body.applyImpulseAtPoint(
        { x: hit.normal.x * impulse, y: hit.normal.y * impulse, z: hit.normal.z * impulse }, origin, true);
    }
    if (this.grounded) this.normal.normalize(); else this.normal.copy(UP);
  }

  private drive(input: Actions): void {
    if (this.airTime > 0) this.touchDown();
    this.groundTime += DT;
    if (this.groundTime > 0.2) this.airJumps = 1;

    const { drive, steer, mass, wheel } = this.preset;
    const traction = this.grounded / 4;
    const fwd = this.a.copy(this.fwd).addScaledVector(this.normal, -this.fwd.dot(this.normal)).normalize();
    const right = this.b.crossVectors(fwd, this.normal);
    const v = this.velocity.dot(fwd);
    const side = this.velocity.dot(right);

    // Longitudinal. Braking to rest and holding briefly selects reverse.
    this.restTime = Math.abs(v) < 1 && input.brake > 0.1 ? this.restTime + DT : 0;
    if (input.throttle > 0.05) this.reversing = false;
    else if (this.restTime > 0.25) this.reversing = true;
    let accel = 0;
    if (this.reversing && input.brake > 0.05) {
      accel = v > -drive.reverseSpeed ? -10 * input.brake : 0;
    } else if (input.brake > 0.05) {
      accel = -Math.sign(v) * Math.min(drive.brake * input.brake, Math.abs(v) / DT);
    } else {
      const top = this.boosting ? drive.boostTopSpeed : drive.topSpeed;
      const throttle = this.boosting ? 1 : input.throttle;
      this.spool = throttle > 0.3 ? this.spool + DT : 0;
      const wake = !this.preset.surge ? 1 : this.spool < 1.1 ? 0.75 : 3.2;
      const push = drive.accel * wake + (this.boosting ? drive.boostAccel : 0);
      accel = throttle * push * (1 - Math.min(1, Math.max(0, v) / top) ** 2);
      // Lifting off drags, easing in with an analogue trigger; walls and ramps feel less of it.
      const lift = drive.coast * Math.max(0, 1 - throttle / 0.3) * Math.max(0.15, this.normal.y);
      accel -= Math.sign(v) * Math.min(Math.max(lift, v > top ? 1.5 : 0), Math.abs(v) / DT);
      accel += this.stripAssist(throttle, v);
    }
    // Walls: the engine fades out as they steepen, and the climb is capped.
    if (accel > 0) accel *= clamp(this.normal.y * 1.3, 0.1, 1);
    const climb = this.level.maxClimb ?? this.preset.maxClimb;
    if (this.normal.y < 0.6 && this.velocity.y > climb) {
      accel = (-0.3 * v * (1 - climb / this.velocity.y)) / DT / traction;
    }
    if (input.handbrake) accel -= Math.sign(v) * Math.min(9, Math.abs(v) / DT);

    // Pushing against something solid for over a second: hop back and turn a little.
    this.jammed = input.throttle > 0.5 && input.brake < 0.1 && Math.abs(v) < 1 ? this.jammed + DT : 0;
    if (this.jammed > 1.2) {
      this.jammed = 0;
      this.body.setLinvel({ x: -fwd.x * 10, y: 4, z: -fwd.z * 10 }, true);
      this.body.setAngvel({ x: 0, y: 1.6, z: 0 }, true);
      return;
    }

    // Lateral: bleed off sideways slip, limited by grip.
    const grip = input.handbrake ? steer.slideGrip : steer.grip;
    const lateral = clamp(-side / DT * 0.35, -grip, grip);
    const k = mass * DT * traction;
    this.body.applyImpulse({
      x: (fwd.x * accel + right.x * lateral) * k,
      y: (fwd.y * accel + right.y * lateral) * k,
      z: (fwd.z * accel + right.z * lateral) * k,
    }, true);

    // Steering drives yaw rate directly; the softened stick stays precise near centre.
    const soft = input.steer * (0.45 + 0.55 * Math.abs(input.steer));
    const base = wheel.rearZ - wheel.frontZ;
    this.steerAngle += (soft * steer.maxAngle / (1 + Math.abs(v) / 22) - this.steerAngle) * approach(14);
    const limit = (steer.maxLateral * (input.handbrake ? 1.7 : 1)) / Math.max(Math.abs(v), 4);
    const yaw = -clamp((v * Math.tan(this.steerAngle)) / base, -limit, limit);
    const current = this.spin.dot(this.up);
    this.spin.copy(this.body.angvel());
    this.spin.addScaledVector(this.up, (yaw - current) * approach(steer.response) * traction);
    this.body.setAngvel(this.spin, true);
  }

  private stripAssist(throttle: number, v: number): number {
    if (throttle < 0.4 || v < STRIP.minSpeed) return 0;
    const p = this.pose.pos;
    for (const s of this.level.strips) {
      const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), dx = p.x - s.x, dz = p.z - s.z;
      const along = -dx * sin - dz * cos, across = dx * cos - dz * sin;
      if (along < 0 || along > s.length || Math.abs(across) > s.width / 2) continue;
      if (-this.fwd.x * sin - this.fwd.z * cos < 0.82) continue;
      // Works both ways, so fast engines hit their marks instead of sailing over them.
      return clamp(((this.boosting ? s.boostSpeed : s.speed) - v) * 6, -STRIP.brake, s.accel);
    }
    return 0;
  }

  private touchDown(): void {
    if (this.airborne) {
      this.emit({
        type: 'land', airtime: this.airTime, clean: this.up.dot(this.normal) > 0.85,
        impact: this.fall,
      });
    }
    this.airTime = this.fall = 0;
    this.groundTime = 0;
    this.stunts.reset();
  }

  // --- airborne -----------------------------------------------------------

  private fly(input: Actions): void {
    this.groundTime = 0;
    this.reversing = false;
    if (this.toppled) return;
    const before = this.airTime;
    this.airTime += DT;
    this.fall = Math.max(this.fall, -this.velocity.y);
    if (before <= 0.15 && this.airTime > 0.15) this.emit({ type: 'takeoff' });
    if (this.boosting) {
      const k = this.preset.mass * 5 * DT;
      this.body.applyImpulse({ x: this.fwd.x * k, y: this.fwd.y * k, z: this.fwd.z * k }, true);
    }

    // Above the halfpipe, lean the flight back in so the player drops into it again.
    const h = this.level.halfpipe, p = this.pose.pos, off = h ? p.x - h.x : 0;
    if (h && p.y > h.radius - 2 && p.z < h.fromZ && p.z > h.toZ && Math.abs(off) > h.flat + h.radius - 4 && Math.abs(off) < h.flat + h.radius + 6) {
      this.body.applyImpulse({ x: -Math.sign(off) * this.preset.mass * 5 * DT, y: 0, z: 0 }, true);
    }

    const local = this.spin.copy(this.body.angvel()).applyQuaternion(this.q.copy(this.pose.rot).invert());
    const ready = this.airTime > AIR.controlDelay;
    const pitch = ready ? input.pitch : 0, roll = ready ? input.steer : 0;
    const held = Math.hypot(pitch, roll) > 0.15, launch = this.airStyle === 'launch';
    let settle = !held;
    if (launch) settle = this.coastSpin(local, pitch, roll, before);
    else if (held) {
      const f = approach(AIR.spinResponse);
      local.x += (-pitch * AIR.spinRate - local.x) * f;
      local.z += (-roll * AIR.spinRate - local.z) * f;
      local.y *= 1 - f;
    } else {
      local.multiplyScalar(1 - approach(AIR.releaseDamping));
    }
    this.stunts.air(local.x, local.y, local.z, this.emit);
    this.spin.copy(local).applyQuaternion(this.pose.rot);
    if (settle) this.alignToLanding();
    this.body.setAngvel(this.spin, true);
  }

  /** Launch style. Returns whether the car is calm enough to be levelled for landing. */
  private coastSpin(local: Vector3, pitch: number, roll: number, airTime: number): boolean {
    if (airTime <= 0.1 && this.airTime > 0.1) {
      local.multiplyScalar(LAUNCH.kick);
      if (local.length() > LAUNCH.maxSpin) local.setLength(LAUNCH.maxSpin);
    }
    local.x -= pitch * LAUNCH.nudge * DT;
    local.z -= roll * LAUNCH.nudge * DT;
    const rate = local.length(), nudged = Math.hypot(pitch, roll) > 0.15;
    if (!nudged) {
      const calm = clamp((LAUNCH.wild - rate) / (LAUNCH.wild - LAUNCH.calm), 0, 1);
      local.multiplyScalar(1 - approach(LAUNCH.fade * calm));
    }
    return !nudged && rate < LAUNCH.calm;
  }

  private alignToLanding(): void {
    const speed = this.velocity.length();
    if (this.velocity.y > -1 || speed < 2) return;
    const dir = this.a.copy(this.velocity).divideScalar(speed);
    const reach = speed * AIR.landingWindow + this.rideHeight;
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(this.pose.pos, dir), reach, true, undefined, GROUPS.rayGround);
    if (!hit || hit.normal.y < 0.1) return;
    const n = this.b.copy(hit.normal);
    const angle = this.up.angleTo(n);
    if (angle < 0.01 || angle > AIR.landingMaxTilt) return;
    const time = Math.max(0.08, hit.timeOfImpact / speed - 0.05);
    const axis = this.a.crossVectors(this.up, n).normalize();
    this.spin.lerp(axis.multiplyScalar(Math.min(9, angle / time)), approach(22));
  }

  private updateJump(input: Actions): void {
    if (!input.jump) return;
    const onGround = this.grounded >= 1;
    if (!onGround && (this.airJumps === 0 || (this.airTime === 0 && this.up.y < 0.4))) return;
    if (!onGround) this.airJumps--;
    const v = this.body.linvel();
    this.body.setLinvel({ x: v.x, y: Math.max(v.y, 0) + this.preset.jump, z: v.z }, true);
    this.emit({ type: 'jump', air: !onGround });
  }

  private updateBoost(input: Actions): void {
    this.boosting = input.boost && this.boost > (this.boosting ? 0 : 0.15);
    this.boost = clamp(this.boost + DT * (this.boosting ? -1 / this.preset.boostSeconds : BOOST.recharge), 0, 1);
  }

  // --- loop ---------------------------------------------------------------

  /** Either foot, in its own direction. Too slow is fine: the loop does the work. */
  private enterLoop(): boolean {
    const p = this.pose.pos, LOOP = this.level.loop;
    if (!LOOP || this.grounded === 0 || p.y > 3 || Math.abs(p.z - LOOP.z) > 2) return false;
    for (const dir of [1, -1] as const) {
      const foot = LOOP.x - (dir * LOOP.shift) / 2;
      const forward = -dir * this.velocity.z;
      if (Math.abs(p.x - foot) > LOOP.width / 2 + 0.5 || forward < 6 || forward < this.speed * 0.8 || dir * this.fwd.z > -0.7) continue;
      this.guide = { theta: dir > 0 ? 0 : Math.PI * 2, dir, lateral: clamp(p.x - foot, -2.6, 2.6), speed: Math.max(forward, LOOP.minSpeed) };
      this.stunts.reset();
      this.emit({ type: 'loop', done: false });
      return true;
    }
    return false;
  }

  private rideLoop(input: Actions): void {
    const g = this.guide!, LOOP = this.level.loop!;
    g.theta += (g.dir * g.speed * DT) / LOOP.radius;
    g.lateral = clamp(g.lateral + input.steer * g.dir * 6 * DT, -2.6, 2.6);
    const done = g.dir > 0 ? g.theta >= Math.PI * 2 : g.theta <= 0;
    const t = clamp(g.theta, 0, Math.PI * 2);
    const up = this.a.set(0, Math.cos(t), Math.sin(t));
    const fwd = this.b.set(0, Math.sin(t) * g.dir, -Math.cos(t) * g.dir);
    const [x, y, z] = loopPoint(t, g.lateral);
    this.body.setTranslation({ x: x + up.x * this.rideHeight, y: y + up.y * this.rideHeight, z: z + up.z * this.rideHeight }, true);
    const right = this.right.crossVectors(fwd, up);
    this.q.setFromRotationMatrix(this.m.makeBasis(right, up, this.normal.copy(fwd).negate()));
    this.body.setRotation(this.q, true);
    this.body.setLinvel({ x: 0, y: fwd.y * g.speed, z: fwd.z * g.speed }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.forwardSpeed = g.speed;
    this.airTime = this.fall = this.rollover = 0;
    for (const w of this.wheels) w.length = this.preset.suspension.rest - this.preset.suspension.sag;
    if (!done) return;
    this.guide = null;
    this.emit({ type: 'loop', done: true });
  }

  /** Thrown by an explosion: always up, never far. */
  blast(at: Vec3): void {
    if (this.wrecked || this.guide || this.immunity > 0) return;
    const d = this.a.copy(this.pose.pos).sub(at as Vector3), k = 1 - d.length() / BLAST.radius;
    if (k <= 0) return;
    const v = this.body.linvel(), side = d.setY(0).normalize().multiplyScalar(BLAST.playerSpeed * k * 0.5);
    this.body.setLinvel({ x: v.x + side.x, y: Math.min(Math.max(v.y, 0) + BLAST.playerSpeed * k, BLAST.playerSpeed), z: v.z + side.z }, true);
  }

  // --- recovery -----------------------------------------------------------

  private heightAbove(): number {
    const hit = this.world.castRay(new RAPIER.Ray(this.pose.pos, DOWN), 50, true, undefined, GROUPS.rayGround);
    return hit ? hit.timeOfImpact : 50;
  }

  private updateRollover(): void {
    // On its side or roof, or beached with no wheel touching.
    const stuck = this.grounded === 0 && (this.toppled || this.speed < 1);
    this.rollover = stuck ? this.rollover + DT : 0;
    if (this.rollover < RECOVERY.rolloverDelay) return;
    this.rollover = 0;
    const p = this.pose.pos, v = this.body.linvel();
    const yaw = this.speed > 3 ? Math.atan2(-v.x, -v.z) : Math.atan2(-this.fwd.x, -this.fwd.z);
    const ground = p.y - this.heightAbove();
    this.body.setTranslation({ x: p.x, y: ground + this.rideHeight + 0.5, z: p.z }, true);
    this.body.setRotation(this.q.setFromAxisAngle(UP, yaw), true);
    this.body.setLinvel({ x: v.x * 0.8, y: 2, z: v.z * 0.8 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.airTime = this.fall = 0;
    this.stunts.reset();
    this.emit({ type: 'upright' });
  }

  private recordSafePose(): void {
    const last = this.safe[this.safe.length - 1];
    if (last && this.clock - last.time < 0.4) return;
    const p = this.pose.pos;
    if (this.grounded < 4 || this.up.y < 0.97 || this.forwardSpeed < 2 || this.level.badSpawn(p.x, p.z)) return;
    this.safe.push({ x: p.x, y: p.y - this.rideHeight, z: p.z, yaw: Math.atan2(-this.fwd.x, -this.fwd.z), time: this.clock });
    if (this.safe.length > 12) this.safe.shift();
  }

  private spotIsOpen(s: SafePose): boolean {
    const ahead = { x: s.x - Math.sin(s.yaw) * 22, z: s.z - Math.cos(s.yaw) * 22 };
    if (!this.level.inside(ahead.x, ahead.z, 12)) return false;
    const box = new RAPIER.Cuboid(2, 1, 4);
    const at = { x: s.x, y: s.y + 1.5, z: s.z };
    return !this.world.intersectionWithShape(at, this.q.setFromAxisAngle(UP, s.yaw), box, undefined, GROUPS.queryProps);
  }

  private recover(): void {
    this.clearDebris();
    let spot: SafePose | undefined;
    // Skip the last instant: it probably led straight into the trouble.
    while (!spot && this.safe.length) {
      const s = this.safe.pop()!;
      if (this.clock - s.time > 0.8 && this.spotIsOpen(s)) spot = s;
    }
    const s = this.level.start;
    if (spot) this.place(spot.x, spot.z, spot.yaw, RECOVERY.respawnSpeed, spot.y);
    else this.place(s.x, s.z, s.yaw, 0, s.y);
    this.immunity = RECOVERY.immunity;
    this.emit({ type: 'respawn', at: this.pose.pos });
  }

  place(x: number, z: number, yaw: number, speed: number, ground = 0): void {
    this.body.setEnabled(true);
    this.body.setTranslation({ x, y: ground + this.rideHeight + 0.02, z }, true);
    this.body.setRotation(this.q.setFromAxisAngle(UP, yaw), true);
    this.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.velocity.copy(this.body.linvel());
    this.wrecked = false;
    this.trying = 0;
    this.guide = null;
    this.airTime = this.fall = this.rollover = this.steerAngle = 0;
    this.stunts.reset();
    this.spawnCount++;
    this.pose.snap(this.body);
  }

  /** The car comes apart. Pieces are cosmetic but physical; the real body waits, disabled. */
  private wreck(): void {
    const { pos, rot } = this.pose;
    this.wrecked = true;
    this.wreckTimer = RECOVERY.wreckTime;
    this.stunts.reset();
    if (this.airborne) this.emit({ type: 'flight', airtime: this.airTime });
    this.emit({ type: 'wreck', at: pos });
    this.body.setEnabled(false);
    const { wheel, hull } = this.preset;
    const spawn = (kind: DebrisPiece['kind'], index: number, local: Vector3, shape: RAPIER.ColliderDesc, kick: number) => {
      const out = local.clone().applyQuaternion(rot);
      const at = out.clone().add(pos);
      at.y = Math.max(at.y, pos.y - this.heightAbove() + 1.1);
      const push = out.setY(0).normalize().multiplyScalar(kick);
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(at.x, at.y, at.z).setRotation(rot)
        .setLinvel(this.velocity.x * 0.7 + push.x, 5 + kick * 0.8, this.velocity.z * 0.7 + push.z)
        .setAngvel({ x: kick * (index % 2 ? 1 : -1), y: kick * 0.6, z: kick * (index % 3 - 1) }));
      this.world.createCollider(shape.setMass(40).setRestitution(0.5).setFriction(0.6).setCollisionGroups(GROUPS.debris), body);
      const pose = new Pose();
      pose.snap(body);
      this.debris.push({ kind, index, body, pose });
    };
    const h = hull.half;
    spawn('panel', 0, new Vector3(0, hull.y, 0), RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z), 0);
    this.wheels.forEach((w, i) => spawn('wheel', i, w.mount,
      RAPIER.ColliderDesc.cylinder(wheel.width / 2, wheel.radius)
        .setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }), 7));
    spawn('hat', 0, new Vector3(0.1, this.roof + 0.2, 0), RAPIER.ColliderDesc.cylinder(0.25, 0.5), 9);
  }

  private clearDebris(): void {
    for (const d of this.debris) this.world.removeRigidBody(d.body);
    this.debris.length = 0;
  }

}
