/** One immutable snapshot per driver per simulation step. */
export interface Actions {
  throttle: number;
  brake: number;
  /** +1 is right. Rolls right in flight. */
  steer: number;
  /** +1 is stick up: nose down. */
  pitch: number;
  boost: boolean;
  handbrake: boolean;
  horn: boolean;
  /** Edge-triggered: true for exactly one step. */
  jump: boolean;
  rescue: boolean;
}
export const IDLE: Actions = {
  throttle: 0, brake: 0, steer: 0, pitch: 0,
  boost: false, handbrake: false, horn: false, jump: false, rescue: false,
};
