import * as THREE from 'three';
import { presetFor, type EngineId, type Loadout } from '../sim/garage';
import type { Vehicle } from '../sim/vehicle';
import { buildBody, buildDecal, buildEngine, buildHat, buildWheel, buildWing, paintMaterial, type Sockets } from './parts';

/** The assembled car as plain geometry: used on track, on the turntable and for menu pictures. */
export class CarModel {
  readonly root = new THREE.Group();
  readonly shell = new THREE.Group();
  readonly engine: THREE.Group;
  readonly hat: THREE.Group | null;
  readonly wheels: THREE.Group[] = [];
  readonly sockets: Sockets;
  private readonly spinners: THREE.Object3D[] = [];
  private readonly paint: THREE.Material;

  constructor(readonly loadout: Loadout) {
    const preset = presetFor(loadout);
    this.paint = paintMaterial(loadout.paint);
    const body = buildBody(loadout.body, preset, this.paint);
    this.sockets = body.sockets;
    this.shell.add(body.group);
    const engine = buildEngine(loadout.engine);
    this.engine = engine.group;
    this.engine.position.set(...body.sockets.engine);
    this.engine.scale.setScalar(body.sockets.engineScale);
    this.shell.add(this.engine);
    if (engine.spinner) this.spinners.push(engine.spinner);
    const hat = buildHat(loadout.hat);
    this.hat = hat?.group ?? null;
    if (this.hat) { this.hat.position.set(0, body.sockets.roof[0], body.sockets.roof[1]); this.hat.scale.setScalar(loadout.body === 'bus' ? 1.7 : loadout.body === 'pickup' ? 1.25 : 0.95); }
    if (hat?.spinner) this.spinners.push(hat.spinner);
    for (const extra of [buildWing(loadout.wing, body.sockets.wing, this.paint), buildDecal(loadout.decal, body.sockets, loadout.paint)]) if (extra) this.shell.add(extra);
    const wheel = buildWheel(preset.wheel, loadout.body === 'racer' || loadout.body === 'wedge');
    const { x, frontZ, rearZ, mountY } = preset.wheel, drop = preset.suspension.rest - preset.suspension.sag;
    for (const z of [frontZ, rearZ]) for (const s of [-1, 1]) {
      const w = wheel.clone();
      w.position.set(s * x, mountY - drop, z);
      this.wheels.push(w);
    }
    this.root.add(this.shell, ...this.wheels);
    if (this.hat) this.root.add(this.hat);
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
  }
  spin(dt: number, rate: number): void {
    for (const s of this.spinners) if (s.position.y > 0.55) s.rotation.y += dt * rate; else s.rotation.z += dt * rate;
  }
  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.paint.dispose();
  }
}

const SHAKE: Record<EngineId, [amount: number, speed: number]> = { v8: [0.02, 80], v10: [0.01, 140], diesel: [0.028, 45], jet: [0.006, 170], mower: [0.045, 95] };

