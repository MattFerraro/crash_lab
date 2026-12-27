import type { Device } from '../input/input';

const el = <T extends HTMLElement>(html: string): T => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as T;
};

export class Hud {
  readonly root = document.getElementById('hud')!;
  private readonly squeeze = el(`<div class="squeeze">
    <svg viewBox="0 0 150 120" aria-label="Squeeze the right trigger">
      <path d="M20 118V64q0-22 24-22h62q24 0 24 22v54z" fill="#e8edf3"/>
      <circle cx="104" cy="84" r="11" fill="#ff6a13"/><circle cx="48" cy="84" r="15" fill="#54677d"/>
      <g class="trigger"><path d="M78 44V20q0-14 16-14h14q22 0 22 26v14z" fill="#ffd21f" stroke="#0d2440" stroke-width="4"/>
      <text x="103" y="35" font-size="19" font-weight="900" text-anchor="middle" fill="#0d2440">RT</text></g>
    </svg><div data-keys class="key">W</div></div>`);
  private readonly badge = el('<div class="badge"><div class="icon"></div><div class="label"></div></div>');
  private readonly boost = el('<div class="boost"><i></i></div>');
  private readonly score = el('<div class="score" hidden><div>BEST <b></b></div><div>TOTAL <b></b></div></div>');
  private readonly loading = el('<div class="loading" hidden>🚧</div>');
  private readonly debug = el('<pre id="debug" hidden></pre>');
  private queue: [string, string][] = [];
  private busy = 0;
  private shownDevice: Device | null = null;

  constructor() { this.root.append(this.squeeze, this.badge, this.boost, this.score, this.debug, this.loading); }

  /** One at a time. A newer version of a waiting badge replaces it; the backlog stays short. */
  award(icon: string, label: string): void {
    this.queue = [...this.queue.filter(([i]) => i !== icon), [icon, label] as [string, string]].slice(-3);
  }
  update(dt: number, boost: number, device: Device): void {
    (this.boost.firstElementChild as HTMLElement).style.transform = `scaleX(${boost.toFixed(3)})`;
    if (device !== this.shownDevice) {
      this.shownDevice = device;
      (this.squeeze.querySelector('[data-keys]') as HTMLElement).hidden = device !== 'keys';
    }
    this.busy -= dt;
    if (this.busy > 0 || !this.queue.length || dt === 0) return;
    const [icon, label] = this.queue.shift()!;
    this.badge.children[0]!.textContent = icon;
    this.badge.children[1]!.textContent = label;
    this.badge.classList.remove('show');
    void this.badge.offsetWidth; // restart the animation
    this.badge.classList.add('show');
    this.busy = 1.9;
  }
  dismissPrompt(): void { this.squeeze.classList.add('gone'); }
  /** Garage open: the driving furniture gets out of the way. */
  setDriving(on: boolean): void { this.root.classList.toggle('parked', !on); }
  setLoading(on: boolean): void { this.loading.hidden = !on; }
  setScore(points: { best: number; total: number } | null): void {
    this.score.hidden = !points;
    if (!points) return;
    const b = this.score.querySelectorAll('b');
    b[0]!.textContent = String(points.best);
    b[1]!.textContent = String(points.total);
  }
  toggleDebug(): void { this.debug.hidden = !this.debug.hidden; }
  get debugOpen(): boolean { return !this.debug.hidden; }
  setDebug(text: string): void { this.debug.textContent = text; }
}
