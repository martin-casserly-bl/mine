import type { Claim } from '../../shared/types';
import { element } from './format';

interface Position { x: number; y: number; dir: number; rot: number }
export type Theme = 'win95' | '8bit' | 'neon' | 'paper';
type Behavior = 'dive' | 'hover' | 'snatch';
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const randomDelay = () => 2500 + Math.random() * 7500;
const transform = (p: Position) =>
  `translate(${p.x - (70 + 60 * p.dir)}px, ${p.y - 43}px) rotate(${p.rot * p.dir}deg) scaleX(${p.dir})`;

const pixelColors: Record<string, string> = { W: '#FFF1E8', S: '#C2C3C7', G: '#83769C', K: '#000000', O: '#FFA300' };
const pixelBody: Record<number, string> = {
  6: '.....................WWW.....',
  7: '....................WWWWW...',
  8: '....................WWWKWOO.',
  9: '...................WWWWWW...',
  10: '............WWWWWWWWWWWW....',
  11: '....WWWWWWWWWWWWWWWWWWW.....',
  12: '..WWWWWWWWWWWWWWWWWWW.......',
  13: '....WWWWWWWWWWWWWSSS........',
  14: '.....SSSSSSSSSSSSS..........',
};
const pixelWingUp: Record<number, string> = {
  1: '.KK.........................',
  2: '..KGGG......................',
  3: '....GGGGG...................',
  4: '......GGGGG.................',
  5: '........GGGGG...............',
  6: '.........GGGGG..............',
  7: '..........GGGGG.............',
  8: '...........GGGGG............',
  9: '............GGGGG...........',
};
const pixelWingDown: Record<number, string> = {
  11: '........GGGGGGG.............',
  12: '.....GGGGGGGGG..............',
  13: '...GGGGGGGGG................',
  14: '.GGGGGGGG...................',
  15: 'KKK.........................',
};
const paperArtwork = `
  <path class="body" d="M7 37 L36 48 L65 37 L101 36 L130 43 L102 52 L76 63 L39 59 Z"/>
  <path class="paper-crease" d="M7 37 L39 59 L65 37 M39 59 L76 63 L101 36"/>
  <g class="wing far"><path class="top" d="M62 47 L31 10 L12 6 L38 43 Z"/></g>
  <g class="wing near"><path class="top" d="M62 47 L30 5 L20 27 L40 54 Z"/>
    <path class="paper-crease" d="M30 5 L40 54 L20 27"/></g>
  <g id="head">
    <path class="body" d="M88 37 L103 27 L116 38 L130 43 L113 48 L101 52 Z"/>
    <path class="paper-crease" d="M103 27 L101 52 L116 38"/>
    <circle cx="107" cy="37" r="1.8" fill="#584936"/>
  </g>`;

function pixelRects(rows: Record<number, string>, include = (_x: number, _y: number) => true): string {
  let markup = '';
  for (const [row, line] of Object.entries(rows)) {
    let x = 0;
    while (x < line.length) {
      const color = line[x];
      if (color === '.' || !include(x, Number(row))) { x++; continue; }
      let end = x;
      while (end + 1 < line.length && line[end + 1] === color && include(end + 1, Number(row))) end++;
      markup += `<rect x="${x}" y="${row}" width="${end - x + 1}" height="1" fill="${pixelColors[color]}"/>`;
      x = end + 1;
    }
  }
  return markup;
}

