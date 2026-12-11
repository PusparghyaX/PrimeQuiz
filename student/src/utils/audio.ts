class SoundEffects {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;

  constructor() {
    try {
      this.muted = localStorage.getItem('qb_sound_muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem('qb_sound_muted', this.muted ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    return this.muted;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.05,
    delay = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this.playTone(540, 0.045, 'sine', 0.04);
  }

  select() {
    this.playTone(620, 0.05, 'triangle', 0.045);
    this.playTone(820, 0.06, 'sine', 0.035, 0.03);
  }

  mark() {
    this.playTone(480, 0.06, 'sine', 0.04);
    this.playTone(640, 0.07, 'sine', 0.04, 0.05);
  }

  submit() {
    this.playTone(523.25, 0.09, 'sine', 0.05, 0);
    this.playTone(659.25, 0.09, 'sine', 0.05, 0.08);
    this.playTone(783.99, 0.14, 'sine', 0.055, 0.16);
  }

  warning() {
    this.playTone(340, 0.12, 'triangle', 0.05, 0);
    this.playTone(290, 0.14, 'triangle', 0.05, 0.13);
  }
}

export const soundFx = new SoundEffects();
