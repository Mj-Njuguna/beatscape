import { FrameDelay, emptyFrame, type AudioFrame } from './audio/analysis';
import { AudioEngine, SourceError, type SourceKind, type TrackInfo } from './audio/engine';
import * as spotify from './audio/spotify';
import { PALETTES, resolvePalette } from './scenes/palettes';
import { SCENES, sceneById, sceneKey } from './scenes/registry';
import { paramValues, type Scene, type SceneDef } from './scenes/types';
import { RemoteGroove } from './audio/remote';
import { nowPlaying } from './state/nowplaying';
import { loadSession, saveSession } from './state/session';
import { loadPresets } from './state/presets';
import { SettingsStore, type Settings } from './state/settings';
import { download, h } from './ui/dom';
import { paletteAccent } from './ui/colour';
import { countIn, dotCursor } from './ui/motion';
import { connectWithSaved } from './ui/spotifyform';
import { NowPlayingUI, type Transport } from './ui/nowplaying';
import { Panel } from './ui/panel';
import { Rail } from './ui/rail';
import { isBackKey, isTyping, keyToDirection, moveFocus } from './ui/spatial';
import { StartScreen } from './ui/start';
import { TrackOverlay } from './ui/track';

const QUALITY_SCALE: Record<Exclude<Settings['quality'], 'auto'>, number> = { low: 0.5, medium: 0.75, high: 1 };
const CYCLE_BEATS: Partial<Record<Settings['autoCycle'], number>> = { beats16: 16, beats32: 32, beats64: 64 };
const CYCLE_SECONDS: Partial<Record<Settings['autoCycle'], number>> = { sec30: 30, sec60: 60, sec120: 120 };

export class App {
  private engine = new AudioEngine();
  private store = new SettingsStore();
  private stage = h('div', { id: 'stage', 'aria-hidden': 'true' });
  private scene: Scene | null = null;
  private outgoing: { scene: Scene; def: SceneDef; until: number }[] = [];
  private sceneDef: SceneDef = sceneById(this.store.value.scene);
  private switchToken = 0;
  private delay = new FrameDelay();
  private lastFrame: AudioFrame = emptyFrame();
  private idleFrame = emptyFrame();

  private start: StartScreen;
  private rail: Rail;
  private panel: Panel;
  private track = new TrackOverlay();
  private sourceTrack: TrackInfo = { title: '', artist: '' };
  private spotifyTimer = 0;
  private spotifyKey = '';
  /** Spotify's now playing: the compact card (top right) and the full view with the clock */
  private np = new NowPlayingUI();
  /** the rail plus the Spotify card and view: everything the arrow keys move through while controls show */
  private hud: HTMLElement;
  private stillTimer = 0;
  /** drives the visuals when following Spotify on another device */
  private groove = new RemoteGroove();
  /** where the person was before this page loaded */
  private session = loadSession();
  private restoreNp = false;
  private resumeEl = h('div', { class: 'resume', hidden: true, role: 'status' });
  private kick = 0;
  private toastEl = h('div', { class: 'toast gone', role: 'status' });
  private fpsEl = h('div', { class: 'fps', hidden: true });
  private dropEl = h('div', { class: 'drop', hidden: true }, h('span', {}, h('span', { class: 'dot' }), 'Drop audio files to play them'));

