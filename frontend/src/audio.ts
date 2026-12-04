import { element } from './format';

export function createAudio() {
  const button = element('mute', HTMLButtonElement);
  const sound = new Audio('/Mine.m4a');
  sound.preload = 'auto';
  sound.load();
  let context: AudioContext | undefined;
  let muted = false;
  const getContext = () => {
    if (!context || context.state === 'closed') context = new AudioContext();
    return context;
  };
  const playShot = (audioContext: AudioContext) => {
    const now = audioContext.currentTime;
    const length = Math.floor(audioContext.sampleRate * 0.32);
    const buffer = audioContext.createBuffer(1, length, audioContext.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * Math.exp(-i / audioContext.sampleRate * 16);

    const noise = audioContext.createBufferSource();
    noise.buffer = buffer;
    const filter = audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2400;
    const noiseVolume = audioContext.createGain();
    noiseVolume.gain.setValueAtTime(0.9, now);
    noiseVolume.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    noise.connect(filter).connect(noiseVolume).connect(audioContext.destination);
    noise.start(now);
    noise.stop(now + 0.33);

    const boom = audioContext.createOscillator();
    boom.type = 'sawtooth';
    boom.frequency.setValueAtTime(95, now);
    boom.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    const boomVolume = audioContext.createGain();
    boomVolume.gain.setValueAtTime(0.5, now);
    boomVolume.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    boom.connect(boomVolume).connect(audioContext.destination);
    boom.start(now);
    boom.stop(now + 0.21);
  };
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
    unlock: () => {
      try {
        const audioContext = getContext();
        if (audioContext.state !== 'running') {
          void audioContext.resume().catch(() => console.warn('Gunshot audio could not be unlocked.'));
        }
      } catch {
        console.warn('Gunshot audio could not be unlocked.');
      }
    },
    mine: async () => {
      if (muted) return;
      sound.currentTime = 0;
      try { await sound.play(); }
      catch { console.warn('Seagull audio could not play; browser autoplay rules may require a click.'); }
    },
    shot: () => {
      if (muted) return;
      try {
        const audioContext = getContext();
        if (audioContext.state === 'running') {
          playShot(audioContext);
        } else {
          void audioContext.resume().then(() => {
            if (!muted) playShot(audioContext);
          }).catch(() => console.warn('Gunshot audio could not play.'));
        }
      } catch {
        console.warn('Gunshot audio could not be created.');
      }
    },
  };
}
