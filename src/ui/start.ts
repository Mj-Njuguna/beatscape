import { AudioEngine, type SourceKind } from '../audio/engine';
import { h } from './dom';

export const REPO_URL = 'https://github.com/Mj-Njuguna/beatscape';

interface SourceCopy { kind: SourceKind; title: string; desc: string; gel: string }

const COPY: SourceCopy[] = [
  { kind: 'system', title: 'Capture system audio', desc: 'Spotify, YouTube or anything playing on this computer. You will pick a screen or tab and turn on audio sharing.', gel: '#ffb547' },
  { kind: 'mic', title: 'Use a microphone', desc: 'Listens to the room, so it follows any speaker or TV.', gel: '#e8467c' },
  { kind: 'file', title: 'Play your own files', desc: 'Choose audio files, or drop them anywhere on the page.', gel: '#3fd5e0' },
  { kind: 'demo', title: 'Try the demo beat', desc: 'A built-in groove. No permissions needed.', gel: '#7a5cff' },
];

export class StartScreen {
  readonly el: HTMLElement;
  readonly wordmark: HTMLElement;
  private error: HTMLElement;
  private keep: HTMLButtonElement;
  private fileInput: HTMLInputElement;

  constructor(private choose: (kind: SourceKind, files?: File[]) => Promise<void>, private close: () => void) {
    const support = AudioEngine.support();
    this.fileInput = h('input', { type: 'file', accept: 'audio/*', multiple: true, class: 'sr', tabIndex: -1, 'aria-hidden': 'true' });
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      this.fileInput.value = '';
      if (files.length) void this.run('file', files);
    });
    this.wordmark = h('h1', { class: 'wordmark' }, 'beatscape');
    this.error = h('p', { class: 'error', role: 'alert' });
    this.keep = h('button', { class: 'keep', hidden: true, on: { click: () => this.close() } }, 'Keep the current source');
    const buttons = COPY.map((c, n) => {
      const reason = support[c.kind];
      const b = h('button', {
        class: 'source', disabled: !!reason, 'data-source': c.kind, title: reason ?? '',
        on: { click: () => (c.kind === 'file' ? this.fileInput.click() : void this.run(c.kind)) },
      },
      h('span', { class: 'title' }, c.title),
      h('span', { class: 'desc' }, reason ?? c.desc));
      b.style.setProperty('--gel', c.gel);
      b.style.setProperty('--n', String(n)); // staggered entrance order
      return b;
    });
    this.el = h('section', { class: 'start intro', 'aria-label': 'Choose what to listen to' },
      h('div', { class: 'start-inner' },
        this.wordmark,
        h('p', { class: 'lede' }, 'Music you can see, made for big screens. Pick what to listen to.'),
        h('div', { class: 'sources' }, ...buttons),
        this.error,
        this.keep,
        h('p', { class: 'footnote' }, 'Free and open source. Nothing you play leaves this device. ',
          h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'Source code on GitHub'))),
      this.fileInput,
    );
    // the intro plays once; reopening the screen later should be instant
    window.setTimeout(() => this.el.classList.remove('intro'), 1800);
  }

  private async run(kind: SourceKind, files?: File[]): Promise<void> {
    this.error.textContent = '';
    try {
      await this.choose(kind, files);
    } catch (e) {
      this.error.textContent = e instanceof Error ? e.message : String(e);
    }
  }

  private leaveTimer = 0;

  show(hasSource: boolean): void {
    clearTimeout(this.leaveTimer);
    this.el.classList.remove('leaving');
    this.el.hidden = false;
    document.body.classList.add('picking');
    this.keep.hidden = !hasSource;
    this.error.textContent = '';
    (this.el.querySelector<HTMLButtonElement>('.source:not([disabled])'))?.focus();
  }

  /** fades out, then removes itself from the layout */
  hide(): void {
    if (this.el.hidden || this.el.classList.contains('leaving')) return;
    this.el.classList.add('leaving');
    document.body.classList.remove('picking');
    this.leaveTimer = window.setTimeout(() => { this.el.hidden = true; this.el.classList.remove('leaving'); }, 450);
  }
  get visible(): boolean { return !this.el.hidden && !this.el.classList.contains('leaving'); }
  showError(message: string): void { this.error.textContent = message; }
}
