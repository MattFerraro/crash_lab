import './ui/style.css';
import { Game } from './game';

try {
  const game = await Game.create(document.querySelector<HTMLCanvasElement>('#view')!);
  game.start();
  if (import.meta.env.DEV) Object.assign(window, { game });
} catch (error) {
  console.error(error);
  const screen = document.createElement('div');
  screen.className = 'fail';
  screen.innerHTML = '<div>The truck would not start.</div><button type="button">Try again</button>';
  screen.querySelector('button')!.onclick = () => location.reload();
  document.body.append(screen);
}