  private chromeTimer = 0;
  private toastTimer = 0;
  private beatsSinceSwitch = 0;
  private secondsSinceSwitch = 0;
  private fpsEma = 60;
  private refreshEst = 60;
  private autoScale = 1;
  private lowFor = 0;
  private highFor = 0;
  private size = { w: 1, h: 1 };
  private recorder: MediaRecorder | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(root: HTMLElement) {
    // the count-in (first visit per session) lifts away just as the start screen's entrance begins
    const lift = countIn();
    dotCursor(); // the dot replaces the system pointer
    this.start = new StartScreen((k, f) => this.chooseSource(k, f), () => this.leaveHome(), lift ? lift + 200 : 80, this.store, (m) => this.toast(m));
    this.rail = new Rail({
      chooseScene: (id) => this.setScene(id, true),
      home: () => this.goHome(),
      changeSource: () => this.goHome(),
      openTune: () => this.togglePanel(),
      toggleFullscreen: () => this.toggleFullscreen(),
      togglePlay: () => { this.engine.togglePlay(); this.rail.setPaused(this.engine.paused); },
      next: () => this.engine.nextTrack(),
      previous: () => this.engine.prevTrack(),
    });
    this.panel = new Panel(this.store, loadPresets(), {
      randomise: () => this.randomise(),
      toggleRecording: () => this.toggleRecording(),
      isRecording: () => this.recorder?.state === 'recording',
      notify: (m) => this.toast(m),
      speakerDelay: () => (this.engine.kind === 'file' || this.engine.kind === 'demo' ? this.engine.outputLatencyMs : null),
      spotifyChanged: () => { this.start.refreshSpotify(); this.pollSpotify(); },
      close: () => this.closePanel(),
    });
    this.hud = h('div', { class: 'hud' }, this.rail.el, this.np.card, this.np.stage);
    this.np.onToggle = (open) => {
      document.body.classList.toggle('np-open', open);
      this.np.setCardShown(!open);
      if (!open && !this.chromeHidden) this.np.focusCard();
      saveSession({ npOpen: open });
      this.showChrome();
    };
    this.np.setPinned(this.store.value.pinNowPlaying);
    this.np.onControl = (action) => void this.spotifyControl(action);
    this.np.onPin = (pinned) => {
      this.store.update({ pinNowPlaying: pinned });
      this.toast(pinned ? 'Pinned. The song stays on screen, even in full screen.' : 'Unpinned. The song hides with the controls.');
    };
    this.applyAccent(this.store.value);
    root.append(this.stage, this.track.el, this.hud, this.resumeEl, this.panel.el, this.start.back, this.start.el, this.toastEl, this.fpsEl, this.dropEl);

    this.engine.onTrackChange = (t) => this.showTrack(t);
    this.engine.onSourceEnded = (m) => { this.rail.setSource(null); this.start.show(false); this.start.showError(m); saveSession({ screen: 'home', source: null }); };
    this.applyTuning(this.store.value);
    this.store.subscribe((s, changed) => this.onSettings(s, changed));
    this.fpsEl.hidden = !this.store.value.showFps;

    new ResizeObserver(() => this.resize()).observe(this.stage);
    this.bindInput();
    this.rail.setActive(this.sceneDef.id);
    void this.setScene(this.sceneDef.id, false);
    this.start.show(false);
    requestAnimationFrame((t) => this.loop(t));
    // returning from Spotify's sign-in page goes straight to the visuals, following Spotify;
    // otherwise pick up where the person left off before the reload
    void spotify.completeSignIn().then((msg) => {
      this.start.refreshSpotify();
      if (msg && spotify.isConnected()) {
        this.chooseSource('spotify')
          .then(() => this.toast('Spotify connected. The visuals now follow what is playing, on any of your devices.'))
          .catch((e) => this.start.showError(e instanceof Error ? e.message : String(e)));
        return;
      }
      if (msg) this.toast(msg);
      this.restoreSession();
    });
  }

  // ---------------------------------------------------------------- Spotify controls
  /**
   * Play, pause and skip on whichever device Spotify is playing on. Play/pause changes on screen at
   * once and is put back if Spotify refuses; Spotify is asked again shortly after to confirm.
   */
  private async spotifyControl(action: Transport): Promise<void> {
    if (!this.np.hasSong) return;
    const wasPlaying = !this.np.paused;
    const act = action === 'toggle' ? (wasPlaying ? 'pause' : 'play') : action;
    const setPlaying = (playing: boolean) => {
      this.np.syncPosition();
      this.np.showPlaying(playing);
      if (this.engine.kind === 'spotify') { this.groove.playing = playing; this.rail.setPaused(!playing); }
    };
    if (act === 'play' || act === 'pause') setPlaying(act === 'play');
    const result = await spotify.control(act);
    if (result === 'ok') {
      clearTimeout(this.spotifyTimer);
      this.spotifyTimer = window.setTimeout(() => this.pollSpotify(), act === 'next' || act === 'previous' ? 450 : 900);
      return;
    }
    if (act === 'play' || act === 'pause') setPlaying(wasPlaying);
    if (result === 'scope') {
      // sign-ins from before the controls existed lack the permission: ask Spotify for it once
      this.toast('Spotify needs your permission for beatscape to play, pause and skip. Opening Spotify…');
      window.setTimeout(() => { connectWithSaved(this.store).then((ok) => { if (!ok) this.togglePanel('songs'); }).catch(() => this.togglePanel('songs')); }, 1600);
    } else if (result === 'premium') {
      this.np.setControlsAllowed(false);
      this.toast('Spotify only allows playing, pausing and skipping from other apps with Premium.');
    } else if (result === 'nodevice') {
      this.toast('Spotify has no active device right now. Start playing on one first.');
    } else {
      this.toast('Spotify did not answer. Try again in a moment.');
    }
  }

