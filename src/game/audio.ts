/**
 * Tiny WebAudio synthesiser for hit / skill feedback.
 * The retail client streams `.wav`/`.ogg` from the archives; the recreation
 * synthesises short cues so it stays asset-free.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  enabled = true;
  volume = 0.32;

  init(): void {
    if (this.ctx) return;
    const Ctor = (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
  }

  play(name: string): void {
    if (!this.enabled) return;
    this.init();
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = this.volume;
    master.connect(ctx.destination);

    const noise = (duration: number, filterFreq: number, gain: number, sweep = 0): void => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = filterFreq;
      if (sweep) filter.frequency.linearRampToValueAtTime(filterFreq + sweep, now + duration);
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(filter).connect(g).connect(master);
      src.start(now);
      src.stop(now + duration);
    };

    const tone = (freq: number, duration: number, gain: number, type: OscillatorType = 'square', slide = 0): void => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), now + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(g).connect(master);
      osc.start(now);
      osc.stop(now + duration);
    };

    switch (name) {
      case 'slash':
        noise(0.1, 2600, 0.5, -1400);
        break;
      case 'hit':
        noise(0.07, 1100, 0.6, -700);
        tone(320, 0.07, 0.16, 'square', -160);
        break;
      case 'crit':
        noise(0.1, 1700, 0.7, -900);
        tone(520, 0.12, 0.2, 'sawtooth', -260);
        break;
      case 'magic':
        tone(680, 0.22, 0.18, 'sine', 420);
        break;
      case 'shot':
        tone(880, 0.12, 0.14, 'triangle', 320);
        break;
      case 'jump':
        tone(360, 0.12, 0.12, 'sine', 260);
        break;
      case 'dash':
        noise(0.14, 900, 0.35, -400);
        break;
      case 'hurt':
        tone(180, 0.18, 0.2, 'sawtooth', -90);
        noise(0.1, 500, 0.3);
        break;
      case 'kill':
        tone(140, 0.26, 0.24, 'square', -80);
        noise(0.18, 400, 0.3);
        break;
      case 'skill':
        tone(440, 0.3, 0.16, 'triangle', 220);
        tone(660, 0.3, 0.1, 'sine', 330);
        break;
      case 'select':
        tone(560, 0.06, 0.12, 'square');
        break;
      case 'confirm':
        tone(660, 0.09, 0.14, 'square');
        setTimeout(() => this.play('shot'), 70);
        break;
      default:
        break;
    }
  }
}
