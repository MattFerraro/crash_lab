import * as THREE from 'three';
import type { MenuPress } from '../input/input';
import { OPTIONS, STOCK, type Loadout } from '../sim/garage';
import type { LevelId } from '../sim/level';
import { CarModel } from '../view/car';
import { PAINTS } from '../view/parts';

export interface GarageHost {
  loadout(): Loadout;
  level(): LevelId;
  setLoadout(l: Loadout): void;
  setLevel(id: LevelId): void;
  drive(): void;
  actions: { icon: () => string; label: () => string; run: () => void }[];
  testHorn(): void;
}
interface Tile { el: HTMLButtonElement; /** Applied as soon as it is highlighted. */ live: boolean; run: () => void; on?: () => boolean }
interface Row { el: HTMLElement; tiles: Tile[]; index: number }

const ICONS: Record<string, string> = {
  'horn:truck': '🚚', 'horn:bus': '🚌', 'horn:beep': '🔔', 'horn:tune': '🎵', 'horn:clown': '🤡',
  'hat:none': '🚫', 'wing:none': '🚫', 'decal:none': '🚫', 'level:stadium': '🏟️', 'level:stunt': '🌌',
};
const NAMES: Record<string, string> = {
  pickup: 'Monster truck', bus: 'Monster bus', muscle: 'Muscle car', wedge: 'Supercar', racer: 'Racer', hatch: 'Tiny car',
  v8: 'V8', v10: 'Formula V10', diesel: 'Diesel', jet: 'Jet', mower: 'Lawn mower', tiny: 'Tiny', normal: 'Normal', huge: 'Huge', stadium: 'Stadium', stunt: 'Night park',
};

/** Little pictures of the real models, drawn once with a throwaway renderer. */
function takePictures(): Map<string, string> {
  const out = new Map<string, string>(), size = 200;
  const canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(size, size * 0.72, false);
  r.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(28, 1 / 0.72, 0.1, 100);
  const pmrem = new THREE.PMREMGenerator(r), studio = new THREE.Scene();
  studio.background = new THREE.Color(0x9fb4cc);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(20, 1, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 12, 12) }));
  lamp.position.y = 14;
  studio.add(lamp);
  scene.environment = pmrem.fromScene(studio, 0.04).texture;
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.position.set(-4, 7, -5);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x8090a0, 1));
  const shoot = (key: string, o: THREE.Object3D, zoom = 1, side = -0.62) => {
    scene.add(o);
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3()), d = b.getSize(new THREE.Vector3()).length() * 1.72 * zoom;
    cam.position.set(c.x + Math.sin(side) * d, c.y + d * 0.3, c.z - Math.cos(side) * d);
    cam.lookAt(c);
    r.render(scene, cam);
    out.set(key, canvas.toDataURL('image/webp', 0.85));
    o.removeFromParent();
  };
  const plain = { ...STOCK.pickup };
  for (const body of OPTIONS.body) { const m = new CarModel(STOCK[body]); shoot(`body:${body}`, m.root, 0.95); m.dispose(); }
  for (const engine of OPTIONS.engine) { const m = new CarModel({ ...plain, engine }); shoot(`engine:${engine}`, m.engine); m.dispose(); }
  for (const wheels of OPTIONS.wheels) { const m = new CarModel({ ...plain, wheels }); shoot(`wheels:${wheels}`, m.root, 1); m.dispose(); }
  for (const hat of OPTIONS.hat) if (hat !== 'none') { const m = new CarModel({ ...plain, hat }); shoot(`hat:${hat}`, m.hat!); m.dispose(); }
  for (const decal of OPTIONS.decal) if (decal !== 'none') { const m = new CarModel({ ...STOCK.muscle, paint: 'black', decal }); shoot(`decal:${decal}`, m.root, 0.75, -1.25); m.dispose(); }
  { const m = new CarModel({ ...STOCK.wedge, wing: 'giant' }); shoot('wing:giant', m.root, 1, -2.4); m.dispose(); }
  scene.environment.dispose();
  pmrem.dispose();
  r.dispose();
  r.forceContextLoss();
  return out;
}

const ROWS: { key: keyof Loadout; icon: string }[] = [
  { key: 'body', icon: '🚗' }, { key: 'engine', icon: '⚙️' }, { key: 'wheels', icon: '🛞' }, { key: 'paint', icon: '🎨' },
  { key: 'decal', icon: '🔥' }, { key: 'hat', icon: '🎩' }, { key: 'wing', icon: '🪽' }, { key: 'horn', icon: '📣' },
];

export class GarageUi {
  readonly root = document.createElement('div');
  private readonly list = document.createElement('div');
  private readonly driveButton = document.createElement('button');
  private rows: Row[] = [];
  /** -1 is the Drive button. */
  private row = -1;
  private built = false;

  constructor(parent: HTMLElement, private readonly host: GarageHost) {
    this.root.id = 'garage';
    this.root.hidden = true;
    this.list.className = 'rows';
    this.driveButton.className = 'drive';
    this.driveButton.tabIndex = -1;
    this.driveButton.innerHTML = '<b>▶</b> DRIVE';
    this.driveButton.onclick = () => host.drive();
    this.root.append(this.list, this.driveButton);
    parent.append(this.root);
  }
  get open(): boolean { return !this.root.hidden; }

