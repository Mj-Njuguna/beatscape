import { AudioEngine, type SourceKind } from '../audio/engine';
import * as spotify from '../audio/spotify';
import type { SettingsStore } from '../state/settings';
import { h } from './dom';
import { roll } from './motion';
import { connectWithSaved, spotifyConnectForm } from './spotifyform';

export const REPO_URL = 'https://github.com/Mj-Njuguna/beatscape';

interface SourceCopy { kind: SourceKind; title: string; desc: string; gel: string }

const COPY: SourceCopy[] = [
  { kind: 'system', title: 'Capture system audio', desc: 'Spotify, YouTube or anything playing on this computer. You will pick a screen or tab and turn on audio sharing.', gel: '#ffb547' },
  { kind: 'mic', title: 'Use a microphone', desc: 'Listens to the room, so it follows any speaker or TV.', gel: '#e8467c' },
  { kind: 'file', title: 'Play your own files', desc: 'Choose audio files, or drop them anywhere on the page.', gel: '#3fd5e0' },
  { kind: 'demo', title: 'Try the demo beat', desc: 'A built-in groove. No permissions needed.', gel: '#7a5cff' },
  { kind: 'spotify', title: 'Connect Spotify', desc: '', gel: '#6ef2b6' },
];

const SPOTIFY_COPY = {
  off: { title: 'Connect Spotify', desc: 'Follow what is playing on your phone, a speaker or this computer, with song names and cover art.' },
  on: { title: 'Follow Spotify', desc: 'Connected. The visuals follow Spotify on any of your devices, your phone or a speaker included.' },
};

/** How long the curtain takes to lift or drop (matches --t-page). */
const CURTAIN_MS = 900;
const WORD = 'beatscape';
/** each letter listens to its own slice of the spectrum, bass on the left to treble on the right */
const BANDS_PER_LETTER = 6;

/**
 * The opening screen: the wordmark is the visual, the sources a numbered list (the numbers are
 * the keys that pick them). Choosing one lifts the whole screen away on a curved edge.
 *
 * The wordmark is a window onto the music: the screen is two layers moving together. The front one
 * (this.el) is transparent and holds the content; the back one (this.back) is the night background
 * with a white copy of the wordmark, blended onto the live scene with `darken`, so the scene shows
 * exactly where the letters are. Each letter's width follows its own band, like an equaliser.
 */
export class StartScreen {
  readonly el: HTMLElement;
  readonly wordmark: HTMLElement;
  /** the back layer: night with letter-shaped windows onto the scene */
  readonly back: HTMLElement;
  private ghost: HTMLElement;
  private letters: HTMLElement[][] = [[], []];
  private levels = new Float32Array(WORD.length);
  private error: HTMLElement;
  private keep: HTMLButtonElement;
  private fileInput: HTMLInputElement;
  private buttons: HTMLButtonElement[];
  private leaveTimer = 0;
  private spotifyTitle!: HTMLElement;
  private spotifyDesc!: HTMLElement;
  private connectArea: HTMLElement;

