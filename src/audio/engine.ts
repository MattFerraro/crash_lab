import type { EngineId } from '../sim/garage';

/** What the rest of the game needs from an engine sound. */
export interface EngineVoice {
  /** rpm and load are both 0..1. */
  set(rpm: number, load: number): void;
  stop(): void;
}

interface Loop { rpm: number; load: 'on' | 'off'; file: string; gain: number }
interface Manifest { engines: Record<string, { idle: number; redline: number; loops: Loop[] }> }
/** The loops are mastered with headroom; bring them up to sit with the effects. */
const MAKEUP = 1.8;
const BASE = `${import.meta.env.BASE_URL}audio/engines/`;
let manifest: Promise<Manifest | null> | null = null;
const buffers = new Map<string, Promise<AudioBuffer>>();

const loadManifest = () => (manifest ??= fetch(`${BASE}manifest.json`).then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null)).catch(() => null));
const loadBuffer = (ctx: AudioContext, file: string) => {
  let b = buffers.get(file);
  if (!b) buffers.set(file, (b = fetch(BASE + file).then((r) => { if (!r.ok) throw new Error(file); return r.arrayBuffer(); }).then((d) => ctx.decodeAudioData(d))));
  return b;
};

/**
 * Loops rendered offline with Engine Simulator (see tools/engine-audio), held at several speeds
 * with the throttle open and shut. All run at once, pitched to the current rpm; only the nearest
 * two speeds are audible, and load fades between the open and shut sets.
 */
class LoopEngine implements EngineVoice {
  private readonly tracks: { loop: Loop; source: AudioBufferSourceNode; gain: GainNode }[];
  constructor(private readonly ctx: AudioContext, out: GainNode, private readonly idle: number, private readonly redline: number, loops: Loop[], sound: AudioBuffer[]) {
    this.tracks = loops.map((loop, i) => {
      const source = new AudioBufferSourceNode(ctx, { buffer: sound[i]!, loop: true }), gain = new GainNode(ctx, { gain: 0 });
      source.connect(gain).connect(out);
      source.start(0, Math.random() * sound[i]!.duration);
      return { loop, source, gain };
    });
  }
  static async load(id: string, ctx: AudioContext, out: GainNode): Promise<LoopEngine | null> {
    const spec = (await loadManifest())?.engines[id];
    if (!spec) return null;
    const sound = await Promise.all(spec.loops.map((l) => loadBuffer(ctx, l.file)));
    return new LoopEngine(ctx, out, spec.idle, spec.redline, spec.loops, sound);
  }
  set(rpm: number, load: number): void {
    const actual = this.idle + (this.redline - this.idle) * Math.min(1.05, Math.max(0, rpm)), t = this.ctx.currentTime;
    for (const kind of ['on', 'off'] as const) {
      const set = this.tracks.filter((x) => x.loop.load === kind).sort((a, b) => a.loop.rpm - b.loop.rpm);
      let hi = set.findIndex((x) => x.loop.rpm >= actual);
      if (hi < 0) hi = set.length - 1;
      const lo = Math.max(0, hi - 1), a = set[lo]!, b = set[hi]!;
      const k = a === b ? 1 : Math.min(1, Math.max(0, (actual - a.loop.rpm) / (b.loop.rpm - a.loop.rpm)));
      const level = kind === 'on' ? Math.sin((load * Math.PI) / 2) : Math.cos((load * Math.PI) / 2);
      set.forEach((x, i) => {
        // Equal power, so the hand-over between recordings does not dip.
        const near = i === hi ? Math.sin((k * Math.PI) / 2) : i === lo ? Math.cos((k * Math.PI) / 2) : 0;
        x.gain.gain.setTargetAtTime(near * level * x.loop.gain * MAKEUP, t, 0.025);
        x.source.playbackRate.setTargetAtTime(Math.min(3, Math.max(0.3, actual / x.loop.rpm)), t, 0.02);
      });
    }
  }
  stop(): void {
    const t = this.ctx.currentTime;
    for (const x of this.tracks) { x.gain.gain.setTargetAtTime(0, t, 0.03); x.source.stop(t + 0.2); }
  }
}