  show(open: boolean): void {
    if (open && !this.built) this.build();
    this.root.hidden = !open;
    this.row = -1;
    if (open) { this.list.scrollTop = 0; this.refresh(); }
  }

  private addRow(icon: string, tiles: { key: string; name: string; live: boolean; run: () => void; on?: () => boolean; html?: string }[]): Row {
    const el = document.createElement('div');
    el.className = 'row';
    el.innerHTML = `<i>${icon}</i>`;
    const strip = document.createElement('div');
    strip.className = 'strip';
    el.append(strip);
    const row: Row = { el, index: 0, tiles: [] };
    const at = this.rows.length;
    tiles.forEach((t, i) => {
      const b = document.createElement('button');
      b.tabIndex = -1;
      b.title = t.name;
      b.setAttribute('aria-label', t.name);
      b.innerHTML = t.html ?? ICONS[t.key] ?? '';
      b.onclick = () => { this.row = at; row.index = i; t.run(); this.refresh(); };
      strip.append(b);
      row.tiles.push({ el: b, live: t.live, run: t.run, ...(t.on ? { on: t.on } : {}) });
    });
    this.rows.push(row);
    this.list.append(el);
    return row;
  }

  private build(): void {
    this.built = true;
    let pics = new Map<string, string>();
    try { pics = takePictures(); } catch (e) { console.warn('No garage pictures.', e); }
    const { host } = this;
    this.addRow('🗺️', (['stadium', 'stunt'] as const).map((id) => ({
      key: `level:${id}`, name: NAMES[id]!, live: false, html: `<span class="big">${ICONS[`level:${id}`]}</span><small>${NAMES[id]}</small>`,
      run: () => host.setLevel(id), on: () => host.level() === id,
    })));
    for (const { key, icon } of ROWS) {
      this.addRow(icon, OPTIONS[key].map((value) => {
        const id = `${key}:${value}`, pic = pics.get(id);
        const html = key === 'paint' ? `<span class="swatch" style="background:#${PAINTS[value as Loadout['paint']].color.toString(16).padStart(6, '0')}"></span>`
          : pic ? `<img alt="" src="${pic}">` : `<span class="big">${ICONS[id] ?? '❔'}</span>`;
        return {
          key: id, name: NAMES[value] ?? value, live: true, html, on: () => host.loadout()[key] === value,
          run: () => { if (host.loadout()[key] !== value) host.setLoadout({ ...host.loadout(), [key]: value }); if (key === 'horn') host.testHorn(); },
        };
      }));
    }
    this.addRow('🧰', host.actions.map((a) => ({ key: '', name: a.label(), live: false, run: a.run, html: '<span class="big"></span><small></small>' })));
  }

  refresh(): void {
    this.driveButton.classList.toggle('on', this.row === -1);
    this.rows.forEach((row, r) => {
      const chosen = row.tiles.findIndex((t) => t.on?.());
      if (chosen >= 0 && r !== this.row) row.index = chosen;
      row.el.classList.toggle('here', r === this.row);
      row.tiles.forEach((t, i) => {
        t.el.classList.toggle('chosen', i === chosen);
        t.el.classList.toggle('on', r === this.row && i === row.index);
      });
      if (r === this.rows.length - 1) this.host.actions.forEach((a, i) => {
        const el = row.tiles[i]!.el;
        el.querySelector('.big')!.textContent = a.icon();
        el.querySelector('small')!.textContent = a.label();
      });
    });
    const here = this.rows[this.row];
    here?.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    here?.tiles[here.index]?.el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }

  press(p: MenuPress): void {
    const row = this.rows[this.row];
    if (p === 'up') this.row = Math.max(-1, this.row - 1);
    if (p === 'down') this.row = Math.min(this.rows.length - 1, this.row + 1);
    if (row && (p === 'left' || p === 'right')) {
      const n = row.tiles.length;
      row.index = (row.index + (p === 'left' ? n - 1 : 1)) % n;
      const t = row.tiles[row.index]!;
      if (t.live) t.run();
    }
    if (p === 'accept') {
      const t = row?.tiles[row.index];
      if (t && !t.live) t.run(); else this.host.drive();
    }
    this.refresh();
  }
}

/** "Press the button for GO": one big question at a time, for pads the browser does not know. */
export class RemapUi {
  readonly root = document.createElement('div');
  constructor(parent: HTMLElement) {
    this.root.id = 'remap';
    this.root.hidden = true;
    parent.append(this.root);
  }
  ask(label: string, step: number, total: number): void {
    this.root.hidden = false;
    this.root.innerHTML = `<div class="q">🎮 Press the button for</div><div class="what">${label}</div><div class="dots">${'●'.repeat(step)}${'○'.repeat(total - step)}</div><small>Escape cancels</small>`;
  }
  close(): void { this.root.hidden = true; }
  get open(): boolean { return !this.root.hidden; }
}
