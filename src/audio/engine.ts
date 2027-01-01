import {
  AutoGain, N_BANDS, average, bandsFromDb, emptyFrame, makeBandMap, smoothInto,
  type AudioFrame,
} from './analysis';
import type { RemoteGroove } from './remote';
import { DemoBeat } from './demo';
import { Rhythm } from './rhythm';
import { readFileTags, titleFromFileName } from './metadata';

/** `spotify`: follow Spotify playing on any device; no audio reaches the browser (see RemoteGroove). */
export type SourceKind = 'system' | 'mic' | 'file' | 'demo' | 'spotify';

export interface TrackInfo {
  title: string;
  artist: string;
  album?: string;
  /** cover art URL (object URL for files, https for Spotify) */
  art?: string | null;
}

export interface EngineTuning {
  /** 0..1 how strongly the visuals react */
  sensitivity: number;
  /** 0..1 how smooth (slow) the response is */
  smoothing: number;
  /** 0..1 how easily beats trigger */
  beatSensitivity: number;
}

const FFT_SIZE = 4096;
const ONSET_FFT = 1024;
const WAVE_SIZE = 1024;

/** Thrown with a message written for the person using the app. */
export class SourceError extends Error {}

export class AudioEngine {
  readonly ctx: AudioContext;
  /** every source connects here; analysers and recorders tap it */
  readonly input: GainNode;
  private analyserL: AnalyserNode;
  private analyserR: AnalyserNode;
  private mono: AnalyserNode;
  private bandMap: Array<[number, number]>;
  private db: Float32Array<ArrayBuffer>;
  private raw = new Float32Array(N_BANDS);
  private norm = new Float32Array(N_BANDS);
  private gains: AutoGain[] = Array.from({ length: N_BANDS }, () => new AutoGain(0.9975));
  private globalGain = new AutoGain(0.998);
  /** a small, fast FFT just for drum onsets: attacks stay sharp */
  private onsetAnalyser: AnalyserNode;
  private onsetDb: Float32Array<ArrayBuffer>;
  private rhythm: Rhythm;
  private lastKickT = -Infinity;
  private frame: AudioFrame = emptyFrame(WAVE_SIZE);
  private start = performance.now();
  private lastT = 0;
  private silentFor = 0;
  private bassS = 0; private midS = 0; private trebleS = 0; private energyS = 0;

  kind: SourceKind | null = null;
  track: TrackInfo = { title: '', artist: '' };
  onTrackChange: (t: TrackInfo) => void = () => {};
  onSourceEnded: (message: string) => void = () => {};

  private stream: MediaStream | null = null;
  private streamNode: MediaStreamAudioSourceNode | null = null;
  private demo: DemoBeat | null = null;
  private remote: RemoteGroove | null = null;
  private remotePos: () => number | null = () => null;
  readonly player: HTMLAudioElement;
  private playerNode: MediaElementAudioSourceNode | null = null;
  private playlist: File[] = [];
  private playlistIndex = 0;
  private objectUrl: string | null = null;
  private artUrl: string | null = null;

