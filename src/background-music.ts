/** A quiet, overlapping loop; AudioContext time keeps the crossfade accurate. */
export function setupBackgroundMusic(button: HTMLButtonElement): void {
  const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) {
    button.dataset.state = 'error';
    button.title = button.ariaLabel = '当前浏览器无法播放背景音乐';
    return;
  }
  const context = new AudioCtor();
  const master = context.createGain();
  master.gain.value = 0.12;
  master.connect(context.destination);
  const fade = 3;
  let buffer: AudioBuffer | null = null;
  let nextStart = 0;
  let muted = false;
  let started = false;
  let failed = false;
  let desired = true;
  let interacted = false;
  let usingFallback = false;
  let loadTimer: number | undefined;
  let loaded: Promise<void> | null = null;
  const fallback = new Audio(`${import.meta.env.BASE_URL}winter-music.mp3`);
  fallback.preload = 'metadata';
  fallback.loop = true;
  fallback.volume = 0.12;
  const hint = document.createElement('div');
  hint.textContent = '轻触页面开启音乐 ♪';
  hint.setAttribute('role', 'status');
  Object.assign(hint.style, {
    position: 'fixed', zIndex: '4', right: '20px',
    top: 'max(78px, calc(env(safe-area-inset-top) + 62px))',
    padding: '6px 9px', borderRadius: '12px',
    background: 'rgba(23, 35, 46, .78)', color: '#e9e2ce',
    fontSize: '10px', letterSpacing: '.04em', pointerEvents: 'none',
    opacity: '0', transition: 'opacity .3s'
  });
  document.body.appendChild(hint);
  let showHint = false;

  function updateButton(): void {
    const state = muted ? 'muted' : usingFallback && !fallback.paused ? 'playing' : failed ? 'error' : context.state === 'running' && started ? 'playing' : interacted && !buffer ? 'loading' : 'blocked';
    button.dataset.state = state;
    const label = state === 'playing' ? '静音背景音乐' : state === 'error' ? '音乐暂时无法加载，点击重试' : state === 'loading' ? '音乐加载中' : '开启背景音乐';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.setAttribute('aria-pressed', String(state === 'playing'));
    hint.textContent = state === 'error' ? '音乐加载失败，点小怪兽重试' : state === 'loading' ? '音乐加载中…' : '轻触页面开启音乐 ♪';
    hint.style.opacity = showHint && (state === 'blocked' || state === 'loading' || state === 'error') ? '1' : '0';
  }

  function schedule(): void {
    if (!buffer || context.state === 'closed') return;
    const duration = buffer.duration;
    const overlap = Math.min(fade, duration / 4);
    const step = duration - overlap;
    if (!nextStart || nextStart < context.currentTime - duration) nextStart = context.currentTime + 0.05;
    while (nextStart < context.currentTime + duration * 2) {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(master);
      gain.gain.setValueAtTime(0, nextStart);
      gain.gain.linearRampToValueAtTime(1, nextStart + overlap);
      gain.gain.setValueAtTime(1, nextStart + duration - overlap);
      gain.gain.linearRampToValueAtTime(0, nextStart + duration);
      source.start(nextStart);
      source.stop(nextStart + duration);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
      nextStart += step;
    }
    started = true;
    updateButton();
  }

  function loadMusic(): Promise<void> {
    if (loaded) return loaded;
    failed = false;
    const controller = new AbortController();
    const timeout = new Promise<never>((_, reject) => {
      loadTimer = window.setTimeout(() => { controller.abort(); reject(new Error('Music loading timed out')); }, 20000);
    });
    const decode = fetch(`${import.meta.env.BASE_URL}winter-music.mp3`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error('Music unavailable'); return response.arrayBuffer(); })
      .then(data => context.decodeAudioData(data));
    loaded = Promise.race([decode, timeout])
      .then(decoded => { buffer = decoded; if (context.state === 'running' && desired && !usingFallback && !started) schedule(); })
      .catch(() => { failed = true; loaded = null; updateButton(); })
      .finally(() => { window.clearTimeout(loadTimer); });
    updateButton();
    return loaded;
  }

  function attemptStart(fromGesture = false): void {
    if (failed || muted || !desired) return;
    if (fromGesture) {
      interacted = true;
      // Starting a silent source synchronously helps unlock Web Audio on iOS.
      try {
        const unlock = context.createBufferSource();
        unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
        unlock.connect(context.destination);
        unlock.start();
        unlock.onended = () => unlock.disconnect();
      } catch { /* resume remains available */ }
    }
    // Invoke resume immediately in the user gesture, before awaiting the download.
    context.resume().then(() => loadMusic()).then(() => {
      if (buffer && !started && context.state === 'running') schedule();
      updateButton();
    }).catch(() => updateButton());
    if (fromGesture) window.setTimeout(() => {
      if (!started && !usingFallback && !muted && context.state !== 'running') { failed = true; updateButton(); }
    }, 3000);
    updateButton();
  }
  button.addEventListener('click', () => {
    if (failed) {
      // Try a native media element directly inside the tap on retry.
      failed = false;
      muted = false;
      desired = true;
      interacted = true;
      usingFallback = true;
      updateButton();
      fallback.play().then(updateButton).catch(() => { failed = true; usingFallback = false; updateButton(); });
      return;
    }
    if (usingFallback) {
      if (fallback.paused) { muted = false; fallback.play().then(updateButton).catch(() => { failed = true; updateButton(); }); }
      else { muted = true; fallback.pause(); updateButton(); }
      return;
    }
    if (context.state !== 'running' || !started) {
      muted = false;
      desired = true;
      master.gain.setTargetAtTime(0.12, context.currentTime, 0.15);
      attemptStart(true);
    } else {
      muted = !muted;
      desired = !muted;
      master.gain.setTargetAtTime(muted ? 0 : 0.12, context.currentTime, 0.15);
      updateButton();
    }
  });
  const unlock = (event: Event) => {
    if (button.contains(event.target as Node)) return;
    attemptStart(true);
  };
  document.addEventListener('pointerdown', unlock, { capture: true });
  document.addEventListener('touchend', unlock, { capture: true, passive: true });
  document.addEventListener('click', unlock, { capture: true });
  document.addEventListener('keydown', unlock, { capture: true });
  context.addEventListener('statechange', updateButton);
  window.setInterval(() => { if (started && context.state === 'running') schedule(); }, 15000);
  loadMusic();
  attemptStart();
  window.setTimeout(() => { showHint = true; updateButton(); }, 1500);
}
