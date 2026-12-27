import * as THREE from 'three';
import { GameAudio } from './audio/audio';
import { Input, REMAP_STEPS, type PadMap } from './input/input';
import { DT, type AirStyle } from './sim/data';
import type { SimEvent } from './sim/events';
import { OPTIONS, type Loadout } from './sim/garage';
import type { LevelId } from './sim/level';
import { ScoreKeeper } from './sim/score';
import { Sim } from './sim/sim';
import { KEYS } from './sim/stunt';
import { loadSave, storeSave, type Save } from './storage';
import { GarageUi, RemapUi } from './ui/garage';
import { Hud } from './ui/hud';
import { CarView } from './view/car';
import { ChaseCamera } from './view/camera';
import { ParkStage } from './view/park';
import { Particles, Smoke } from './view/particles';
import { PropsView } from './view/props';
import { Stage } from './view/stage';
import { disposeScene, type World } from './view/world';

const MAX_STEPS = 4;
const TARGET_PIXELS = 1600 * 900;

/** Everything that is thrown away when the player changes place. */
interface Session { sim: Sim; world: World; particles: Particles; smoke: Smoke; props: PropsView; car: CarView; score: ScoreKeeper }

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly chase = new ChaseCamera();
  private readonly input = new Input();
  private readonly audio = new GameAudio();
  private readonly hud = new Hud();
  private readonly garage: GarageUi;
  private readonly remap: RemapUi;
  private readonly save: Save = loadSave();
  private session!: Session;
  private undo: Loadout[] = [];
  private accumulator = 0;
  private last = 0;
  private paused = false;
  private busy = false;
  private throttle = 0;
  private horn = false;
  private frames: number[] = [];
  private debugTimer = 0;
  private readonly scratch = new THREE.Vector3();

  static async create(canvas: HTMLCanvasElement): Promise<Game> {
    const game = new Game(canvas);
    game.session = await game.open(game.save.level);
    return game;
  }

  private constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    const { save, audio } = this;
    audio.setMuted(save.muted);
    audio.volume = save.volume;
    audio.setEngine(save.loadout.engine);
    audio.setHorn(save.loadout.horn);
    this.chase.shakeEnabled = save.shake;
    this.input.maps = save.pads;

    const keep = () => storeSave(save);
    this.garage = new GarageUi(this.hud.root, {
      loadout: () => save.loadout, level: () => save.level,
      setLoadout: (l) => this.fit(l), setLevel: (id) => void this.travel(id), drive: () => this.setPaused(false), testHorn: () => audio.testHorn(),
      actions: [
        { icon: () => '🎁', label: () => 'Surprise!', run: () => this.dice() },
        { icon: () => '↩️', label: () => 'Undo', run: () => this.undoLast() },
        {
          icon: () => (this.airStyle === 'free' ? '🕹️' : '🌪️'), label: () => (this.airStyle === 'free' ? 'Free spin' : 'Launch spin'),
          run: () => { save.air[save.level] = this.session.sim.vehicle.airStyle = this.airStyle === 'free' ? 'launch' : 'free'; keep(); },
        },
        { icon: () => '🏁', label: () => 'To start', run: () => { this.session.sim.vehicle.toStart(); this.setPaused(false); } },
        { icon: () => '🧱', label: () => 'Rebuild', run: () => { this.session.sim.rebuildAll(); this.setPaused(false); } },
        { icon: () => (save.muted ? '🔇' : '🔊'), label: () => (save.muted ? 'Sound off' : 'Sound on'), run: () => { save.muted = !save.muted; audio.setMuted(save.muted); keep(); } },
        { icon: () => '🚂', label: () => `Engine ${Math.round(save.volume * 100)}%`, run: () => { save.volume = save.volume >= 0.95 ? 0.1 : Math.min(1, Math.round((save.volume + 0.3) * 10) / 10); audio.volume = save.volume; keep(); } },
        { icon: () => (save.shake ? '📳' : '📴'), label: () => (save.shake ? 'Shake on' : 'Shake off'), run: () => { save.shake = this.chase.shakeEnabled = !save.shake; keep(); } },
        { icon: () => '🎮', label: () => 'Fix pad', run: () => this.startRemap() },
      ],
    });
    this.remap = new RemapUi(this.hud.root);

    addEventListener('resize', () => this.resize());
    this.resize();
    for (const type of ['pointerdown', 'keydown'] as const) addEventListener(type, () => audio.unlock());
    addEventListener('keydown', (e) => { if (e.code === 'Backquote') this.hud.toggleDebug(); });
    addEventListener('blur', () => this.setPaused(true));
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.setPaused(true); });
    this.input.onDisconnect = () => { this.stopRemap(); this.setPaused(true); };
    if (new URLSearchParams(location.search).has('debug')) this.hud.toggleDebug();
  }

  start(): void {
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  // --- places and cars ----------------------------------------------------

  private async open(level: LevelId): Promise<Session> {
    const sim = await Sim.create(level, this.save.loadout);
    sim.vehicle.airStyle = this.save.air[level] ?? sim.level.air;
    const world: World = level === 'stunt' ? new ParkStage(this.renderer) : new Stage(this.renderer);
    const particles = new Particles(world.scene), smoke = new Smoke(world.scene);
    const props = new PropsView(world.scene, sim, particles, smoke);
    const car = new CarView(world.scene, sim.vehicle, this.save.loadout);
    sim.visible = (c, r) => this.chase.sees(c, r);
    const score = new ScoreKeeper();
    score.best = this.save.bests.points;
    this.hud.setScore(level === 'stunt' ? score : null);
    this.chase.cut();
    return { sim, world, particles, smoke, props, car, score };
  }

  private async travel(level: LevelId): Promise<void> {
    if (this.busy || level === this.save.level) { this.setPaused(false); return; }
    this.busy = true;
    this.hud.setLoading(true);
    // Let the loading picture paint before the heavy lifting blocks the page.
    await new Promise((r) => setTimeout(r, 60));
    const old = this.session;
    try {
      const next = await this.open(level);
      this.session = next;
      this.save.level = level;
      storeSave(this.save);
      old.car.dispose();
      disposeScene(old.world.scene);
      old.sim.dispose();
    } catch (error) {
      console.error('Could not open that place, staying here.', error);
    } finally {
      this.busy = false;
      this.hud.setLoading(false);
    }
    this.setPaused(false);
  }

  /** Puts a build on the car. Changing body brings back that body's own last build. */
  private fit(next: Loadout, remember = true): void {
    const { save, session } = this;
    if (remember) this.undo = [...this.undo, save.loadout].slice(-20);
    if (next.body !== save.loadout.body && remember) next = save.builds[next.body];
    save.loadout = { ...next };
    save.builds[next.body] = { ...next };
    storeSave(save);
    session.sim.setLoadout(next);
    session.car.dispose();
    session.car = new CarView(session.world.scene, session.sim.vehicle, next);
    this.audio.setEngine(next.engine);
    this.audio.setHorn(next.horn);
    this.audio.rev();
  }
  private get airStyle(): AirStyle { return this.session?.sim.vehicle.airStyle ?? 'free'; }
  private undoLast(): void {
    const l = this.undo.pop();
    if (l) this.fit(l, false);
  }
  private dice(): void {
    const roll = Object.fromEntries(Object.entries(OPTIONS).map(([k, v]) => [k, v[Math.floor(Math.random() * v.length)]])) as unknown as Loadout;
    this.undo = [...this.undo, this.save.loadout].slice(-20);
    this.fit(roll, false);
  }

  private startRemap(): void {
    const pad = this.input.pad;
    if (!pad) { this.hud.award('🎮', 'PRESS A BUTTON'); return; }
    const map: PadMap = {};
    // Taken once, hands off: later questions are asked while the last answer may still be held.
    const rest = [...pad.axes];
    const ask = (i: number) => {
      const step = REMAP_STEPS[i];
      if (!step) {
        this.save.pads[pad.id] = map;
        this.input.maps = this.save.pads;
        storeSave(this.save);
        this.remap.close();
        return;
      }
      this.remap.ask(step.label, i, REMAP_STEPS.length);
      this.input.captureNext(rest, (b) => { map[step.role] = b; ask(i + 1); });
    };
    ask(0);
  }
  private stopRemap(): void { this.input.cancelCapture(); this.remap.close(); }

  private setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.accumulator = 0; // time spent away never reaches the simulation
    this.input.clear();
    this.hud.setDriving(!paused);
    if (paused) this.chase.startOrbit(); else { this.chase.cut(); this.stopRemap(); }
    this.garage.show(paused);
  }

  // --- frame --------------------------------------------------------------

  private frame(now: number): void {
    const elapsed = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(elapsed, 0.1);

    this.input.sample();
    for (const press of this.input.takeMenu()) {
      if (this.remap.open) { if (press === 'pause') this.stopRemap(); continue; }
      if (press === 'pause') this.setPaused(!this.paused);
      else if (this.paused) { if (press === 'back') this.setPaused(false); else this.garage.press(press); }
    }
    const { session } = this, { sim } = session;
    if (this.paused || this.busy) this.input.dropPresses();
    else {
      this.accumulator = Math.min(this.accumulator + dt, DT * MAX_STEPS);
      while (this.accumulator >= DT) {
        const actions = this.input.take();
        this.throttle = actions.throttle;
        this.horn = actions.horn;
        // A trigger pull is worth trying as an audio gesture; harmless where it does not count.
        if (actions.throttle > 0.2 && !this.audio.running && this.input.device === 'pad') this.audio.unlock();
        sim.step(actions);
        this.accumulator -= DT;
      }
      for (const e of sim.drainEvents()) this.onEvent(e);
    }

    const viewDt = this.paused ? 0 : dt, alpha = this.paused ? 1 : this.accumulator / DT, v = sim.vehicle;
    if (v.speed > 4) this.hud.dismissPrompt();
    session.car.update(viewDt, alpha, this.throttle);
    session.props.update(viewDt, alpha);
    this.carSmoke(viewDt);
    session.particles.update(viewDt);
    session.smoke.update(viewDt);
    if (this.paused) this.chase.orbit(dt, v.focus.pos, v.preset.hull.half.z / 2.35);
    else this.chase.update(viewDt, alpha, v);
    session.world.update(viewDt, v.focus.pos);
    this.audio.update(dt, v, this.throttle, this.horn, this.paused);
    this.hud.update(viewDt, v.boost, this.input.device);
    this.renderer.render(session.world.scene, this.chase.camera);
    this.debug(elapsed);
  }

  private onEvent(e: SimEvent): void {
    const { sim, world, particles, props, car, score } = this.session;
    this.audio.onEvent(e);
    props.onEvent(e);
    const { bests } = this.save;
    const best = (key: keyof Save['bests'], value: number) => {
      if (value <= bests[key]) return false;
      bests[key] = value;
      storeSave(this.save);
      return true;
    };
    if (sim.level.id === 'stunt') {
      const points = score.on(e);
      if (points) { best('points', points); this.hud.setScore(score); this.hud.award('✨', `+${points}`); }
    }
    const airtime = (seconds: number) => {
      if (seconds > 1) this.hud.award(best('airtime', seconds) ? '🏆' : '🦅', `${seconds.toFixed(1)} s AIR`);
    };
    switch (e.type) {
      case 'glass': this.hud.award('🎯', 'SMASH!'); this.chase.shake(0.45); world.excite(); break;
      case 'pin':
        best('pins', e.down);
        if (e.down === e.total) { this.hud.award('🎳', 'STRIKE!'); world.excite(); } else if (e.down >= 3) this.hud.award('🎳', `${e.down} PINS`);
        break;
      case 'stunt':
        best('spins', e.count);
        this.hud.award({ flip: '🤸', roll: '🌀', spin: '🚁' }[e.kind], `${e.count > 1 ? `${e.count}× ` : ''}${e.kind.toUpperCase()}!`);
        world.excite();
        break;
      case 'land':
        this.chase.shake(Math.min(0.7, e.impact / 25));
        this.dust(Math.min(12, e.impact));
        airtime(e.airtime);
        if (e.airtime > 1 && e.clean) { car.burp(0.8); world.excite(); }
        break;
      case 'flight': airtime(e.airtime); break;
      case 'break': {
        const d = sim.vehicle.pose.pos.distanceTo(e.at as THREE.Vector3);
        if (e.kind === 'drum') this.chase.shake(0.5 * Math.max(0, 1 - d / 60));
        if (e.kind === 'key') {
          const found = sim.reactive.flatMap((g) => g.props).filter((p) => p.kind === 'key' && p.broken).length;
          this.hud.award('🗝️', found === KEYS.length ? 'ALL THE KEYS!' : `KEY ${found}/${KEYS.length}`);
          world.excite();
          break;
        }
        const record = best('chain', e.chain);
        if (e.chain >= (record ? 3 : 4)) this.hud.award('🧨', `CHAIN ×${e.chain}`);
        if (e.kind === 'star') this.hud.award('⭐', 'STAR!');
        if (e.kind === 'bigTire') { this.hud.award('🛞', 'RUNAWAY!'); world.excite(); }
        break;
      }
      case 'loop': if (e.done) { this.hud.award('🎢', 'LOOP!'); world.excite(); } break;
      case 'wreck':
        this.hud.award('💥', 'CRUNCH!');
        this.chase.shake(1);
        world.excite();
        this.dust(14);
        particles.burst(e.at, 90, { speed: 17, up: 15, size: 0.3, life: 1.4, colors: [0xe0121b, 0xffc21a, 0xf2f5f8, 0x1b1e23] });
        break;
      case 'jump': car.burp(0.25); break;
    }
  }
  private dust(speed: number): void {
    const v = this.session.sim.vehicle, p = v.focus.pos;
    this.session.smoke.ring({ x: p.x, y: p.y - 0.8, z: p.z }, speed);
  }

  private carSmoke(dt: number): void {
    const { sim: { vehicle: v }, car, smoke } = this.session;
    if (!dt || v.wrecked) return;
    if (this.save.loadout.engine === 'diesel' && Math.random() < dt * (6 + this.throttle * 26)) {
      const p = car.outlet(Math.random() < 0.5 ? 0 : 1, this.scratch);
      smoke.puff(p, v.velocity.x * 0.6, 2.5, v.velocity.z * 0.6, 0.5, 0.6, [0.22, 0.21, 0.2], 0.55);
    }
    if (v.airTime > 0) return;
    const launch = this.throttle > 0.6 && v.forwardSpeed > 0.5 && v.forwardSpeed < 12;
    const sliding = Math.abs(this.scratch.set(1, 0, 0).applyQuaternion(v.pose.rot).dot(v.velocity)) > 4;
    if ((!launch && !sliding) || Math.random() > dt * 38) return;
    const w = v.wheels[2 + Math.floor(Math.random() * 2)]!;
    const p = this.scratch.copy(w.mount).applyQuaternion(v.pose.rot).add(v.pose.pos);
    smoke.puff({ x: p.x, y: p.y - 0.8, z: p.z }, (Math.random() - 0.5) * 3, 1.2, (Math.random() - 0.5) * 3, 1.1, 0.8);
  }

  private resize(): void {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(TARGET_PIXELS / (w * h))));
    this.renderer.setSize(w, h, false);
    this.chase.camera.aspect = w / h;
    this.chase.camera.updateProjectionMatrix();
  }

  private debug(elapsed: number): void {
    this.frames.push(elapsed * 1000);
    if (this.frames.length > 240) this.frames.shift();
    this.debugTimer += elapsed;
    if (!this.hud.debugOpen || this.debugTimer < 0.25) return;
    this.debugTimer = 0;
    const sorted = [...this.frames].sort((a, b) => a - b), { info } = this.renderer, { sim } = this.session, v = sim.vehicle;
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    let awake = 0;
    sim.world.forEachActiveRigidBody(() => awake++);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2()), pad = this.input.pad;
    this.hud.setDebug([
      `${(1000 / mean).toFixed(0)} fps   p95 ${sorted[Math.floor(sorted.length * 0.95)]!.toFixed(1)} ms   ${size.x}×${size.y}`,
      `draws ${info.render.calls}   tris ${(info.render.triangles / 1000).toFixed(0)}k   geometries ${info.memory.geometries}   textures ${info.memory.textures}   awake ${awake}`,
      `speed ${v.speed.toFixed(1)} m/s   air ${v.airTime.toFixed(2)} s   at ${v.pose.pos.x.toFixed(0)}, ${v.pose.pos.y.toFixed(1)}, ${v.pose.pos.z.toFixed(0)}`,
      `${sim.groups.map((g) => `${g.id}:${g.state}`).join(' ')}\naudio ${this.audio.running ? 'on' : 'locked'}  engine ${this.audio.engineSource}`,
      pad ? `pad "${pad.id}"  mapping "${pad.mapping || 'NON-STANDARD'}"${this.input.maps[pad.id] ? '  (remapped)' : ''}` : 'pad: none (press a button)',
      ...(pad ? [`axes ${pad.axes.map((a) => a.toFixed(2)).join(' ')}`, `buttons ${pad.buttons.map((b, i) => (b.value > 0.02 ? `${i}:${b.value.toFixed(2)}` : '')).filter(Boolean).join(' ')}`] : []),
    ].join('\n'));
  }
}
