interface ActiveTone {
  osc: OscillatorNode;
  gain: GainNode;
}

class SoundEffects {
  private ctx: AudioContext | null = null;
  private muted: boolean = false;
  private activeTones = new Set<ActiveTone>();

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
    if (this.muted) {
      this.stopAllTones();
    }
    return this.muted;
  }

  /** Immediately silence and disconnect every scheduled/playing tone. */
  private stopAllTones() {
    for (const tone of Array.from(this.activeTones)) {
      this.activeTones.delete(tone);
      tone.osc.onended = null;
      try {
        tone.osc.stop();
      } catch {
        // already stopped / never started
      }
      try {
        tone.osc.disconnect();
      } catch {
        // ignore
      }
      try {
        tone.gain.disconnect();
      } catch {
        // ignore
      }
    }
  }

  private scheduleTone(
    ctx: AudioContext,
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay: number
  ) {
    if (this.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const tone: ActiveTone = { osc, gain };
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      this.activeTones.delete(tone);
      try {
        osc.disconnect();
      } catch {
        // ignore
      }
      try {
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    this.activeTones.add(tone);
    osc.start(now);
    osc.stop(now + duration + 0.02);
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
    if (ctx.state === 'running') {
      this.scheduleTone(ctx, freq, duration, type, volume, delay);
      return;
    }
    if (ctx.state === 'suspended') {
      // Never schedule against a suspended context (tones would pile up and
      // burst out on resume). Resume first, then schedule only if running
      // and still unmuted; otherwise skip the tone entirely.
      ctx
        .resume()
        .then(() => {
          if (!this.muted && ctx.state === 'running') {
            this.scheduleTone(ctx, freq, duration, type, volume, delay);
          }
        })
        .catch(() => {
          // Autoplay policy blocked resume; skip silently.
        });
    }
    // 'closed' / 'interrupted': skip.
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