  // ---------------------------------------------------------------- screens and reloads
  /** Back to the start screen; the music keeps playing. */
  private goHome(): void {
    this.panel.hide();
    this.np.close();
    this.cancelResume();
    this.start.show(this.engine.kind !== null);
    saveSession({ screen: 'home' });
  }

  /** From the start screen to the visuals, keeping the current source. */
  private leaveHome(): void {
    this.start.hide();
    this.showChrome();
    saveSession({ screen: 'visual' });
  }

  private restoreSession(): void {
    const { screen, source, npOpen } = this.session;
    this.restoreNp = npOpen;
    if (screen !== 'visual' || !source) return;
    if (source === 'spotify') {
      if (spotify.isConnected()) void this.chooseSource('spotify').catch(() => this.start.show(false));
      return;
    }
    if (source === 'file') { this.start.showError('Choose your files again to keep playing. Browsers do not keep them across reloads.'); return; }
    this.awaitResume(source);
  }

  private resumeHandler: ((e: Event) => void) | null = null;

  /**
   * Browsers only start sound, the microphone or screen sharing after a click or key press, so after
   * a reload the visuals come back at once and the source resumes on the first touch.
   */
  private awaitResume(kind: SourceKind): void {
    const label = { system: 'system audio', mic: 'the microphone', demo: 'the demo beat', file: 'your files', spotify: 'Spotify' }[kind];
    this.start.hide();
    this.rail.setSource(kind);
    this.resumeEl.replaceChildren(h('span', { class: 'dot', 'aria-hidden': 'true' }), `Click or press any key to resume ${label}`);
    this.resumeEl.hidden = false;
    this.resumeHandler = (e: Event) => {
      if (e instanceof KeyboardEvent && isBackKey(e)) return; // Back goes home instead (handled in onKey)
      this.cancelResume();
      this.chooseSource(kind).catch((err) => {
        this.start.show(false);
        this.start.showError(err instanceof Error ? err.message : String(err));
      });
    };
    window.addEventListener('pointerdown', this.resumeHandler, { capture: true });
    window.addEventListener('keydown', this.resumeHandler, { capture: true });
  }

  private cancelResume(): void {
    this.resumeEl.hidden = true;
    if (!this.resumeHandler) return;
    window.removeEventListener('pointerdown', this.resumeHandler, { capture: true });
    window.removeEventListener('keydown', this.resumeHandler, { capture: true });
    this.resumeHandler = null;
  }

  // ---------------------------------------------------------------- sources
  private async chooseSource(kind: SourceKind, files?: File[]): Promise<void> {
    this.cancelResume();
    if (kind === 'system') await this.engine.useSystemAudio();
    else if (kind === 'mic') await this.engine.useMicrophone();
    else if (kind === 'file') await this.engine.useFiles(files ?? []);
    else if (kind === 'spotify') {
      if (!spotify.isConnected()) throw new SourceError('Connect Spotify first.');
      this.groove.playing = false;
      await this.engine.useRemote(this.groove, () => { const p = this.np.progress(); return p ? p.elapsed / 1000 : null; });
    } else await this.engine.useDemo();
    saveSession({ screen: 'visual', source: kind });
    this.delay.clear();
    this.rail.setSource(kind);
    this.rail.setPaused(this.engine.paused);
    this.start.hide();
    this.showChrome();
    void this.keepAwake();
    this.spotifyKey = '';
    this.pollSpotify();
  }

  private showTrack(t: TrackInfo): void {
    this.sourceTrack = t;
    if (!this.spotifyKey) nowPlaying.set({ title: t.title, artist: t.artist, art: t.art ?? null });
    // while Spotify is answering for system/mic capture, its song info wins over the generic source label
    if (this.spotifyKey && this.spotifyLive) return;
    this.track.show(t, !this.reducedMotion);
  }

  /** Space and the media keys control Spotify while it is the one saying what plays. */
  private get spotifyControlsKeys(): boolean {
    return this.np.hasSong && this.spotifyLive;
  }

