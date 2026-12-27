import type { SimEvent } from '../sim/events';
import type { Vehicle } from '../sim/vehicle';
import type { EngineId, HornId } from '../sim/garage';
import { EngineSound } from './engine';

const GEARS = [0, 13, 24, 35, 47, 65];

/** Effects are synthesised here; engines are loops rendered offline. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private fx!: GainNode;
  private noise!: AudioBuffer;
  private engine: EngineSound | null = null;
  private engineId: EngineId = 'v8';
  private hornId: HornId = 'truck';
  private horn!: GainNode;
  private hornVoices: OscillatorNode[] = [];
  private blip = 0;
  volume = 0.7;
  private rpm = 0;
  private voices = 0;
  muted = false;

  get running(): boolean { return this.ctx?.state === 'running'; }

  /** Call from any input. Browsers only honour it inside a real gesture, so it is safe to repeat. */
  unlock(): void {
    if (!this.ctx) this.build();
    if (this.ctx!.state !== 'running') void this.ctx!.resume().catch(() => {});
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }

  private build(): void {
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -12, ratio: 12, attack: 0.003, release: 0.15 });
    this.master = new GainNode(ctx, { gain: this.muted ? 0 : 0.8 });
    this.engineBus = new GainNode(ctx, { gain: 0.6 });
    this.fx = new GainNode(ctx, { gain: 0.9 });
    this.engineBus.connect(this.master);
    this.fx.connect(this.master);
    this.master.connect(limiter).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.engine = new EngineSound(this.engineId, ctx, this.engineBus, this.noise);
    this.horn = new GainNode(ctx, { gain: 0 });
    this.horn.connect(this.fx);
    this.setHorn(this.hornId);
  }

  setEngine(id: EngineId): void {
    if (id === this.engineId && this.engine) return;
    this.engineId = id;
    this.blip = 0.9;
    if (!this.ctx) return;
    this.engine?.stop();
    this.engine = new EngineSound(id, this.ctx, this.engineBus, this.noise);
  }
  setHorn(id: HornId): void {
    this.hornId = id;
    if (!this.ctx) return;
    for (const o of this.hornVoices) o.stop();
    const chord: Record<HornId, [OscillatorType, number, ...number[]]> = {
      truck: ['sawtooth', 0.13, 277, 349, 415], bus: ['sawtooth', 0.15, 185, 233], beep: ['square', 0.09, 660],
      tune: ['square', 0.09, 523], clown: ['sawtooth', 0.16, 233],
    };
    const [type, gain, ...notes] = chord[id], ctx = this.ctx;
    this.hornVoices = notes.map((f) => {
      const o = new OscillatorNode(ctx, { type, frequency: f });
      o.connect(new GainNode(ctx, { gain })).connect(this.horn);
      o.start();
      return o;
    });
  }
  private honking = false;
  /** One press. The tune and the clown play themselves out; the rest last as long as they are held. */
  private honk(on: boolean): void {
    if (on === this.honking) return;
    this.honking = on;
    const t = this.ctx!.currentTime, g = this.horn.gain, f = this.hornVoices[0]!.frequency;
    if (this.hornId === 'tune' && on) {
      g.cancelScheduledValues(t);
      [523, 523, 523, 659, 784, 0, 659, 784].forEach((n, i) => { if (n) f.setValueAtTime(n, t + i * 0.13); g.setValueAtTime(n ? 1 : 0, t + i * 0.13); g.setValueAtTime(0, t + i * 0.13 + 0.1); });
    } else if (this.hornId === 'clown' && on) {
      g.cancelScheduledValues(t);
      for (const [at, a, b] of [[0, 180, 330], [0.22, 330, 150]] as const) {
        f.setValueAtTime(a, t + at); f.linearRampToValueAtTime(b, t + at + 0.18);
        g.setValueAtTime(1, t + at); g.setValueAtTime(0, t + at + 0.19);
      }
    } else if (this.hornId !== 'tune' && this.hornId !== 'clown') g.setTargetAtTime(on ? 1 : 0, t, 0.015);
  }
  rev(): void { this.blip = 0.9; }
  get engineSource(): string { return this.engineId === 'jet' ? 'synth (jet)' : this.engine?.recorded ? 'recorded' : 'synth'; }
  testHorn(): void { if (!this.ctx) return; this.honking = false; this.honk(true); setTimeout(() => this.honk(false), 350); }

    update(dt: number, v: Vehicle, throttle: number, horn: boolean, paused: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime, speed = Math.abs(v.forwardSpeed);
    const gear = Math.max(1, GEARS.findIndex((g) => speed < g));
    const lo = GEARS[gear - 1]!, hi = GEARS[gear]!;
    const spinning = v.airTime > 0.1;
    const want = spinning ? 0.35 + throttle * 0.65 : Math.max(throttle * 0.12, 0.3 * Math.min(1, gear - 1) + ((speed - lo) / (hi - lo)) * (gear > 1 ? 0.6 : 0.85));
    this.rpm += (want - this.rpm) * (1 - Math.exp(-(spinning ? 5 : 12) * dt));
    // In the garage the engine idles, with a rev whenever something is swapped.
    this.blip = Math.max(0, this.blip - dt);
    const rev = Math.sin(Math.min(1, this.blip / 0.9) * Math.PI);
    this.engine?.set(paused ? rev * 0.75 : this.rpm, paused ? rev : v.boosting ? 1 : throttle * 0.9);
    this.engineBus.gain.setTargetAtTime(document.hidden || v.wrecked ? 0 : this.volume * (paused ? 0.55 : 1), t, 0.08);
    if (!paused) this.honk(horn);
  }

  onEvent(e: SimEvent): void {
    if (!this.running) return;
    switch (e.type) {
      case 'glass':
        this.duck();
        this.hiss(0.9, 'highpass', 3200, 0.9);
        for (let i = 0; i < 14; i++) this.tone(1800 + Math.random() * 4200, 0.12, 0.05 + Math.random() * 0.25, Math.random() * 0.7);
        break;
      case 'impact':
        if (e.what === 'pin') this.knock(Math.min(1, e.strength / 14));
        else if (e.what === 'prop') this.hiss(0.07, 'lowpass', 700, Math.min(0.5, e.strength / 40));
        else if (e.strength > 7) this.thump(Math.min(1, e.strength / 20));
        break;
      case 'break':
        if (e.kind === 'drum') { this.duck(); this.boom(); }
        else if (e.kind === 'van' || e.kind === 'bus') { this.thump(1); this.hiss(0.35, 'bandpass', 1500, 0.8); this.tone(210, 0.3, 0.3, 0, 0.5); }
        else if (e.kind === 'crate') { this.hiss(0.14, 'bandpass', 1100, 0.7); this.tone(240, 0.3, 0.1, 0, 0.6); }
        else if (e.kind === 'star' || e.kind === 'key') [1047, 1319, 1568].forEach((f, i) => this.tone(f, 0.16, 0.3, i * 0.05));
        else if (e.kind === 'latch') { this.tone(880, 0.3, 0.12); this.tone(330, 0.4, 0.4, 0.05, 0.7); }
        break;
      case 'loop': if (e.done) this.crowd(); else this.tone(300, 0.14, 1.3, 0, 3); break;
      case 'land':
        this.thump(Math.min(1, e.impact / 16));
        if (e.clean && e.airtime > 1) this.crowd();
        break;
      case 'wreck': this.duck(); this.thump(1); this.hiss(0.7, 'bandpass', 700, 1); this.crowd(); break;
      case 'jump': this.tone(e.air ? 520 : 390, 0.16, 0.18, 0, 2); break;
      case 'stunt': [523, 659, 784].forEach((f, i) => this.tone(f, 0.16, 0.25, i * 0.07)); break;
      case 'rebuild': [392, 523].forEach((f, i) => this.tone(f, 0.08, 0.2, i * 0.09)); break;
      case 'respawn': this.tone(330, 0.12, 0.2, 0, 2); break;
    }
  }

  private duck(): void {
    const g = this.engineBus.gain, t = this.ctx!.currentTime;
    g.setTargetAtTime(0.2, t, 0.02);
  }
  private voice(seconds: number, at: number): boolean {
    if (this.voices >= 24) return false;
    this.voices++;
    setTimeout(() => this.voices--, (seconds + at) * 1000);
    return true;
  }
  private tone(freq: number, level: number, seconds: number, delay = 0, bend = 1): void {
    if (!this.voice(seconds, delay)) return;
    const ctx = this.ctx!, t = ctx.currentTime + delay;
    const o = new OscillatorNode(ctx, { type: 'triangle', frequency: freq }), g = new GainNode(ctx, { gain: 0 });
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * bend, t + seconds);
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    o.connect(g).connect(this.fx);
    o.start(t); o.stop(t + seconds);
  }
  private hiss(seconds: number, type: BiquadFilterType, freq: number, level: number, attack = 0.002): void {
    if (!this.voice(seconds, 0)) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const s = new AudioBufferSourceNode(ctx, { buffer: this.noise, loop: true }), g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(level, t + attack);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    s.connect(new BiquadFilterNode(ctx, { type, frequency: freq, Q: 0.8 })).connect(g).connect(this.fx);
    s.start(t, Math.random()); s.stop(t + seconds);
  }
  private knock(k: number): void { this.tone(620 + Math.random() * 320, 0.35 * k, 0.09, 0, 0.6); this.hiss(0.05, 'bandpass', 1700, 0.5 * k); }
  private thump(k: number): void { this.tone(95, 0.9 * k, 0.32, 0, 0.35); this.hiss(0.18, 'lowpass', 420, 0.8 * k); }
  private boom(): void { this.tone(75, 1, 0.7, 0, 0.35); this.hiss(0.8, 'lowpass', 900, 1); this.hiss(0.1, 'highpass', 1800, 0.5); }
  private crowd(): void { this.hiss(2.4, 'bandpass', 1050, 0.4, 0.35); }
}
