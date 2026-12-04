import { AVATARS, type Snapshot, type User } from '../../shared/types';
import { element, formatTime } from './format';

export const ui = {
  button: element('btn', HTMLButtonElement),
  joinDialog: element('joinDialog', HTMLDialogElement),
  form: element('userForm', HTMLFormElement),
  username: element('username', HTMLInputElement),
  joinError: element('joinError', HTMLParagraphElement),
  avatarReveal: element('avatarReveal', HTMLDivElement),
  avatarRevealEmoji: element('avatarRevealEmoji', HTMLSpanElement),
  avatarRevealText: element('avatarRevealText', HTMLParagraphElement),
  profileOpen: element('identity', HTMLButtonElement),
  profilePanel: element('profilePanel', HTMLElement),
  profileError: element('profileError', HTMLParagraphElement),
  time: element('time', HTMLDivElement),
};

export function message(text: string, error = false): void {
  const target = element('message', HTMLParagraphElement);
  target.textContent = text;
  target.dataset.error = String(error);
}

export function renderIdentity(user: User | null): void {
  if (user && ui.joinDialog.open) ui.joinDialog.close();
  else if (!user && !ui.joinDialog.open) ui.joinDialog.showModal();
  ui.profileOpen.hidden = user === null;
  element('identityAvatar', HTMLSpanElement).textContent = user ? AVATARS[user.avatar].emoji : '';
  ui.profileOpen.setAttribute('aria-label', user ? `View profile for ${user.username}` : 'View profile');
  ui.profileOpen.title = user ? `View profile for ${user.username}` : 'View profile';
}

export function renderProfile(user: User): void {
  const avatar = AVATARS[user.avatar];
  element('profileAvatar', HTMLSpanElement).textContent = avatar.emoji;
  element('profileTitle', HTMLHeadingElement).textContent = user.username;
  element('profileCreature', HTMLParagraphElement).textContent = avatar.name;
  element('profileClicks', HTMLElement).textContent = String(user.numberOfClicks);
  element('profileTotal', HTMLElement).textContent = formatTime(user.totalTimeClaimed);
  element('profileAverage', HTMLElement).textContent = user.numberOfClicks
    ? formatTime(user.totalTimeClaimed / user.numberOfClicks) : '--:--:--.--';
}

export function renderConnection(online: boolean, user: User | null, pending: boolean, claimed: boolean): void {
  element('connection', HTMLDivElement).textContent = online ? 'Live' : 'Reconnecting...';
  ui.button.disabled = !online || !user || pending || claimed;
}

export function renderSnapshot(snapshot: Snapshot): void {
  const claimed = snapshot.claim !== null;
  document.body.dataset.state = claimed ? 'claimed' : 'unclaimed';
  ui.button.classList.toggle('is-down', claimed);
  ui.button.setAttribute('aria-pressed', String(claimed));
  ui.time.classList.toggle('is-frozen', !claimed);
  const claimAvatar = element('claimAvatar', HTMLSpanElement);
  claimAvatar.hidden = !snapshot.claim;
  claimAvatar.textContent = snapshot.claim ? AVATARS[snapshot.claim.avatar].emoji : '';
  element('label', HTMLSpanElement).textContent = snapshot.claim
    ? `${snapshot.claim.username} has it — gull's turf!`
    : 'UNCLAIMED';
  element('owner', HTMLParagraphElement).textContent = snapshot.claim
    ? `Claimed by ${snapshot.claim.username} - wait for the seagull.` : 'No current claimer';
  element('lastVal', HTMLDivElement).textContent = snapshot.lastTimeClaimed === null ? '--:--:--.--' : formatTime(snapshot.lastTimeClaimed);
  element('longestVal', HTMLDivElement).textContent = snapshot.longestTimeClaimed === null ? '--:--:--.--' : formatTime(snapshot.longestTimeClaimed);
  const rows = snapshot.leaderboard.map(entry => {
    const row = document.createElement('tr');
    for (const text of [`${AVATARS[entry.avatar].emoji} ${entry.username}`, String(entry.numberOfClicks), formatTime(entry.totalTimeClaimed)]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    return row;
  });
  element('leaderboard', HTMLTableSectionElement).replaceChildren(...rows);
}