  /** Sources whose song info can come from Spotify: capture, the microphone, and following Spotify. */
  private get spotifyLive(): boolean {
    return this.engine.kind === 'system' || this.engine.kind === 'mic' || this.engine.kind === 'spotify';
  }

  /** While capturing, listening or following Spotify, ask Spotify what is playing every few seconds. */
  private pollSpotify(): void {
    clearTimeout(this.spotifyTimer);
    const live = this.spotifyLive;
    if (!live || !spotify.isConnected()) {
      if (this.spotifyKey) { this.spotifyKey = ''; this.track.show(this.sourceTrack, !this.reducedMotion); }
      this.np.update(null);
      nowPlaying.set({ title: this.sourceTrack.title, artist: this.sourceTrack.artist, art: this.sourceTrack.art ?? null });
      if (live) this.spotifyTimer = window.setTimeout(() => this.pollSpotify(), 15000);
      return;
    }
    spotify.fetchNowPlaying()
      .then((np) => {
        this.np.update(np); // every answer: keeps progress and play/pause in sync
        this.np.setCardShown(true);
        if (this.restoreNp && np) { this.restoreNp = false; this.np.open(); }
        if (this.engine.kind === 'spotify') { this.groove.playing = !!np?.playing; this.rail.setPaused(this.engine.paused); }
        const key = np ? `${np.title}|${np.artist}` : '';
        if (key === this.spotifyKey) return;
        this.spotifyKey = key;
        if (np) {
          // a new song: keep time with it, exactly when Spotify still shares its beats
          this.groove.setTrack(np.id, null);
          if (np.id) void spotify.fetchAnalysis(np.id).then((a) => { if (a && this.spotifyKey === key) this.groove.setTrack(np.id, a); });
        }
        const info = np ? { title: np.title, artist: np.artist, album: np.album, art: np.art } : this.sourceTrack;
        nowPlaying.set({ title: info.title, artist: info.artist, art: info.art ?? null });
        this.track.show(info, !this.reducedMotion);
      })
      .catch(() => { /* offline or rate-limited: try again next round */ })
      .finally(() => { if (document.visibilityState === 'visible') this.spotifyTimer = window.setTimeout(() => this.pollSpotify(), this.engine.kind === 'spotify' ? 3000 : 5000); });
  }

  // ---------------------------------------------------------------- scenes
  private async setScene(id: string, announce: boolean): Promise<void> {
    const def = sceneById(id);
    const token = ++this.switchToken;
    if (def.id !== this.store.value.scene) this.store.update({ scene: def.id });
    this.rail.setActive(def.id);
    if (def.id === 'milkdrop') this.toast('Loading Milkdrop presets…');
    let next: Scene;
    try {
      next = await def.create({ engine: this.engine, notify: (m) => this.toast(m) });
    } catch (e) {
      console.error(e);
      if (token === this.switchToken) this.toast(`${def.name} cannot run on this device. ${def.id === 'milkdrop' ? 'Milkdrop needs WebGL 2.' : 'It needs WebGL 2.'}`);
      return;
    }
    if (token !== this.switchToken) { next.dispose(); return; }
    // crossfade: the new scene fades in on top while the old one keeps playing underneath, then is disposed
    this.outgoing.forEach((o) => o.scene.dispose());
    this.outgoing = [];
    if (this.scene) {
      if (this.reducedMotion) this.scene.dispose();
      else {
        this.scene.canvas.classList.add('leaving');
        this.outgoing.push({ scene: this.scene, def: this.sceneDef, until: performance.now() + 750 });
      }
    }
    this.scene = next;
    this.sceneDef = def;
    next.canvas.classList.add('entering');
    this.stage.append(next.canvas);
    this.resize();
    void next.canvas.offsetWidth;
    requestAnimationFrame(() => next.canvas.classList.remove('entering'));
    this.beatsSinceSwitch = 0;
    this.secondsSinceSwitch = 0;
    if (announce) this.toast(def.name);
    if (this.recorder?.state === 'recording') { this.recorder.stop(); this.toast('Recording stopped because the scene changed.'); }
  }

