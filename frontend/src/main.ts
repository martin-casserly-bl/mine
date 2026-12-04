import { AVATAR_IDS, AVATARS, type Snapshot, type User } from '../../shared/types';
import { request, RequestError } from './api';
import { createAudio } from './audio';
import { element, formatTime } from './format';
import { createSeagull, type Theme } from './seagull';
import { message, renderConnection, renderIdentity, renderProfile, renderSnapshot, ui } from './view';

let user: User | null = null;
let snapshot: Snapshot | null = null;
let receivedAt = performance.now();
let online = false;
let pending = false;
let joining = false;
let profileRequest = 0;
const audio = createAudio();
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const report = (error: unknown) => message(error instanceof Error ? error.message : 'An unexpected error occurred.', true);
const connection = () => renderConnection(online, user, pending, snapshot?.claim !== null && snapshot?.claim !== undefined);
const gull = createSeagull(async seagullId => {
  audio.unlock();
  try {
    apply(await request<Snapshot>('/seagull/shoot', { seagullId }));
  } catch (error) {
    if (error instanceof RequestError && error.status === 409) {
      apply(await request<Snapshot>('/state'));
      message(error.message, true);
      return;
    }
    if (error instanceof RequestError && error.status === 401) {
      user = null;
      syncGullIdentity();
      setProfileVisible(false);
      renderIdentity(null);
      ui.joinError.textContent = error.message;
      connection();
    }
    throw error;
  }
}, () => { void audio.mine(); }, () => audio.shot(), report);

function isTheme(value: string | null | undefined): value is Theme {
  return value === 'win95' || value === '8bit' || value === 'neon' || value === 'paper' || value === 'bjorn-lunden';
}

const themeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]'));
function selectTheme(theme: Theme, save = true): void {
  document.body.dataset.theme = theme;
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
  }
  gull.setTheme(theme);
  if (save) {
    try { localStorage.setItem('unclaimed.theme', theme); }
    catch { console.warn('Theme preference could not be saved.'); }
  }
}

let savedTheme: string | null = null;
try { savedTheme = localStorage.getItem('unclaimed.theme'); }
catch { console.warn('Theme preference storage is unavailable.'); }
selectTheme(isTheme(savedTheme) ? savedTheme : 'win95', false);
for (const button of themeButtons) {
  button.addEventListener('click', () => {
    const theme = button.dataset.themeChoice;
    if (isTheme(theme)) selectTheme(theme);
  });
}

function apply(next: Snapshot): void {
  if (snapshot && (next.revision < snapshot.revision || (next.revision === snapshot.revision && next.serverTime < snapshot.serverTime))) return;
  const changed = snapshot?.revision !== next.revision;
  snapshot = next;
  receivedAt = performance.now();
  renderSnapshot(next);
  gull.update(next, isClaimOwner(next));
  connection();
  if (changed && !ui.profilePanel.hidden) void refreshProfile();
}

function isClaimOwner(state: Snapshot): boolean {
  return user !== null && state.claim?.userId === user.id;
}

function syncGullIdentity(): void {
  if (snapshot) {
    gull.update({ ...snapshot, serverTime: snapshot.serverTime + performance.now() - receivedAt }, isClaimOwner(snapshot));
  }
}

function setProfileVisible(visible: boolean): void {
  ui.profilePanel.hidden = !visible;
  ui.profileOpen.setAttribute('aria-expanded', String(visible));
  if (!visible) profileRequest++;
}

async function refreshProfile(): Promise<void> {
  const currentRequest = ++profileRequest;
  try {
    const result = await request<{ user: User | null }>('/me');
    if (currentRequest !== profileRequest || ui.profilePanel.hidden) return;
    user = result.user;
    if (!user) {
      syncGullIdentity();
      setProfileVisible(false);
      renderIdentity(null);
      ui.joinError.textContent = 'Your session has expired. Choose a username to join.';
      connection();
      return;
    }
    ui.profileError.textContent = '';
    renderIdentity(user);
    renderProfile(user);
  } catch (error) {
    if (currentRequest !== profileRequest || ui.profilePanel.hidden) return;
    ui.profileError.textContent = error instanceof Error ? error.message : 'Could not refresh your profile.';
  }
}