export function createSeagull(cancel: (claimId: string) => Promise<boolean>, onMine: () => void, onShot: () => void, report: (error: unknown) => void) {
  const gull = element('gull', HTMLDivElement);
  const button = element('btn', HTMLButtonElement);
  const bubble = element('bubble', HTMLDivElement);
  const svg = gull.querySelector('svg');
  if (!svg) throw new Error('Missing seagull artwork.');
  const sky = gull.parentElement;
  if (!sky) throw new Error('Missing seagull animation layer.');
  const originalArtwork = svg.innerHTML;
  const params = new URLSearchParams(location.search);
  let position: Position = { x: -300, y: -300, dir: 1, rot: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let currentId: string | null = null;
  let busy = false;
  let bubbleTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let activeAnimation: Animation | undefined;
  let activeId: string | null = null;
  let activeGeneration = 0;
  let canShoot = false;
  let shooting = false;
  let shotFlight: Promise<void> | null = null;
  let currentTheme: Theme = 'win95';

  const place = (next: Position) => { position = next; gull.style.transform = transform(next); };
  const setTheme = (theme: Theme) => {
    currentTheme = theme;
    if (theme === '8bit') {
      svg.setAttribute('viewBox', '0 0 28 18');
      svg.innerHTML = `<g>${pixelRects(pixelBody, (x, y) => !(x >= 19 && y <= 9))}</g>` +
        `<g class="wd">${pixelRects(pixelWingDown)}</g>` +
        `<g class="wu">${pixelRects(pixelWingUp)}</g>` +
        `<g id="head">${pixelRects(pixelBody, (x, y) => x >= 19 && y <= 9)}</g>`;
    } else {
      svg.setAttribute('viewBox', '0 0 140 90');
      svg.innerHTML = theme === 'paper' ? paperArtwork : originalArtwork;
    }
  };
  setTheme(document.body.dataset.theme === '8bit' ? '8bit' : 'win95');
  const fly = async (next: Position, ms: number, easing = 'ease-in-out') => {
    if (shooting) return;
    const previous = position;
    place(next);
    const animation = gull.animate([{ transform: transform(previous) }, { transform: transform(next) }], {
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : ms, easing,
    });
    activeAnimation = animation;
    try { await animation.finished; }
    finally { if (activeAnimation === animation) activeAnimation = undefined; }
  };
  const shoot = () => {
    if (!currentId || activeId !== currentId || activeGeneration !== generation || !busy || !canShoot || shooting || gull.style.display === 'none') return;
    canShoot = false;
    shooting = true;
    gull.classList.remove('is-shootable');
    activeAnimation?.pause();
    const frozenTransform = getComputedStyle(gull).transform;
    activeAnimation?.cancel();
    gull.style.transform = frozenTransform;
    onShot();

    const theme = currentTheme;
    const bounds = gull.getBoundingClientRect();
    const effect = document.createElement('div');
    effect.className = `shot-effect shot-effect--${theme}`;
    effect.setAttribute('aria-hidden', 'true');
    effect.style.left = `${bounds.left + bounds.width / 2}px`;
    effect.style.top = `${bounds.top + bounds.height / 2}px`;
    if (theme === 'paper') {
      for (const half of ['left', 'right']) {
        const piece = svg.cloneNode(true);
        if (!(piece instanceof SVGElement)) throw new Error('Invalid seagull artwork.');
        piece.removeAttribute('id');
        piece.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        piece.classList.add('shot-paper-piece', `shot-paper-piece--${half}`);
        effect.append(piece);
      }
      effect.insertAdjacentHTML('beforeend', '<i class="shot-paper-scrap"></i><i class="shot-paper-scrap"></i><i class="shot-paper-scrap"></i>');
    } else if (theme === '8bit') {
      effect.innerHTML = '<div class="shot-pixel-burst"></div><i></i><i></i><i></i><i></i><i></i><i></i>';
    } else if (theme === 'neon') {
      effect.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
    } else {
      effect.innerHTML = '<div class="shot-win-window"><div class="shot-win-title">GULL.EXE <span>×</span></div><div class="shot-win-message"><b>!</b><span>Not responding</span></div></div>';
    }
    gull.classList.add(theme === 'neon' ? 'is-dissolving' : 'is-shot-hidden');
    sky.append(effect);
    shotFlight = (async () => {
      try {
        await wait(matchMedia('(prefers-reduced-motion: reduce)').matches ? 120 : 1000);
      } finally {
        effect.remove();
        gull.classList.remove('is-shot-hidden', 'is-dissolving');
      }
    })();
  };
  const peck = async (id: string) => {
    if (id !== currentId || shooting) return;
    const head = document.getElementById('head');
    head?.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(34deg)' }, { transform: 'rotate(0deg)' }], { duration: 216 });
    await wait(90);
    if (id !== currentId || shooting || !canShoot) return;
    canShoot = false;
    gull.classList.remove('is-shootable');
    if (!await cancel(id)) return;
    bubble.style.left = `${Math.min(innerWidth - 50, Math.max(50, position.x - position.dir * 55))}px`;
    bubble.style.top = `${position.y - 46}px`;
    bubble.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('show'), 1300);
    onMine();
  };
  const run = async (id: string, scheduledGeneration: number): Promise<void> => {
    if (id !== currentId || scheduledGeneration !== generation) return;
    if (busy) { timer = setTimeout(() => { void run(id, scheduledGeneration); }, 300); return; }
    busy = true;
    activeId = id;
    activeGeneration = scheduledGeneration;
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + 6;
    const requested = params.get('behavior');
    const names: Behavior[] = ['dive', 'hover', 'snatch'];
    const behavior = names.find(name => name === requested) ?? names[Math.floor(Math.random() * names.length)];
    gull.style.display = 'block';
    canShoot = true;
    gull.classList.add('is-shootable');
    try {
      if (behavior === 'dive') {
        place({ x: innerWidth + 220, y: y - 320, dir: -1, rot: 18 });
        await fly({ x: x + 150, y: y - 135, dir: -1, rot: 20 }, 900);
      } else {
        place({ x: -260, y: y - 260, dir: 1, rot: 24 });
        if (behavior === 'hover') {
          await fly({ x: x - 40, y: y - 120, dir: 1, rot: 0 }, 1100);
          await fly({ x: x - 28, y: y - 132, dir: 1, rot: -3 }, 360);
          await fly({ x: x - 36, y: y - 112, dir: 1, rot: 2 }, 360);
          await wait(600);
        }
        await fly({ x: x + 150, y: y - 135, dir: 1, rot: -16 }, behavior === 'hover' ? 1000 : 900);
      }
      const orbit: Position[] = [
        { x, y: y - 260, dir: -1, rot: 14 },
        { x: x - 150, y: y - 135, dir: -1, rot: 20 },
        { x, y: y - 10, dir: 1, rot: -14 },
        { x: x + 150, y: y - 135, dir: 1, rot: -20 },
      ];
      for (const point of orbit) await fly(point, 650);
      await fly({ x, y: y - 8, dir: 1, rot: 26 }, 850);
      await peck(id);
      await fly({ x: innerWidth + 260, y: y - 280, dir: 1, rot: -16 }, 1100, 'ease-in');
    } catch (error) {
      if (!shooting) report(error);
      if (!shooting && id === currentId && scheduledGeneration === generation) {
        timer = setTimeout(() => { void run(id, scheduledGeneration); }, 3000);
      }
    } finally {
      if (shotFlight) {
        try { await shotFlight; }
        catch (error) { report(error); }
      }
      const wasShot = shooting;
      gull.style.display = 'none';
      gull.classList.remove('is-shootable');
      busy = false;
      canShoot = false;
      shooting = false;
      shotFlight = null;
      activeId = null;
      if (wasShot && id === currentId && scheduledGeneration === generation) {
        timer = setTimeout(() => { void run(id, scheduledGeneration); }, randomDelay());
      }
    }
  };
  gull.addEventListener('click', shoot);
  return {
    setTheme,
    update(claim: Claim | null, userId: string | undefined, serverTime: number) {
      const id = claim?.userId === userId ? claim?.id ?? null : null;
      if (id === currentId) return;
      currentId = id;
      generation++;
      clearTimeout(timer);
      if (!id || !claim) return;
      const input = Number(params.get('delay') ?? NaN);
      const delay = Number.isFinite(input) && input >= 0 ? input : randomDelay();
      const scheduledGeneration = generation;
      timer = setTimeout(() => { void run(id, scheduledGeneration); }, Math.max(0, delay - (serverTime - claim.startedAt)));
    },
  };
}