  private stepScene(dir: 1 | -1): void {
    const s = this.store.value;
    let i = SCENES.findIndex((x) => x.id === this.sceneDef.id);
    if (s.shuffle && dir === 1) {
      let j = i;
      while (SCENES.length > 1 && j === i) j = Math.floor(Math.random() * SCENES.length);
      i = j;
    } else i = (i + dir + SCENES.length) % SCENES.length;
    void this.setScene(SCENES[i].id, true);
  }

  private resize(): void {
    const r = this.stage.getBoundingClientRect();
    this.size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    this.scene?.resize(this.size.w, this.size.h, this.pixelRatio());
  }

  private pixelRatio(): number {
    const q = this.store.value.quality;
    const base = Math.min(window.devicePixelRatio || 1, 2);
    // very large canvases (4K TVs) are expensive: cap the render size at ~1440p before quality scaling
    const cap = Math.min(1, 2560 / Math.max(this.size.w * base, 1));
    return base * cap * (q === 'auto' ? this.autoScale : QUALITY_SCALE[q]);
  }

  // ---------------------------------------------------------------- settings
  private applyTuning(s: Readonly<Settings>): void {
    this.engine.tuning = { sensitivity: s.sensitivity, smoothing: s.smoothing, beatSensitivity: s.beatSensitivity };
  }

  /** The interface accent follows the colours of the scene on screen. */
  private applyAccent(s: Readonly<Settings>): void {
    const { accent, ink } = paletteAccent(resolvePalette(s.palette, s.customPalette));
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-ink', ink);
  }

  private onSettings(s: Readonly<Settings>, changed: (keyof Settings)[]): void {
    this.applyTuning(s);
    if (changed.includes('palette') || changed.includes('customPalette')) this.applyAccent(s);
    if (changed.includes('beatKick') && !s.beatKick) { this.kick = 0; this.stage.style.removeProperty('--kick'); }
    if (changed.includes('scene') && s.scene !== this.sceneDef.id) void this.setScene(s.scene, true);
    if (changed.includes('quality')) { this.autoScale = 1; this.resize(); }
    if (changed.includes('showFps')) this.fpsEl.hidden = !s.showFps;
    if (changed.includes('delayMs')) this.delay.clear();
  }

  private randomise(): void {
    const pal = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
    const def = SCENES[Math.floor(Math.random() * SCENES.length)];
    const params: Record<string, number | boolean> = {};
    for (const p of def.params) {
      if (p.type === 'toggle') params[p.key] = Math.random() > 0.4;
      else params[p.key] = Math.round((p.min + Math.random() * (p.max - p.min)) / p.step) * p.step;
    }
    this.store.update({ palette: pal, scene: def.id, glow: 0.3 + Math.random() * 0.6, speed: 0.2 + Math.random() * 0.7, sceneParams: { ...this.store.value.sceneParams, [def.id]: params } });
    this.toast(`${def.name} in ${resolvePalette(pal, this.store.value.customPalette).name}`);
  }

  private nextPalette(): void {
    const ids = [...PALETTES.map((p) => p.id), 'custom'];
    const id = ids[(ids.indexOf(this.store.value.palette) + 1) % ids.length];
    this.store.update({ palette: id });
    this.toast(resolvePalette(id, this.store.value.customPalette).name);
  }

  // ---------------------------------------------------------------- chrome visibility
  private showChrome(): void {
    document.body.classList.remove('chrome-hidden', 'idle');
    clearTimeout(this.chromeTimer);
    this.chromeTimer = window.setTimeout(() => this.hideChrome(), this.store.value.hideControlsAfter * 1000);
  }

  private hideChrome(): void {
    if (this.panel.open || this.start.visible || this.engine.kind === null) { this.showChrome(); return; }
    if (this.hud.contains(document.activeElement) && !this.np.isOpen) (document.activeElement as HTMLElement).blur();
    document.body.classList.add('chrome-hidden', 'idle');
  }

  private get chromeHidden(): boolean { return document.body.classList.contains('chrome-hidden'); }

  private togglePanel(section?: string): void {
    if (this.panel.open) this.closePanel();
    else { this.panel.show(section); this.showChrome(); }
  }

