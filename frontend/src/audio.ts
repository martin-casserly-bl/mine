import { element } from './format';

export function createAudio() {
  const button = element('mute', HTMLButtonElement);
  const sound = new Audio('/Mine.m4a');
  let muted = false;
  try { muted = localStorage.getItem('unclaimed.muted') === '1'; }
  catch { console.warn('Mute preference storage is unavailable.'); }
  const sync = () => {
    button.setAttribute('aria-pressed', String(muted));
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    sound.muted = muted;
  };
  const toggle = () => {
    muted = !muted;
    sync();
    try { localStorage.setItem('unclaimed.muted', muted ? '1' : '0'); }
    catch { console.warn('Mute preference could not be saved.'); }
  };
  button.addEventListener('click', toggle);
  window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey) toggle();
  });
  sync();
  return {
    unlock: () => { sound.load(); },
    mine: async () => {
      if (muted) return;
      sound.currentTime = 0;
      try { await sound.play(); }
      catch { console.warn('Seagull audio could not play; browser autoplay rules may require a click.'); }
    },
  };
}