  /** `introDelay`: when (ms) the entrance should start, so it can follow the count-in. */
  constructor(private choose: (kind: SourceKind, files?: File[]) => Promise<void>, private close: () => void, introDelay: number, private store: SettingsStore, private notify: (message: string) => void) {
    const support = AudioEngine.support();
    this.fileInput = h('input', { type: 'file', accept: 'audio/*', multiple: true, class: 'sr', tabIndex: -1, 'aria-hidden': 'true' });
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      this.fileInput.value = '';
      if (files.length) void this.run('file', files);
    });
    const spell = (set: HTMLElement[]) => h('span', { class: 'line' }, ...[...WORD].map((c) => { const l = h('span', { class: 'l' }, c); set.push(l); return l; }));
    this.wordmark = h('h1', { class: 'wordmark', 'aria-label': WORD }, spell(this.letters[0]));
    this.ghost = h('p', { class: 'wordmark ghost' }, spell(this.letters[1]));
    this.back = h('div', { class: 'start-back intro', 'aria-hidden': 'true' }, this.ghost);
    // the thinning on hover happens to both copies, so the windows keep matching the letters
    this.wordmark.addEventListener('pointerenter', () => { this.wordmark.classList.add('thin'); this.ghost.classList.add('thin'); });
    this.wordmark.addEventListener('pointerleave', () => { this.wordmark.classList.remove('thin'); this.ghost.classList.remove('thin'); });
    this.error = h('p', { class: 'error', role: 'alert' });
    this.keep = h('button', { class: 'btn keep', hidden: true, on: { click: () => this.close() } }, roll('Keep the current source'));
    this.buttons = COPY.map((c, n) => {
      const reason = support[c.kind];
      const b = h('button', {
        class: 'source', disabled: !!reason, 'data-source': c.kind, title: reason ?? '',
        on: { click: () => (c.kind === 'file' ? this.fileInput.click() : c.kind === 'spotify' ? void this.spotifyRow() : void this.run(c.kind)) },
      },
      h('span', { class: 'key', 'aria-hidden': 'true' }, h('span', { class: 'num' }, String(n + 1)), h('span', { class: 'dot' })),
      h('span', { class: 'title' }, c.title),
      h('span', { class: 'desc' }, reason ?? c.desc));
      if (c.kind === 'spotify') { this.spotifyTitle = b.querySelector('.title')!; this.spotifyDesc = b.querySelector('.desc')!; }
      b.style.setProperty('--gel', c.gel);
      b.style.setProperty('--n', String(n)); // staggered entrance order
      return b;
    });
    this.el = h('section', { class: 'start intro', 'aria-label': 'Choose what to listen to' },
      h('div', { class: 'start-inner' },
        this.wordmark,
        h('ul', { class: 'sources', 'aria-label': 'Pick what to listen to' }, ...this.buttons.map((b) => h('li', {}, b))),
        this.connectArea = h('div', { class: 'start-connect', hidden: true }, spotifyConnectForm(store, notify)),
        h('div', { class: 'start-actions' }, this.keep, this.error),
        h('footer', { class: 'start-meta' },
          h('p', {}, 'Music you can see, made for big screens.'),
          h('p', { class: 'live' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), 'Free and open source. Nothing you play leaves this device.'),
          h('a', { class: 'link', href: REPO_URL, target: '_blank', rel: 'noopener' }, roll('Source code on GitHub')))),
      this.fileInput,
    );
    for (const layer of [this.el, this.back]) layer.style.setProperty('--intro-delay', `${introDelay}ms`);
    // the entrance plays once; reopening the screen later should not replay it
    window.setTimeout(() => { this.el.classList.remove('intro'); this.back.classList.remove('intro'); }, introDelay + 2200);
    this.refreshSpotify();
  }

  /** The Spotify row follows Spotify once connected; before that it connects (asking for a Client ID if needed). */
  private async spotifyRow(): Promise<void> {
    if (spotify.isConnected()) { await this.run('spotify'); return; }
    try {
      if (await connectWithSaved(this.store)) return; // off to Spotify's sign-in page
    } catch (e) { this.notify(e instanceof Error ? e.message : 'Could not connect to Spotify.'); }
    this.connectArea.hidden = !this.connectArea.hidden;
    if (!this.connectArea.hidden) this.connectArea.querySelector('input')?.focus();
  }

  /** Updates the Spotify row after connecting or disconnecting. */
  refreshSpotify(): void {
    const copy = spotify.isConnected() ? SPOTIFY_COPY.on : SPOTIFY_COPY.off;
    this.spotifyTitle.textContent = copy.title;
    this.spotifyDesc.textContent = copy.desc;
    if (spotify.isConnected()) this.connectArea.hidden = true;
  }

  private async run(kind: SourceKind, files?: File[]): Promise<void> {
    this.error.textContent = '';
    try {
      await this.choose(kind, files);
    } catch (e) {
      this.error.textContent = e instanceof Error ? e.message : String(e);
    }
  }

  /** Number keys pick a source (1 to 5), which also suits TV remotes with a number pad. */
  pick(n: number): boolean {
    const b = this.buttons[n - 1];
    if (!b || b.disabled) return false;
    b.click();
    return true;
  }

  /** Drops back down over the stage, from above, the way it left. */
  show(hasSource: boolean): void {
    clearTimeout(this.leaveTimer);
    const layers = [this.el, this.back];
    layers.forEach((l) => l.classList.remove('leaving'));
    if (this.el.hidden) {
      layers.forEach((l) => { l.classList.add('above'); l.hidden = false; });
      void this.el.offsetWidth; // commit the start position so the drop animates
      layers.forEach((l) => l.classList.remove('above'));
    }
    document.body.classList.add('picking');
    this.keep.hidden = !hasSource;
    this.error.textContent = '';
    (this.el.querySelector<HTMLButtonElement>('.source:not([disabled])'))?.focus({ preventScroll: true });
  }

  /** Lifts away like a curtain, then leaves the layout. */
  hide(): void {
    if (this.el.hidden || this.el.classList.contains('leaving')) return;
    const layers = [this.el, this.back];
    layers.forEach((l) => l.classList.add('leaving'));
    document.body.classList.remove('picking');
    if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.leaveTimer = window.setTimeout(() => layers.forEach((l) => { l.hidden = true; l.classList.remove('leaving'); }), CURTAIN_MS);
  }

  /**
   * Per frame while the screen is up: each letter's width follows its band (Bricolage Grotesque's
   * width axis, 76 to 100), and the windows are kept exactly over the letters.
   */
  frame(bands: Float32Array, pulse: number, animate: boolean): void {
    if (this.el.hidden) return;
    for (let i = 0; i < WORD.length; i++) {
      let v = 0;
      for (let b = i * BANDS_PER_LETTER; b < (i + 1) * BANDS_PER_LETTER; b++) v += bands[b] ?? 0;
      v = Math.min(1, (v / BANDS_PER_LETTER) * 1.7 + pulse * 0.15);
      const cur = this.levels[i];
      this.levels[i] = cur + (v - cur) * (v > cur ? 0.45 : 0.12); // quick to swell, slow to settle
      const stretch = animate ? `${(76 + 24 * this.levels[i]).toFixed(1)}%` : '';
      this.letters[0][i].style.fontStretch = stretch;
      this.letters[1][i].style.fontStretch = stretch;
    }
    const r = this.wordmark.getBoundingClientRect();
    const b = this.back.getBoundingClientRect();
    this.ghost.style.transform = `translate(${(r.left - b.left).toFixed(1)}px, ${(r.top - b.top).toFixed(1)}px)`;
  }

  get visible(): boolean { return !this.el.hidden && !this.el.classList.contains('leaving'); }
  showError(message: string): void { this.error.textContent = message; }
}
