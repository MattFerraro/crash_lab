import type { RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';

/** Previous and current transform of a body, so views can interpolate between steps. */
export class Pose {
  readonly pos = new Vector3();
  readonly rot = new Quaternion();
  private readonly prevPos = new Vector3();
  private readonly prevRot = new Quaternion();

  capture(body: RigidBody): void {
    this.prevPos.copy(this.pos);
    this.prevRot.copy(this.rot);
    this.pos.copy(body.translation());
    this.rot.copy(body.rotation());
  }
  /** After a teleport: do not smear across the arena. */
  snap(body: RigidBody): void {
    this.capture(body);
    this.prevPos.copy(this.pos);
    this.prevRot.copy(this.rot);
  }
  sample(alpha: number, pos: Vector3, rot: Quaternion): void {
    pos.lerpVectors(this.prevPos, this.pos, alpha);
    rot.slerpQuaternions(this.prevRot, this.rot, alpha);
  }
}
