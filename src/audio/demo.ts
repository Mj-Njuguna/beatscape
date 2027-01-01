// A small procedural groove synthesised with Web Audio: kick, snare, hats, bass and a chord pad.
// No samples, no copyright, works offline and without permissions.

const CHORDS = [
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [48, 52, 55, 59], // Cmaj7
  [55, 59, 62, 65], // G7
];
const BASS = [45, 41, 36, 43];

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class DemoBeat {
  readonly bpm = 122;
  paused = false;
  private out: GainNode;
  private noise: AudioBuffer;
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;

  constructor(private ctx: AudioContext, dest: AudioNode) {
    this.out = ctx.createGain();
    this.out.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.out.connect(comp).connect(dest);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  start(): void {
    this.paused = false;
    this.nextTime = this.ctx.currentTime + 0.08;
    if (this.timer === null) this.timer = window.setInterval(() => this.schedule(), 25);
  }
  pause(): void {
    this.paused = true;
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
  }
  stop(): void {
    this.pause();
    this.out.disconnect();
  }

  private schedule(): void {
    const sixteenth = 60 / this.bpm / 4;
    while (this.nextTime < this.ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime, sixteenth);
      this.nextTime += sixteenth;
      this.step = (this.step + 1) % 256;
    }
  }

  private playStep(s: number, t: number, len: number): void {
    const inBar = s % 16;
    const bar = Math.floor(s / 16);
    const chord = Math.floor(bar / 2) % 4;
    const breakdown = bar % 16 >= 14; // two bars of breathing room every 16 bars
    if (!breakdown && inBar % 4 === 0) this.kick(t);
    if (!breakdown && (inBar === 4 || inBar === 12)) this.snare(t);
    if (inBar % 2 === 1 || (bar % 4 === 3 && inBar > 12)) this.hat(t, inBar % 4 === 3 ? 0.5 : 0.28);
    if (!breakdown && [0, 3, 6, 10, 14].includes(inBar)) this.bass(t, mtof(BASS[chord] + (inBar === 14 ? 12 : 0)), len * 1.6);
    if (inBar === 0 && bar % 2 === 0) this.pad(t, CHORDS[chord].map(mtof), len * 31);
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private kick(t: number): void {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(155, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    this.env(g, t, 1.0, 0.003, 0.42);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + 0.5);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, peak: number, decay: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = 0.8;
    const g = this.ctx.createGain();
    this.env(g, t, peak, 0.002, decay);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5); src.stop(t + decay + 0.05);
  }

  private snare(t: number): void {
    this.noiseHit(t, 'bandpass', 1900, 0.55, 0.19);
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    this.env(g, t, 0.3, 0.002, 0.1);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + 0.15);
  }

  private hat(t: number, peak: number): void { this.noiseHit(t, 'highpass', 8000, peak * 0.4, 0.05); }

  private bass(t: number, freq: number, len: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = freq;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(160, t + len);
    const g = this.ctx.createGain();
    this.env(g, t, 0.32, 0.005, len);
    o.connect(f).connect(g).connect(this.out);
    o.start(t); o.stop(t + len + 0.05);
  }

  private pad(t: number, freqs: number[], len: number): void {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.6);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 2200;
    g.connect(f).connect(this.out);
    for (const fr of freqs) {
      for (const det of [-7, 7]) {
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det;
        o.connect(g); o.start(t); o.stop(t + len + 0.1);
      }
    }
  }
}
