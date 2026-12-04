import { SEAGULL_SHOT_MS, SEAGULL_TIMINGS, type Seagull, type Snapshot } from '../../shared/types';
import { element } from './format';

interface Position { x: number; y: number; dir: number; rot: number }
export type Theme = 'win95' | '8bit' | 'neon' | 'paper' | 'bjorn-lunden';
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

export function createSeagull(shoot: (seagullId: string) => Promise<void>, onMine: () => void, onShot: () => void, report: (error: unknown) => void) {
  const gull = element('gull', HTMLDivElement);
  const button = element('btn', HTMLButtonElement);
  const bubble = element('bubble', HTMLDivElement);
  const svg = gull.querySelector('svg');
  if (!svg) throw new Error('Missing seagull artwork.');
  const sky = gull.parentElement;
  if (!sky) throw new Error('Missing seagull animation layer.');
  const originalArtwork = svg.innerHTML;
  let state: Snapshot | null = null;
  let receivedAt = performance.now();
  let allowedToShoot = false;
  let pending = false;
  let bubbleTimer: ReturnType<typeof setTimeout> | undefined;
  let currentTheme: Theme = 'win95';
  let lastShotId: string | null = null;
  let effect: HTMLElement | null = null;
  let exit: { position: Position; startedAt: number } | null = null;

  const place = (next: Position) => { gull.style.transform = transform(next); };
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
  const positionAt = (bird: Seagull, time: number): Position => {
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + 6;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return { x, y: y - 100, dir: 1, rot: 0 };
    }
    let position: Position = bird.behavior === 'dive'
      ? { x: innerWidth + 220, y: y - 320, dir: -1, rot: 18 }
      : { x: -260, y: y - 260, dir: 1, rot: 24 };
    const steps: Array<{ position: Position; duration: number }> = [];
    if (bird.behavior === 'hover') {
      steps.push(
        { position: { x: x - 40, y: y - 120, dir: 1, rot: 0 }, duration: SEAGULL_TIMINGS.hoverApproach },
        { position: { x: x - 28, y: y - 132, dir: 1, rot: -3 }, duration: SEAGULL_TIMINGS.hoverMove },
        { position: { x: x - 36, y: y - 112, dir: 1, rot: 2 }, duration: SEAGULL_TIMINGS.hoverMove },
        { position: { x: x - 36, y: y - 112, dir: 1, rot: 2 }, duration: SEAGULL_TIMINGS.hoverPause },
      );
    }
    steps.push(
      { position: { x: x + 150, y: y - 135, dir: bird.behavior === 'dive' ? -1 : 1, rot: bird.behavior === 'dive' ? 20 : -16 }, duration: bird.behavior === 'hover' ? SEAGULL_TIMINGS.hoverExit : SEAGULL_TIMINGS.approach },
      { position: { x, y: y - 260, dir: -1, rot: 14 }, duration: SEAGULL_TIMINGS.orbit },
      { position: { x: x - 150, y: y - 135, dir: -1, rot: 20 }, duration: SEAGULL_TIMINGS.orbit },
      { position: { x, y: y - 10, dir: 1, rot: -14 }, duration: SEAGULL_TIMINGS.orbit },
      { position: { x: x + 150, y: y - 135, dir: 1, rot: -20 }, duration: SEAGULL_TIMINGS.orbit },
      { position: { x, y: y - 8, dir: 1, rot: 26 }, duration: SEAGULL_TIMINGS.descent },
    );
    let elapsed = Math.max(0, time - bird.startsAt);
    for (const step of steps) {
      if (elapsed < step.duration) {
        const t = elapsed / step.duration;
        const eased = t * t * (3 - 2 * t);
        return {
          x: position.x + (step.position.x - position.x) * eased,
          y: position.y + (step.position.y - position.y) * eased,
          dir: step.position.dir,
          rot: position.rot + (step.position.rot - position.rot) * eased,
        };
      }
      elapsed -= step.duration;
      position = step.position;
    }
    return position;
  };
  const clearEffect = () => {
    if (!effect) return;
    effect.remove();
    effect = null;
    gull.classList.remove('is-shot-hidden', 'is-dissolving');
  };
  const showShot = (bird: Seagull, age: number) => {
    clearEffect();
    place(positionAt(bird, bird.shotAt ?? bird.startsAt));
    const theme = currentTheme;
    const bounds = gull.getBoundingClientRect();
    effect = document.createElement('div');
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
    } else if (theme === 'bjorn-lunden') {
      effect.innerHTML = '<div class="shot-bl-badge">✓</div><i></i><i></i><i></i><i></i>';
    } else {
      effect.innerHTML = '<div class="shot-win-window"><div class="shot-win-title">GULL.EXE <span>×</span></div><div class="shot-win-message"><b>!</b><span>Not responding</span></div></div>';
    }
    gull.classList.add(theme === 'neon' ? 'is-dissolving' : 'is-shot-hidden');
    sky.append(effect);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const animation of [...effect.getAnimations({ subtree: true }), ...svg.getAnimations()]) {
        animation.currentTime = age;
      }
    }
    onShot();
  };
  const render = () => {
    const now = state ? state.serverTime + performance.now() - receivedAt : 0;
    const bird = state?.seagull;
    if (bird && now >= bird.startsAt && (bird.shotAt !== null || now < bird.pecksAt)) {
      gull.style.display = 'block';
      const age = bird.shotAt === null ? 0 : now - bird.shotAt;
      if (bird.shotAt === null) {
        clearEffect();
        place(positionAt(bird, now));
      } else if (age < (matchMedia('(prefers-reduced-motion: reduce)').matches ? 120 : SEAGULL_SHOT_MS)) {
        if (lastShotId !== bird.id) {
          lastShotId = bird.id;
          showShot(bird, Math.max(0, age));
        }
      } else {
        clearEffect();
        gull.style.display = 'none';
      }
      gull.classList.toggle('is-shootable', bird.shotAt === null && now < bird.pecksAt && allowedToShoot && !pending);
    } else {
      clearEffect();
      gull.classList.remove('is-shootable');
      if (exit && !state?.claim) {
        const progress = (performance.now() - exit.startedAt) / 1100;
        if (progress < 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          gull.style.display = 'block';
          place({ ...exit.position, x: exit.position.x + (innerWidth + 260 - exit.position.x) * progress,
            y: exit.position.y - 280 * progress, rot: -16, dir: 1 });
        } else { exit = null; gull.style.display = 'none'; }
      } else gull.style.display = 'none';
    }
    requestAnimationFrame(render);
  };
  gull.addEventListener('click', () => {
    const bird = state?.seagull;
    const now = state ? state.serverTime + performance.now() - receivedAt : 0;
    if (!bird || !allowedToShoot || pending || bird.shotAt !== null || now < bird.startsAt || now >= bird.pecksAt) return;
    pending = true;
    void shoot(bird.id).catch(report).finally(() => { pending = false; });
  });
  requestAnimationFrame(render);
  return {
    setTheme,
    update(next: Snapshot, canShoot: boolean) {
      const previous = state;
      if (previous?.claim && previous.seagull && !next.claim && previous.seagull.shotAt === null &&
          next.serverTime >= previous.seagull.pecksAt) {
        const position = positionAt(previous.seagull, previous.seagull.pecksAt);
        exit = { position, startedAt: performance.now() };
        bubble.style.left = `${Math.min(innerWidth - 50, Math.max(50, position.x - 55))}px`;
        bubble.style.top = `${position.y - 46}px`;
        bubble.classList.add('show');
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => bubble.classList.remove('show'), 1300);
        onMine();
      } else if (next.claim && next.claim.id !== previous?.claim?.id) {
        exit = null;
      }
      if (next.seagull?.id !== previous?.seagull?.id) clearEffect();
      state = next;
      allowedToShoot = canShoot;
      receivedAt = performance.now();
    },
  };
}
