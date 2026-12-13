// Procedural Web Audio API sound synthesizer

class SoundManager {
  private ctx: AudioContext | null = null;
  private enabled: boolean = true;

  private initCtx() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /** Plays a short synthesized tone. Every effect is a variant of this envelope. */
  private beep(opts: {
    type: OscillatorType;
    freqStart: number;
    freqEnd: number;
    duration: number;
    gain: number;
    delay?: number;
  }) {
    if (!this.enabled) return;
    try {
      this.initCtx();
      if (!this.ctx) return;

      const start = this.ctx.currentTime + (opts.delay ?? 0);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = opts.type;
      osc.frequency.setValueAtTime(opts.freqStart, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.freqEnd), start + opts.duration);

      gain.gain.setValueAtTime(opts.gain, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + opts.duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + opts.duration);
    } catch {
      // Audio is a nice-to-have: a blocked AudioContext must never break the game.
    }
  }

  public toggleSound(state?: boolean) {
    this.enabled = state !== undefined ? state : !this.enabled;
    return this.enabled;
  }

  public isEnabled() {
    return this.enabled;
  }

  public playShoot() {
    this.beep({ type: 'sawtooth', freqStart: 340, freqEnd: 55, duration: 0.09, gain: 0.18 });
  }

  public playTargetHit() {
    this.beep({ type: 'triangle', freqStart: 980, freqEnd: 420, duration: 0.07, gain: 0.22 });
  }

  public playJump() {
    this.beep({ type: 'sine', freqStart: 160, freqEnd: 460, duration: 0.14, gain: 0.18 });
  }

  public playCollect() {
    this.beep({ type: 'triangle', freqStart: 587.33, freqEnd: 880, duration: 0.25, gain: 0.2 });
  }

  public playHit() {
    this.beep({ type: 'sawtooth', freqStart: 120, freqEnd: 40, duration: 0.2, gain: 0.28 });
  }

  public playVictory() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      this.beep({
        type: 'sine',
        freqStart: freq,
        freqEnd: freq,
        duration: 0.3,
        gain: 0.25,
        delay: i * 0.12,
      });
    });
  }
}

export const soundManager = new SoundManager();