ui.profileOpen.addEventListener('click', () => {
  if (!user) return;
  if (!ui.profilePanel.hidden) {
    setProfileVisible(false);
    return;
  }
  renderProfile(user);
  ui.profileError.textContent = '';
  setProfileVisible(true);
  void refreshProfile();
});

ui.joinDialog.addEventListener('cancel', event => event.preventDefault());

ui.form.addEventListener('submit', event => {
  event.preventDefault();
  const submit = ui.form.querySelector('button');
  if (joining) return;
  joining = true;
  ui.joinError.textContent = '';
  if (submit) submit.disabled = true;
  ui.form.hidden = true;
  ui.avatarReveal.hidden = false;
  ui.avatarRevealText.textContent = 'Choosing your sea creature...';
  let avatarStep = 0;
  const showNextAvatar = () => {
    const avatar = AVATAR_IDS[avatarStep % AVATAR_IDS.length];
    ui.avatarRevealEmoji.textContent = AVATARS[avatar].emoji;
    avatarStep++;
  };
  showNextAvatar();
  ui.avatarRevealEmoji.classList.add('is-shuffling');
  const animationStarted = performance.now();
  const animationTimer = setInterval(showNextAvatar, 70);
  void request<{ user: User }>('/users', { username: ui.username.value }).then(async result => {
    await wait(Math.max(0, 840 - (performance.now() - animationStarted)));
    clearInterval(animationTimer);
    ui.avatarRevealEmoji.classList.remove('is-shuffling');
    ui.avatarRevealEmoji.classList.add('is-revealed');
    const avatar = AVATARS[result.user.avatar];
    ui.avatarRevealEmoji.textContent = avatar.emoji;
    ui.avatarRevealText.textContent = `Welcome, ${result.user.username} the ${avatar.name}!`;
    await wait(700);
    ui.avatarReveal.hidden = true;
    ui.avatarRevealEmoji.classList.remove('is-revealed');
    ui.avatarRevealText.textContent = '';
    ui.form.hidden = false;
    user = result.user;
    renderIdentity(user);
    connection();
    syncGullIdentity();
    message('Click the button to claim it.');
  }).catch((error: unknown) => {
    clearInterval(animationTimer);
    ui.avatarRevealEmoji.classList.remove('is-shuffling', 'is-revealed');
    ui.avatarReveal.hidden = true;
    ui.avatarRevealText.textContent = '';
    ui.form.hidden = false;
    ui.joinError.textContent = error instanceof Error ? error.message : 'An unexpected error occurred.';
  }).finally(() => { joining = false; if (submit) submit.disabled = false; });
});

ui.button.addEventListener('click', () => {
  if (pending || !online || !user || snapshot?.claim) return;
  audio.unlock();
  pending = true;
  connection();
  void request<Snapshot>('/claims', {}).then(next => {
    apply(next);
    message('The seagull is watching...');
  }).catch(error => {
    if (error instanceof RequestError && error.status === 401) {
      user = null;
      syncGullIdentity();
      setProfileVisible(false);
      renderIdentity(null);
      element('joinError', HTMLParagraphElement).textContent = error.message;
    }
    report(error);
  }).finally(() => { pending = false; connection(); });
});

function tick(): void {
  const elapsed = snapshot?.claim ? snapshot.serverTime - snapshot.claim.startedAt + performance.now() - receivedAt : snapshot?.lastTimeClaimed ?? 0;
  ui.time.textContent = formatTime(elapsed);
  requestAnimationFrame(tick);
}

async function start(): Promise<void> {
  try {
    ({ user } = await request<{ user: User | null }>('/me'));
    renderIdentity(user);
    const events = new EventSource('/api/events');
    events.onmessage = event => {
      try {
        apply(JSON.parse(event.data) as Snapshot);
        if (!online) message(user ? 'Click the button to claim it.' : 'Choose a username to join.');
        online = true;
        connection();
      } catch (error) { report(error); }
    };
    events.onerror = () => {
      online = false;
      connection();
      message('Connection lost. Reconnecting automatically...', true);
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void request<Snapshot>('/state').then(apply).catch(report);
    });
  } catch (error) {
    report(error);
    setTimeout(() => { void start(); }, 3000);
  }
}

const clock = element('clock', HTMLSpanElement);
const tickClock = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
tickClock();
setInterval(tickClock, 10000);
tick();
void start();
