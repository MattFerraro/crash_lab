import * as THREE from 'three';
import { LOOP, type Vec3 } from '../sim/data';
import type { Vehicle } from '../sim/vehicle';

const BASE_FOV = 62;

/** Follows where the vehicle is going, never how it is rotated, so the horizon stays put in a flip. */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.3, 2500);
  shakeEnabled = true;
  private yaw = 0;
  private height = 0;
  private pull = 0;
  private trauma = 0;
  private turn = 0;
  private spawn = -1;
  private side = 0;
  private readonly sidePos = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly look = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere();
  private readonly m = new THREE.Matrix4();

  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }

  /** Garage: a slow walk round the car, framed left of the menu. */
  orbit(dt: number, at: THREE.Vector3, size: number): void {
    this.turn += dt * 0.45;
    const cam = this.camera, back = 6.2 * size + 2.2;
    cam.position.set(at.x + Math.sin(this.turn) * back, at.y + 1.6 * size + 0.5, at.z + Math.cos(this.turn) * back);
    this.look.set(at.x, at.y + 0.35 * size, at.z);
    const shift = cam.aspect > 1.1 ? back * 0.24 : 0;
    this.look.x += Math.cos(this.turn) * shift;
    this.look.z -= Math.sin(this.turn) * shift;
    cam.lookAt(this.look);
    cam.fov = 50;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
  startOrbit(): void { this.turn = this.yaw + 0.7 + Math.PI; }
  /** Next update jumps straight to the chase position. */
  cut(): void { this.spawn = -1; }

  sees(centre: Vec3, radius: number): boolean {
    this.sphere.center.copy(centre);
    this.sphere.radius = radius;
    return this.frustum.intersectsSphere(this.sphere);
  }

  update(dt: number, alpha: number, v: Vehicle): void {
    v.focus.sample(alpha, this.p, this.q);
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    const cut = this.spawn !== v.spawnCount;
    this.spawn = v.spawnCount;

    const fwd = this.look.set(0, 0, -1).applyQuaternion(this.q);
    const planar = Math.hypot(v.velocity.x, v.velocity.z);
    let want = this.yaw;
    if (v.airTime === 0 && !v.wrecked && planar < 5) want = Math.atan2(-fwd.x, -fwd.z);
    else if (planar > 3 && (v.airTime > 0 || v.forwardSpeed > 0)) want = Math.atan2(-v.velocity.x, -v.velocity.z);
    if (cut) want = Math.atan2(-fwd.x, -fwd.z);
    const turn = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += turn * (cut ? 1 : ease(v.airTime > 0 ? 2 : 4.5));

    const high = v.airborne ? Math.min(1, v.airTime * 1.3) : 0;
    this.pull += (high - this.pull) * (cut ? 1 : ease(2.2));
    this.height += (this.p.y - this.height) * (cut ? 1 : ease(9));

    // Small cars pull the camera in, the bus pushes it out.
    const size = 0.45 + 0.55 * (v.preset.hull.half.z / 2.35) + (v.roof - 1.72) * 0.12;
    const back = 8.6 * size + planar * 0.045 + this.pull * 3.5, up = 3.9 * size + this.pull * 1.6;
    const sx = Math.sin(this.yaw), sz = Math.cos(this.yaw);
    const cam = this.camera;
    cam.position.set(this.p.x + sx * back, this.height + up, this.p.z + sz * back);
    // In flight, aim ahead and below so the landing stays in frame.
    const ahead = 5 + this.pull * 9;
    this.look.set(this.p.x - sx * ahead, this.height + 1.3 - this.pull * 2.4, this.p.z - sz * ahead);
    // Loop: swing out to the infield and take in the whole thing, truck included.
    this.side += ((v.looping ? 1 : 0) - this.side) * (cut ? 1 : ease(v.looping ? 5 : 3));
    if (this.side > 0.001) {
      const k = this.side * this.side * (3 - 2 * this.side);
      cam.position.lerp(this.sidePos.set(LOOP.x - 34, 11, LOOP.z + 14), k);
      this.look.lerp(this.sidePos.set(LOOP.x, LOOP.radius * 0.95, LOOP.z), k);
    }
    cam.lookAt(this.look);

    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    if (this.shakeEnabled && this.trauma > 0) {
      const k = this.trauma ** 2, t = performance.now() / 1000;
      cam.position.y += Math.sin(t * 47) * k * 0.35;
      cam.rotateZ(Math.sin(t * 39) * k * 0.025);
    }
    const fov = BASE_FOV + (v.boosting ? 10 : 0) + Math.min(12, planar * 0.24);
    cam.fov += (fov - cam.fov) * ease(4);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  }
}