  tuning: EngineTuning = { sensitivity: 0.6, smoothing: 0.5, beatSensitivity: 0.5 };

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.input = this.ctx.createGain();
    const split = this.ctx.createChannelSplitter(2);
    this.analyserL = this.makeAnalyser(WAVE_SIZE * 2);
    this.analyserR = this.makeAnalyser(WAVE_SIZE * 2);
    this.mono = this.makeAnalyser(FFT_SIZE);
    this.input.connect(split);
    split.connect(this.analyserL, 0);
    split.connect(this.analyserR, 1);
    this.input.connect(this.mono);
    this.onsetAnalyser = this.makeAnalyser(ONSET_FFT);
    this.input.connect(this.onsetAnalyser);
    this.onsetDb = new Float32Array(this.onsetAnalyser.frequencyBinCount);
    this.rhythm = new Rhythm(this.ctx.sampleRate, ONSET_FFT);
    this.bandMap = makeBandMap(this.ctx.sampleRate, FFT_SIZE);
    this.db = new Float32Array(this.mono.frequencyBinCount);
    this.player = new Audio();
    this.player.crossOrigin = 'anonymous';
    this.player.addEventListener('ended', () => this.nextTrack());
  }

  private makeAnalyser(size: number): AnalyserNode {
    const a = this.ctx.createAnalyser();
    a.fftSize = size;
    a.smoothingTimeConstant = 0;
    a.minDecibels = -110;
    a.maxDecibels = -10;
    return a;
  }

  static support(): Record<SourceKind, string | null> {
    const md = navigator.mediaDevices;
    return {
      system: md && 'getDisplayMedia' in md ? null : 'This browser cannot share system audio. Use Chrome or Edge on a computer.',
      mic: md && 'getUserMedia' in md ? null : 'This browser does not allow microphone access.',
      file: null,
      demo: null,
      spotify: null,
    };
  }

  async useSystemAudio(): Promise<void> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        // Chrome-specific hints: offer whole-system audio and keep it audible locally
        ...({ systemAudio: 'include', suppressLocalAudioPlayback: false } as Record<string, unknown>),
      } as DisplayMediaStreamOptions);
    } catch {
      throw new SourceError('Sharing was cancelled. Choose a tab or screen and turn on “Share audio”.');
    }
    const audio = stream.getAudioTracks();
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!audio.length) {
      throw new SourceError('No audio was shared. Try again and turn on “Share audio” (or “Share system audio”).');
    }
    await this.attachStream(new MediaStream(audio), 'system');
    const label = audio[0].label;
    this.setTrack({ title: label && !/^(system audio|audio)$/i.test(label) ? label : 'System audio', artist: '' });
  }

  async useMicrophone(): Promise<void> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      throw new SourceError('Microphone access was blocked. Allow it in the address bar and try again.');
    }
    await this.attachStream(stream, 'mic');
    this.setTrack({ title: 'Microphone', artist: stream.getAudioTracks()[0]?.label ?? '' });
  }

  async useFiles(files: File[]): Promise<void> {
    const audio = files.filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm)$/i.test(f.name));
    if (!audio.length) throw new SourceError('Those files are not audio. Drop MP3, WAV, FLAC, OGG or M4A files.');
    await this.stop();
    await this.ctx.resume();
    if (!this.playerNode) this.playerNode = this.ctx.createMediaElementSource(this.player);
    this.playerNode.connect(this.input);
    this.input.connect(this.ctx.destination);
    this.playlist = audio;
    this.playlistIndex = 0;
    this.kind = 'file';
    await this.playIndex(0);
  }

  async useDemo(): Promise<void> {
    await this.stop();
    await this.ctx.resume();
    this.demo = new DemoBeat(this.ctx, this.input);
    this.input.connect(this.ctx.destination);
    this.demo.start();
    this.kind = 'demo';
    this.setTrack({ title: 'Demo beat', artist: `Built in, ${this.demo.bpm} BPM` });
  }

  /** Follow music playing elsewhere (Spotify on another device): frames come from `groove`. */
  async useRemote(groove: RemoteGroove, position: () => number | null): Promise<void> {
    await this.stop();
    this.remote = groove;
    this.remotePos = position;
    this.kind = 'spotify';
    this.setTrack({ title: 'Waiting for Spotify', artist: 'Play something on any of your devices' });
  }

  private async attachStream(stream: MediaStream, kind: SourceKind): Promise<void> {
    await this.stop();
    await this.ctx.resume();
    this.stream = stream;
    this.streamNode = this.ctx.createMediaStreamSource(stream);
    this.streamNode.connect(this.input); // not to the speakers: the audio is already audible
    this.kind = kind;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.stream === stream) {
        void this.stop();
        this.onSourceEnded(kind === 'system' ? 'Audio sharing stopped.' : 'The microphone was disconnected.');
      }
    });
  }

  private async playIndex(i: number): Promise<void> {
    const f = this.playlist[i];
    if (!f) return;
    this.playlistIndex = i;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = URL.createObjectURL(f);
    this.player.src = this.objectUrl;
    // embedded tags first (title, artist, album, cover), then a tidied file name
    const fromName = titleFromFileName(f.name);
    const tags = await readFileTags(f);
    if (this.playlist[this.playlistIndex] !== f) return; // skipped again while reading
    if (this.artUrl) URL.revokeObjectURL(this.artUrl);
    this.artUrl = tags?.picture ? URL.createObjectURL(new Blob([tags.picture.data as Uint8Array<ArrayBuffer>], { type: tags.picture.mime })) : null;
    this.setTrack({
      title: tags?.title || fromName.title,
      artist: tags?.artist || fromName.artist || (this.playlist.length > 1 ? `Track ${i + 1} of ${this.playlist.length}` : ''),
      album: tags?.album ?? '',
      art: this.artUrl,
    });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: this.track.title, artist: this.track.artist, album: this.track.album || 'beatscape',
        artwork: this.artUrl ? [{ src: this.artUrl, type: tags?.picture?.mime }] : [],
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => this.nextTrack());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.prevTrack());
    }
    try { await this.player.play(); } catch { /* user can press play */ }
  }

  get hasPlaylist(): boolean { return this.kind === 'file'; }
  get paused(): boolean { return this.kind === 'file' ? this.player.paused : this.kind === 'demo' ? !!this.demo?.paused : this.kind === 'spotify' ? !this.remote?.playing : false; }

  togglePlay(): void {
    if (this.kind === 'file') { if (this.player.paused) void this.player.play(); else this.player.pause(); }
    else if (this.kind === 'demo' && this.demo) { if (this.demo.paused) this.demo.start(); else this.demo.pause(); }
  }
  nextTrack(): void { if (this.kind === 'file' && this.playlist.length) void this.playIndex((this.playlistIndex + 1) % this.playlist.length); }
  prevTrack(): void { if (this.kind === 'file' && this.playlist.length) void this.playIndex((this.playlistIndex - 1 + this.playlist.length) % this.playlist.length); }

  setTrack(t: TrackInfo): void { this.track = t; this.onTrackChange(t); }

  async stop(): Promise<void> {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.streamNode?.disconnect();
    this.streamNode = null;
    this.demo?.stop();
    this.demo = null;
    this.remote = null;
    if (this.playerNode) { this.player.pause(); this.playerNode.disconnect(); }
    try { this.input.disconnect(this.ctx.destination); } catch { /* not connected */ }
    this.kind = null;
    this.rhythm.reset();
    this.lastKickT = -Infinity;
  }

  /**
   * How late the speakers play what this page renders, in ms (the browser's own figure; Bluetooth
   * adds the most). Only meaningful for sources played here: your files and the demo.
   */
  get outputLatencyMs(): number {
    const c = this.ctx as AudioContext & { outputLatency?: number };
    return Math.round(((c.outputLatency ?? 0) + (c.baseLatency ?? 0)) * 1000);
  }

  /** Taps the mixed input for recording. */
  recordingStream(): MediaStream {
    const dest = this.ctx.createMediaStreamDestination();
    this.input.connect(dest);
    return dest.stream;
  }

  /** Analyse the latest audio. Call once per animation frame. */
  analyse(): AudioFrame {
    const t = (performance.now() - this.start) / 1000;
    const f = this.frame;
    f.dt = Math.min(0.1, t - this.lastT);
    f.t = t;
    this.lastT = t;
    const { sensitivity, smoothing, beatSensitivity } = this.tuning;
    if (this.kind === 'spotify' && this.remote) {
      this.remote.fill(f, f.dt, this.remotePos(), sensitivity);
      return f;
    }

    this.mono.getFloatFrequencyData(this.db);
    bandsFromDb(this.db, this.bandMap, this.raw);
    this.analyserL.getFloatTimeDomainData(f.wave as Float32Array<ArrayBuffer>);
    this.analyserR.getFloatTimeDomainData(f.waveR as Float32Array<ArrayBuffer>);

    // music has less energy up high: tilt so all bands get a fair share of the range
    let total = 0;
    for (let i = 0; i < N_BANDS; i++) {
      this.raw[i] *= 1 + (2.2 * i) / N_BANDS;
      total += this.raw[i];
    }
    const loud = this.globalGain.normalise(total);
    const curve = 1.25 - 0.75 * sensitivity; // higher sensitivity = flatter curve = more movement
    for (let i = 0; i < N_BANDS; i++) {
      const perBand = this.gains[i].normalise(this.raw[i]);
      const blended = 0.55 * perBand + 0.45 * Math.min(1, this.raw[i] / (this.globalGain.level / N_BANDS * 3 + 1e-9));
      this.norm[i] = Math.pow(Math.min(1, blended * (0.6 + 0.8 * sensitivity)), curve) * (total > 1e-5 ? 1 : 0);
    }
    smoothInto(f.bands, this.norm, smoothing);

    const k = 1 - 0.85 * smoothing;
    this.bassS += (average(f.bands, 0, 10) - this.bassS) * k;
    this.midS += (average(f.bands, 10, 40) - this.midS) * k;
    this.trebleS += (average(f.bands, 40, N_BANDS) - this.trebleS) * k;
    this.energyS += (loud - this.energyS) * k;
    f.bass = this.bassS; f.mid = this.midS; f.treble = this.trebleS; f.energy = this.energyS;

    // drums and the beat clock
    this.onsetAnalyser.getFloatFrequencyData(this.onsetDb);
    const r = this.rhythm.step(this.onsetDb, t, beatSensitivity);
    const fade = (v: number, rate: number) => v * Math.exp(-f.dt * rate);
    f.kick = Math.max(fade(f.kick, 9), r.kick ? Math.min(1, 0.55 + 0.15 * r.kickRatio) : 0);
    f.snare = Math.max(fade(f.snare, 11), r.snare ? Math.min(1, 0.55 + 0.15 * r.snareRatio) : 0);
    f.hat = Math.max(fade(f.hat, 18), r.hat ? Math.min(1, 0.5 + 0.15 * r.hatRatio) : 0);
    if (r.kick) this.lastKickT = t;
    // locked: beats come from the clock, on the grid; until then, from the drums themselves
    f.beat = r.tick.locked ? r.tick.beat : r.kick || (r.snare && t - this.lastKickT > 0.6);
    f.pulse = f.beat ? 1 : f.pulse * Math.exp(-f.dt * 5);
    f.phase = r.tick.phase;
    f.barBeat = r.tick.barBeat;
    f.locked = r.tick.locked;
    f.bpm = r.tick.bpm;

    this.silentFor = total > 1e-5 ? 0 : this.silentFor + f.dt;
    f.active = this.kind !== null && this.silentFor < 1.5;
    return f;
  }
}
