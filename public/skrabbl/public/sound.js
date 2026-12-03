// Sound effects synthesized with the Web Audio API. No audio files.
const Sound = (() => {
  let ctx = null, muted = false;
  try { muted = localStorage.getItem('muted') === '1'; } catch {}

  // Browsers only allow audio after a user gesture, so create/resume it on one.
  function unlock() {
    try {
      ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {}
  }
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, unlock, { capture: true });

  // one note: frequency, start delay, length, loudness, wave shape, optional pitch slide target
  function note(freq, at, length, volume, wave = 'sine', slideTo) {
    const t = ctx.currentTime + at, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t); osc.stop(t + length + 0.02);
  }
  const effects = {
    tick: () => note(1100, 0, 0.05, 0.04, 'triangle'),
    correct: () => { note(660, 0, 0.14, 0.12, 'triangle'); note(990, 0.12, 0.25, 0.12, 'triangle'); },
    close: () => note(420, 0, 0.09, 0.06),
    join: () => note(300, 0, 0.09, 0.1, 'sine', 700),
    leave: () => note(600, 0, 0.1, 0.1, 'sine', 220),
    start: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.09, i === 3 ? 0.3 : 0.12, 0.07, 'square')),
    over: () => [784, 659, 523].forEach((f, i) => note(f, i * 0.14, i === 2 ? 0.4 : 0.16, 0.1, 'triangle')),
  };
  return {
    play(name) { if (!muted && ctx?.state === 'running') effects[name]?.(); },
    get muted() { return muted; },
    toggle() {
      muted = !muted;
      try { localStorage.setItem('muted', muted ? '1' : '0'); } catch {}
      unlock();
    },
  };
})();