export class CarView {
  readonly model: CarModel;
  private readonly spins = [0, 0, 0, 0];
  private readonly lengths: number[];
  private readonly flames: THREE.Mesh[] = [];
  private lean = 0;
  private squat = 0;
  private lastSpeed = 0;
  private flame = 0;
  private t = 0;
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly offset = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly vehicle: Vehicle, readonly loadout: Loadout) {
    this.model = new CarModel(loadout);
    this.lengths = vehicle.wheels.map((w) => w.length);
    const jet = loadout.engine === 'jet';
    const mat = new THREE.MeshBasicMaterial({ color: jet ? new THREE.Color(0.5, 1.1, 3) : new THREE.Color(2.6, 1.1, 0.25), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const { sockets } = this.model;
    const [ex, ey, ez] = sockets.engine, k = sockets.engineScale;
    // A turbine over the nose would fire through the cabin, so there it vents out of the pipes.
    const open = jet && ez > 0;
    const outlets: [number, number, number][] = open ? [[ex, ey + 0.5 * k, ez + 1.0 * k]] : sockets.exhaust;
    for (const at of outlets) {
      const upward = !open && at[1] > 1.5;
      const f = new THREE.Mesh(new THREE.ConeGeometry(jet ? 0.3 * k : 0.15, jet ? 2.6 : 1.4, 12).translate(0, jet ? 1.3 : 0.7, 0), mat);
      f.position.set(...at);
      f.rotation.x = upward ? 0.5 : Math.PI / 2;
      this.flames.push(f);
      this.model.shell.add(f);
    }
    scene.add(this.model.root);
  }

  /** A short burst from the pipes. */
  burp(seconds = 0.5): void { this.flame = Math.max(this.flame, seconds); }
  /** World position of an exhaust, for smoke. */
  outlet(i: number, out: THREE.Vector3): THREE.Vector3 {
    const { sockets } = this.model, [ex, ey, ez] = sockets.engine, k = sockets.engineScale;
    if (this.loadout.engine === 'diesel') out.set(ex + (i ? 0.55 : -0.55) * k, ey + 2 * k, ez + 0.55 * k);
    else out.set(...sockets.exhaust[i]!);
    return out.applyMatrix4(this.model.root.matrixWorld);
  }
  dispose(): void { for (const f of this.flames) f.geometry.dispose(); this.model.dispose(); }

  update(dt: number, alpha: number, throttle: number): void {
    const v = this.vehicle, { wheel, hull } = v.preset, m = this.model;
    this.t += dt;
    const settle = 1 - Math.exp(-10 * dt);
    m.spin(dt, 12 + throttle * 50);

    if (v.wrecked) {
      m.root.position.set(0, 0, 0);
      m.root.quaternion.identity();
      for (const d of v.debris) {
        const part = d.kind === 'wheel' ? m.wheels[d.index]! : d.kind === 'hat' ? m.hat : m.shell;
        if (!part) continue;
        d.pose.sample(alpha, this.p, this.q);
        part.quaternion.copy(this.q);
        part.position.copy(this.p);
        if (d.kind === 'panel') part.position.sub(this.offset.set(0, hull.y, 0).applyQuaternion(this.q));
      }
      return;
    }

    v.pose.sample(alpha, m.root.position, m.root.quaternion);
    // Body motion is theatre: exaggerated lean and squat on top of the real chassis pose.
    const accel = dt > 0 ? (v.forwardSpeed - this.lastSpeed) / dt : 0;
    this.lastSpeed = v.forwardSpeed;
    const onGround = v.airTime === 0, soft = hull.half.z > 2.5 ? 1.5 : wheel.radius > 0.6 ? 1 : 0.6;
    const lean = onGround ? THREE.MathUtils.clamp(v.steerAngle * Math.abs(v.forwardSpeed) * 0.02, -0.16, 0.16) * soft : 0;
    this.lean += (lean - this.lean) * settle;
    // The diesel lifts its nose off the line.
    const wheelie = this.loadout.engine === 'diesel' && onGround && throttle > 0.7 && v.forwardSpeed < 14 && v.forwardSpeed > 0.3 ? 0.2 : 0;
    const squat = onGround ? THREE.MathUtils.clamp(accel * 0.006, -0.09, 0.09) * soft + wheelie : 0;
    this.squat += (squat - this.squat) * (1 - Math.exp(-7 * dt));
    m.shell.position.set(0, Math.max(0, this.squat - 0.09) * 1.4, 0);
    m.shell.rotation.set(this.squat, 0, this.lean);
    const [amount, speed] = SHAKE[this.loadout.engine], shake = amount * (0.4 + throttle), [ex, ey, ez] = m.sockets.engine;
    m.engine.position.set(ex + Math.sin(this.t * speed) * shake, ey + Math.sin(this.t * speed * 1.31) * shake, ez);
    if (m.hat) {
      m.hat.position.set(0, m.sockets.roof[0], m.sockets.roof[1]).applyEuler(m.shell.rotation).add(m.shell.position);
      m.hat.rotation.set(this.squat, 0, this.lean * 1.6);
    }

    v.wheels.forEach((w, i) => {
      const mesh = m.wheels[i]!;
      this.lengths[i]! += (w.length - this.lengths[i]!) * (1 - Math.exp(-40 * dt));
      this.spins[i]! -= (v.forwardSpeed / wheel.radius) * dt;
      mesh.position.set(w.mount.x, w.mount.y - this.lengths[i]! + (w.front ? wheelie * 0.8 * this.squat * 5 : 0), w.mount.z);
      mesh.rotation.set(this.spins[i]!, w.front ? -v.steerAngle * 1.1 : 0, 0, 'YXZ');
    });

    this.flame = Math.max(0, this.flame - dt);
    const fire = v.boosting ? 1 : Math.min(1, this.flame * 4);
    this.flames.forEach((f, i) => {
      f.visible = fire > 0.01;
      f.scale.set(1, Math.max(0.01, fire * (0.8 + Math.sin(this.t * 60 + i * 2) * 0.25)), 1);
    });
  }
}
