import type { Actions } from './actions';

export type Device = 'pad' | 'keys';
export type MenuPress = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back' | 'pause';

const DEAD = 0.15;
const PAD = { jump: 2, handbrake: 1, boost: 0, rescue: 3, horn: 4, lt: 6, rt: 7, menu: 9, up: 12, down: 13, left: 14, right: 15 };
type Role = keyof typeof PAD;
/** Where a role lives on an unusual pad: a button, or an axis that travels away from `rest`. */
export type Binding = { button: number } | { axis: number; rest: number; sign: number };
export type PadMap = Partial<Record<Role, Binding>>;
/** What the remap screen asks for, in order. The left stick is assumed to be axes 0 and 1. */
export const REMAP_STEPS: { role: Role; label: string }[] = [
  { role: 'rt', label: 'GO' }, { role: 'lt', label: 'STOP' }, { role: 'boost', label: 'BOOST' }, { role: 'jump', label: 'JUMP' },
  { role: 'handbrake', label: 'SLIDE' }, { role: 'rescue', label: 'RESCUE' }, { role: 'horn', label: 'HORN' }, { role: 'menu', label: 'GARAGE' },
];
const GAME_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Samples pad and keyboard once per frame. One-shot presses are latched until a step uses them. */
export class Input {
  device: Device = 'keys';
  onDisconnect: () => void = () => {};
  /** Whether any pad is reporting, and the raw one for the debug panel. */
  pad: Gamepad | null = null;

  private readonly keys = new Set<string>();
  /** Custom bindings by pad ID. */
  maps: Record<string, PadMap> = {};
  private padWasDown: Partial<Record<Role, boolean>> = {};
  private stickWas = 0;
  private stickWasX = 0;
  private capture: { rest: number[]; held: boolean; done: (b: Binding) => void } | null = null;
  private menu: MenuPress[] = [];
  private jump = false;
  private rescue = false;
  private held: Omit<Actions, 'jump' | 'rescue'> = {
    throttle: 0, brake: 0, steer: 0, pitch: 0, boost: false, handbrake: false, horn: false,
  };

  constructor() {
    addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (e.repeat || e.metaKey || e.ctrlKey) return;
      this.device = 'keys';
      this.keys.add(e.code);
      if (e.code === 'KeyJ') this.jump = true;
      if (e.code === 'KeyR') this.rescue = true;
      if (e.code === 'Escape') this.menu.push('pause');
      if (e.code === 'ArrowUp') this.menu.push('up');
      if (e.code === 'ArrowDown') this.menu.push('down');
      if (e.code === 'ArrowLeft') this.menu.push('left');
      if (e.code === 'ArrowRight') this.menu.push('right');
      if (e.code === 'Enter') this.menu.push('accept');
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('gamepaddisconnected', (e) => {
      if (this.pad?.index !== e.gamepad.index) return;
      this.clear();
      this.pad = null;
      this.onDisconnect();
    });
  }

  clear(): void {
    this.keys.clear();
    this.menu.length = 0;
    this.jump = this.rescue = false;
  }

  /** Resolves with the next control pressed on the pad, for the remap screen. */
  captureNext(rest: number[], done: (b: Binding) => void): void {
    this.capture = { rest, held: true, done };
  }
  cancelCapture(): void { this.capture = null; }
  private runCapture(pad: Gamepad): void {
    const c = this.capture!;
    const button = pad.buttons.findIndex((b) => b.pressed || b.value > 0.6);
    const axis = pad.axes.findIndex((a, i) => i > 1 && Math.abs(a - c.rest[i]!) > 0.7);
    // Wait for everything to be let go first, so one squeeze cannot answer two questions.
    if (c.held) { if (button < 0 && axis < 0) c.held = false; return; }
    if (button < 0 && axis < 0) return;
    this.capture = null;
    c.done(button >= 0 ? { button } : { axis, rest: Math.round(c.rest[axis]!), sign: Math.sign(pad.axes[axis]! - c.rest[axis]!) });
  }

  sample(): void {
    const pads = [...navigator.getGamepads()].filter((p): p is Gamepad => !!p?.connected);
    const pad = pads.find((p) => p.index === this.pad?.index && p.buttons.some((b) => b.pressed))
      ?? pads.find((p) => p.buttons.some((b) => b.pressed))
      ?? pads.find((p) => p.index === this.pad?.index) ?? pads[0] ?? null;
    this.pad = pad;
    const key = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    const h = this.held;
    h.throttle = key('KeyW') ? 1 : 0;
    h.brake = key('KeyS') ? 1 : 0;
    h.steer = (key('KeyD', 'ArrowRight') ? 1 : 0) - (key('KeyA', 'ArrowLeft') ? 1 : 0);
    h.pitch = (key('ArrowUp') ? 1 : 0) - (key('ArrowDown') ? 1 : 0);
    h.boost = key('Space');
    h.handbrake = key('ShiftLeft', 'ShiftRight');
    h.horn = key('KeyH');
    if (!pad) { this.padWasDown = {}; return; }
    if (this.capture) { this.runCapture(pad); return; }

    const map = this.maps[pad.id];
    const value = (role: Role): number => {
      const b = map?.[role];
      if (!b) return pad.buttons[PAD[role]]?.value ?? 0;
      if ('button' in b) return pad.buttons[b.button]?.value ?? 0;
      const span = b.rest === 0 ? 1 : 2;
      return Math.min(1, Math.max(0, ((pad.axes[b.axis] ?? b.rest) - b.rest) * b.sign / span));
    };
    const down = (role: Role) => value(role) > 0.5;
    const edge = (role: Role) => down(role) && !this.padWasDown[role];
    // Radial dead zone, rescaled so motion starts from zero at its edge.
    let x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
    const mag = Math.hypot(x, y);
    const scale = mag < DEAD ? 0 : Math.min(1, (mag - DEAD) / (1 - DEAD)) / mag;
    x *= scale; y *= scale;
    if (scale > 0 || pad.buttons.some((b) => b.pressed)) this.device = 'pad';

    h.throttle = Math.max(h.throttle, value('rt'));
    h.brake = Math.max(h.brake, value('lt'));
    if (x) h.steer = x;
    if (y) h.pitch = -y;
    h.boost ||= down('boost');
    h.handbrake ||= down('handbrake');
    h.horn ||= down('horn');
    if (edge('jump')) this.jump = true;
    if (edge('rescue')) this.rescue = true;
    if (edge('menu')) this.menu.push('pause');
    if (edge('up')) this.menu.push('up');
    if (edge('down')) this.menu.push('down');
    if (edge('left')) this.menu.push('left');
    if (edge('right')) this.menu.push('right');
    if (edge('boost')) this.menu.push('accept');
    if (edge('handbrake')) this.menu.push('back');
    const stick = Math.abs(y) > 0.5 ? Math.sign(y) : 0;
    if (stick && stick !== this.stickWas) this.menu.push(stick < 0 ? 'up' : 'down');
    this.stickWas = stick;
    const across = !stick && Math.abs(x) > 0.5 ? Math.sign(x) : 0;
    if (across && across !== this.stickWasX) this.menu.push(across < 0 ? 'left' : 'right');
    this.stickWasX = across;
    for (const role of Object.keys(PAD) as Role[]) this.padWasDown[role] = down(role);
  }

  /** Snapshot for one simulation step. Consumes the one-shot presses. */
  take(): Actions {
    const actions = { ...this.held, jump: this.jump, rescue: this.rescue };
    this.jump = this.rescue = false;
    return actions;
  }
  takeMenu(): MenuPress[] { return this.menu.splice(0); }
  dropPresses(): void { this.jump = this.rescue = false; }
}