/** Fallback burble, used for a moment while loops load and for good if they cannot. */
class SynthEngine implements EngineVoice {
  private readonly oscs: { osc: OscillatorNode; ratio: number }[] = [];
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  constructor(private readonly ctx: AudioContext, out: AudioNode, private readonly low: number, private readonly high: number) {
    this.filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 400, Q: 1.2 });
    this.gain = new GainNode(ctx, { gain: 0 });
    const drive = new WaveShaperNode(ctx, { curve: Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 2.6)) });
    this.filter.connect(drive).connect(this.gain).connect(out);
    for (const [ratio, level, type] of [[1, 0.5, 'sawtooth'], [0.5, 0.45, 'square'], [0.25, 0.3, 'triangle'], [1.503, 0.18, 'sawtooth']] as const) {
      const osc = new OscillatorNode(ctx, { type, frequency: 50 * ratio });
      osc.connect(new GainNode(ctx, { gain: level })).connect(this.filter);
      osc.start();
      this.oscs.push({ osc, ratio });
    }
  }
  set(rpm: number, load: number): void {
    const t = this.ctx.currentTime, hz = this.low + rpm * (this.high - this.low);
    for (const { osc, ratio } of this.oscs) osc.frequency.setTargetAtTime(hz * ratio, t, 0.03);
    this.filter.frequency.setTargetAtTime(260 + rpm * 1100 + load * 1500, t, 0.05);
    this.gain.gain.setTargetAtTime(0.1 + load * 0.13 + rpm * 0.05, t, 0.05);
  }
  stop(): void {
    this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
    for (const { osc } of this.oscs) osc.stop(this.ctx.currentTime + 0.2);
  }
}

/** A turbine: roaring filtered noise under a rising whine. Spools slowly, whatever the pedal does. */
class JetEngine implements EngineVoice {
  private readonly noise: AudioBufferSourceNode;
  private readonly roar: BiquadFilterNode;
  private readonly roarGain: GainNode;
  private readonly whine: OscillatorNode[];
  private readonly whineGain: GainNode;
  constructor(private readonly ctx: AudioContext, out: AudioNode, noise: AudioBuffer) {
    this.noise = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
    this.roar = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 300, Q: 0.7 });
    this.roarGain = new GainNode(ctx, { gain: 0 });
    this.noise.connect(this.roar).connect(this.roarGain).connect(out);
    this.whineGain = new GainNode(ctx, { gain: 0 });
    this.whineGain.connect(out);
    this.whine = [1, 1.498, 2.01].map((r) => {
      const o = new OscillatorNode(ctx, { type: 'sine', frequency: 600 * r });
      o.connect(this.whineGain);
      o.start();
      return o;
    });
    this.noise.start();
  }
  set(rpm: number, load: number): void {
    const t = this.ctx.currentTime;
    this.whine.forEach((o, i) => o.frequency.setTargetAtTime((520 + rpm * 1500 + load * 350) * [1, 1.498, 2.01][i]!, t, 0.35));
    this.whineGain.gain.setTargetAtTime(0.018 + rpm * 0.02 + load * 0.012, t, 0.25);
    this.roar.frequency.setTargetAtTime(260 + rpm * 900 + load * 1700, t, 0.25);
    this.roarGain.gain.setTargetAtTime(0.16 + rpm * 0.18 + load * 0.4, t, 0.2);
  }
  stop(): void { const t = this.ctx.currentTime; for (const s of [this.noise, ...this.whine]) s.stop(t + 0.05); }
}

const PITCH: Record<EngineId, [number, number]> = { v8: [48, 238], v10: [95, 720], diesel: [28, 110], jet: [60, 200], mower: [16, 62] };

/** Starts something at once and swaps the real recording in when it arrives. */
export class EngineSound implements EngineVoice {
  private voice: EngineVoice;
  private stopped = false;
  recorded = false;
  constructor(id: EngineId, ctx: AudioContext, out: GainNode, noise: AudioBuffer) {
    if (id === 'jet') { this.voice = new JetEngine(ctx, out, noise); return; }
    this.voice = new SynthEngine(ctx, out, ...PITCH[id]);
    LoopEngine.load(id, ctx, out).then((loops) => {
      if (!loops) return;
      if (this.stopped) { loops.stop(); return; }
      this.voice.stop();
      this.voice = loops;
      this.recorded = true;
    }).catch((e: unknown) => console.warn('Engine loops unavailable, keeping the synth.', e));
  }
  set(rpm: number, load: number): void { this.voice.set(rpm, load); }
  stop(): void { this.stopped = true; this.voice.stop(); }
}