  private closePanel(): void {
    this.panel.hide();
    this.store.flush();
    this.rail.el.querySelector<HTMLElement>('[data-action="tune"]')?.focus();
    this.showChrome();
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch { this.toast('Full screen is not available here.'); }
  }

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('gone');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('gone'), 2600);
  }

  // ---------------------------------------------------------------- input
  private bindInput(): void {
    const wake = () => {
      if (!this.start.visible) this.showChrome();
      // the pointer itself hides after two still seconds, even while the controls are up
      document.body.classList.remove('still');
      clearTimeout(this.stillTimer);
      this.stillTimer = window.setTimeout(() => document.body.classList.add('still'), 2000);
    };
    document.addEventListener('fullscreenchange', () => this.rail.setFullscreen(!!document.fullscreenElement));
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.engine.kind) { void this.keepAwake(); this.pollSpotify(); }
    });

    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; this.dropEl.hidden = false; } });
    window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) this.dropEl.hidden = true; });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropEl.hidden = true;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      this.chooseSource('file', files).catch((err) => {
        const msg = err instanceof SourceError || err instanceof Error ? err.message : String(err);
        if (this.start.visible) this.start.showError(msg); else this.toast(msg);
      });
    });
  }

  private onKey(e: KeyboardEvent): void {
    const typing = isTyping(document.activeElement);
    if (isBackKey(e) && !(typing && e.key !== 'Escape')) {
      e.preventDefault();
      if (this.panel.open) this.closePanel();
      else if (this.np.isOpen) this.np.close();
      else if (this.start.visible && this.engine.kind) this.leaveHome();
      else if (this.resumeHandler) this.goHome();
      else if (!this.chromeHidden) this.hideChrome();
      return;
    }
    if (typing) return;
    const layer: HTMLElement | null = this.panel.open ? this.panel.el : this.start.visible ? this.start.el : this.chromeHidden ? null : this.hud;
    const dir = keyToDirection(e);

    if (dir && layer) {
      const el = document.activeElement as HTMLElement | null;
      const isRange = el instanceof HTMLInputElement && el.type === 'range';
      if (isRange && (dir === 'left' || dir === 'right')) { this.showChrome(); return; } // native slider adjust
      if (moveFocus(layer, dir)) e.preventDefault();
      this.showChrome();
      return;
    }
    if (!layer && dir) {
      e.preventDefault();
      if (dir === 'left' || dir === 'right') this.stepScene(dir === 'right' ? 1 : -1);
      else { this.showChrome(); this.rail.focusActiveScene(); }
      return;
    }
    if (!layer && e.key === 'Enter') { e.preventDefault(); this.showChrome(); this.rail.focusActiveScene(); return; }
    if (this.start.visible) {
      if (/^[1-5]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && this.start.pick(Number(e.key))) e.preventDefault();
      return;
    }

    const k = e.key.toLowerCase();
    if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey) { const s = SCENES.find((_, i) => sceneKey(i) === e.key); if (s) void this.setScene(s.id, true); return; }
    switch (k) {
      case 'f': void this.toggleFullscreen(); break;
      case 't': this.togglePanel(); break;
      case 'h': if (this.chromeHidden) this.showChrome(); else this.hideChrome(); break;
      case 'home': this.goHome(); break;
      case 'c': this.nextPalette(); break;
      case 'r': this.randomise(); break;
      case '?': this.togglePanel('keys'); break;
      case '[': case ']': {
        const label = this.scene?.action?.(k === ']' ? 'next' : 'previous');
        if (label) this.toast(label);
        break;
      }
      case ' ':
        if (document.activeElement instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (this.spotifyControlsKeys) { void this.spotifyControl('toggle'); break; }
        this.engine.togglePlay();
        this.rail.setPaused(this.engine.paused);
        break;
      case 'mediaplaypause': if (this.spotifyControlsKeys) void this.spotifyControl('toggle'); else { this.engine.togglePlay(); this.rail.setPaused(this.engine.paused); } break;
      case 'mediatracknext': if (this.spotifyControlsKeys) void this.spotifyControl('next'); else this.engine.nextTrack(); break;
      case 'mediatrackprevious': if (this.spotifyControlsKeys) void this.spotifyControl('previous'); else this.engine.prevTrack(); break;
      default: return;
    }
  }

  // ---------------------------------------------------------------- recording & wake lock
  private toggleRecording(): boolean {
    if (this.recorder?.state === 'recording') { this.recorder.stop(); return false; }
    if (!this.scene || !('MediaRecorder' in window)) { this.toast('Recording is not supported in this browser.'); return false; }
    const video = this.scene.canvas.captureStream(60);
    const tracks = [...video.getVideoTracks()];
    if (this.engine.kind) tracks.push(...this.engine.recordingStream().getAudioTracks());
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(new MediaStream(tracks), type ? { mimeType: type, videoBitsPerSecond: 12_000_000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    rec.onstop = () => {
      tracks.forEach((t) => t.stop());
      const ext = (rec.mimeType || 'video/webm').includes('mp4') ? 'mp4' : 'webm';
      download(`beatscape-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, new Blob(chunks, { type: rec.mimeType }));
      this.toast('Clip saved to your downloads.');
      this.recorder = null;
    };
    rec.start(1000);
    this.recorder = rec;
    this.toast('Recording. Open Tune and press Stop to save.');
    return true;
  }

  private async keepAwake(): Promise<void> {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      if (wl && !this.wakeLock) {
        this.wakeLock = await wl.request('screen');
        (this.wakeLock as unknown as EventTarget).addEventListener?.('release', () => (this.wakeLock = null));
      }
    } catch { /* not allowed right now; harmless */ }
  }

  // ---------------------------------------------------------------- frame loop
  private idle(t: number): AudioFrame {
    // gentle synthetic motion behind the start screen before any audio is chosen
    const f = this.idleFrame;
    const sec = t / 1000;
    f.dt = Math.min(0.1, sec - f.t || 0.016);
    f.t = sec;
    // a swell that travels from the bass to the treble, so the wordmark's letters ripple left to right
    for (let i = 0; i < f.bands.length; i++) f.bands[i] = 0.2 + 0.22 * Math.max(0, Math.sin(sec * 1.7 - i * 0.16)) + 0.05 * Math.sin(sec * 0.37 + i * 0.11);
    for (let i = 0; i < f.wave.length; i++) { f.wave[i] = 0.15 * Math.sin(i * 0.05 + sec * 3); f.waveR[i] = 0.15 * Math.cos(i * 0.07 + sec * 2); }
    f.bass = 0.25 + 0.1 * Math.sin(sec * 1.1); f.mid = 0.2; f.treble = 0.15; f.energy = 0.25; f.beat = false; f.pulse = 0;
    return f;
  }

  private loop(t: number): void {
    requestAnimationFrame((n) => this.loop(n));
    const s = this.store.value;
    let frame: AudioFrame;
    if (this.engine.kind === null) frame = this.idle(t);
    else {
      const live = this.engine.analyse();
      const delayMs = this.visualDelayMs(s);
      if (delayMs > 0) {
        this.delay.push(live);
        frame = this.delay.take(live.t, delayMs) ?? { ...this.lastFrame, beat: false, dt: live.dt };
      } else frame = live;
    }
    this.lastFrame = frame;

    const palette = resolvePalette(s.palette, s.customPalette);
    const now = performance.now();
    // keep fading-out scenes animating underneath until the crossfade finishes
    this.outgoing = this.outgoing.filter((o) => {
      if (now >= o.until) { o.scene.dispose(); return false; }
      o.scene.render(frame, { palette, glow: s.glow, speed: s.speed, params: paramValues(o.def, s.sceneParams[o.def.id]) });
      return true;
    });
    if (this.scene) {
      this.scene.render(frame, { palette, glow: s.glow, speed: s.speed, params: paramValues(this.sceneDef, s.sceneParams[this.sceneDef.id]) });
    }

    this.updateTrack(frame, s);
    this.updateNowPlaying(frame);
    this.updateKick(frame, s);
    this.updateCycle(frame, s);
    this.updateQuality(frame.dt, s);
  }

  /** The stage thumps on the beat: a slight zoom that springs back. */
  private updateKick(f: AudioFrame, s: Readonly<Settings>): void {
    if (!s.beatKick || this.reducedMotion || this.engine.kind === null) return;
    const before = this.kick;
    // follows the kick drum itself; on a locked beat without a kick, a softer thump keeps the grid
    this.kick = Math.max(this.kick * Math.exp(-f.dt * 9), f.kick, f.beat ? 0.6 : 0);
    if (Math.abs(this.kick - before) > 0.002 || (this.kick < 0.002 && before >= 0.002)) {
      // on the canvases (their own `scale`), so it never fights the stage's glide behind the wordmark
      this.stage.style.setProperty('--kick', this.kick < 0.002 ? '1' : (1 + 0.022 * this.kick).toFixed(4));
    }
  }

  /**
   * While the start screen is up the stage glides so the scene's centre sits behind the wordmark
   * (which is a window onto it), enlarged so it fills the word; as the curtain lifts it glides back into place.
   */
  private heroFocus = '';
  private updateHeroFocus(): void {
    let next = '';
    if (this.start.visible) {
      const r = this.start.wordmark.getBoundingClientRect();
      const dx = r.left + r.width / 2 - this.size.w / 2;
      const dy = r.top + r.height / 2 - this.size.h / 2;
      next = `translate(${Math.round(dx)}px, ${Math.round(dy)}px) scale(1.6)`;
    }
    if (next !== this.heroFocus) { this.heroFocus = next; this.stage.style.transform = next; }
  }

  private updateNowPlaying(f: AudioFrame): void {
    this.np.frame(f.pulse);
    if (this.spotifyKey) this.track.setProgress(this.np.progress(), !this.np.paused);
  }

  private updateTrack(f: AudioFrame, s: Readonly<Settings>): void {
    const sinceChange = performance.now() - this.track.shownAt;
    const show = this.engine.kind !== null && this.track.hasTitle && !this.start.visible &&
      (s.trackDisplay === 'always' || (s.trackDisplay === 'change' && (sinceChange < 9000 || !this.chromeHidden)));
    this.track.setVisible(show);
    if (show && !this.reducedMotion) this.track.breathe(f.bass, f.pulse);
    if (!this.chromeHidden && this.engine.kind !== null) {
      if (!this.reducedMotion) this.rail.pulse(f.pulse);
      this.rail.setTempo(f.locked ? f.bpm : null, f.beat);
    }
    this.start.frame(f.bands, f.pulse, !this.reducedMotion);
    this.updateHeroFocus();
  }

  /**
   * How long to hold the visuals back so they land with the sound: the speakers' own delay, which the
   * browser reports for sources played here (files and the demo), plus the person's Sync delay.
   */
  private visualDelayMs(s: Readonly<Settings>): number {
    const own = this.engine.kind === 'file' || this.engine.kind === 'demo' ? this.engine.outputLatencyMs : 0;
    return s.delayMs + own;
  }

  private updateCycle(f: AudioFrame, s: Readonly<Settings>): void {
    if (s.autoCycle === 'off' || this.engine.kind === null || this.panel.open) return;
    if (f.beat) this.beatsSinceSwitch++;
    if (f.active) this.secondsSinceSwitch += f.dt;
    const beats = CYCLE_BEATS[s.autoCycle];
    const secs = CYCLE_SECONDS[s.autoCycle];
    // with the beat clock locked, a change waits for the next downbeat, so it lands with the phrase
    const onDownbeat = !f.locked || (f.beat && f.barBeat === 0);
    const due = (beats && this.beatsSinceSwitch >= beats) || (secs && this.secondsSinceSwitch >= secs);
    if (due && (onDownbeat || this.beatsSinceSwitch >= (beats ?? 0) + 8)) this.stepScene(1);
  }

  private updateQuality(dt: number, s: Readonly<Settings>): void {
    if (dt <= 0) return;
    this.fpsEma += (1 / dt - this.fpsEma) * 0.05;
    if (!this.fpsEl.hidden) this.fpsEl.textContent = `${Math.round(this.fpsEma)} fps at ${Math.round(this.size.w * this.pixelRatio())}×${Math.round(this.size.h * this.pixelRatio())}`;
    if (s.quality !== 'auto' || document.visibilityState !== 'visible') return;
    // judge against the display's own refresh rate (30 Hz TVs, 60 Hz, 120 Hz monitors), learned from the best recent rate
    this.refreshEst = Math.max(this.refreshEst * 0.9995, this.fpsEma, 30);
    const ratio = this.fpsEma / this.refreshEst;
    if (ratio < 0.88) { this.lowFor += dt; this.highFor = 0; } else if (ratio > 0.97) { this.highFor += dt; this.lowFor = 0; } else { this.lowFor = this.highFor = 0; }
    if (this.lowFor > 2 && this.autoScale > 0.4) { this.autoScale = Math.max(0.4, this.autoScale - 0.15); this.lowFor = 0; this.resize(); }
    else if (this.highFor > 6 && this.autoScale < 1) { this.autoScale = Math.min(1, this.autoScale + 0.1); this.highFor = 0; this.resize(); }
  }
}
