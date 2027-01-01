import * as spotify from '../audio/spotify';
import { PALETTES, customPalette, type Palette } from '../scenes/palettes';
import { sceneById } from '../scenes/registry';
import { paramValues, type ParamDef } from '../scenes/types';
import { exportPresets, importPresets, lookOf, mergePresets, upsertPreset, savePresets, type Preset } from '../state/presets';
import type { AutoCycle, Quality, Settings, SettingsStore, TrackDisplay } from '../state/settings';
import { clear, download, h } from './dom';
import { magnetic } from './motion';

export interface PanelActions {
  randomise(): void;
  toggleRecording(): boolean;
  isRecording(): boolean;
  notify(message: string): void;
  close(): void;
}

function gelGradient(p: Palette): string {
  return `linear-gradient(90deg, ${p.colors.map((c, i) => `${c} ${(i / (p.colors.length - 1)) * 100}%`).join(', ')})`;
}

/** 0..1 amounts read as percentages; everything else keeps its unit */
function fmt(v: number, step: number, unit?: string, max = Infinity): string {
  if (!unit && max <= 1) return `${Math.round(v * 100)}%`;
  const d = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${v.toFixed(d)}${unit ? ' ' + unit : ''}`;
}

export class Panel {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private presets: Preset[];

  constructor(private store: SettingsStore, presets: Preset[], private a: PanelActions) {
    this.presets = presets;
    this.body = h('div');
    const close = h('button', { class: 'round close', 'aria-label': 'Close Tune', on: { click: () => a.close() } },
      h('span', { class: 'disc', 'aria-hidden': 'true' }), h('span', { class: 'bars', 'aria-hidden': 'true' }));
    magnetic(close, 0.35);
    // a still, full-screen layer: only the sheet moves; its leading edge bulges while it travels
    this.el = h('div', { class: 'tune', inert: true, 'aria-hidden': 'true' },
      h('div', { class: 'scrim', on: { click: () => a.close() } }),
      h('aside', { class: 'panel', 'aria-label': 'Tune', role: 'dialog' },
        h('span', { class: 'bulge', 'aria-hidden': 'true' }),
        h('div', { class: 'panel-scroll' }, h('header', {}, h('h1', {}, 'Tune')), this.body),
        close));
    store.subscribe((_s, changed) => {
      if (!this.open) return;
      // rebuild only when something outside a slider drag changed (keeps focus stable while sliding)
      if (changed.some((k) => ['scene', 'palette', 'customPalette', 'autoCycle', 'shuffle', 'trackDisplay', 'quality', 'showFps', 'beatKick'].includes(k))) this.render();
    });
  }

  get open(): boolean { return this.el.classList.contains('open'); }

  show(focusSection?: string): void {
    this.render();
    this.el.classList.add('open'); this.el.inert = false; this.el.removeAttribute('aria-hidden');
    const target = focusSection ? this.el.querySelector<HTMLElement>(`[data-section="${focusSection}"]`) : null;
    (target ?? this.el.querySelector<HTMLElement>('.panel-scroll :is(input, button.switch, button.choice, button.swatch)'))?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }

  hide(): void { this.el.classList.remove('open'); this.el.inert = true; this.el.setAttribute('aria-hidden', 'true'); }

  /** re-render while keeping focus on the same control */
  private render(): void {
    const focusedKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
    clear(this.body);
    const s = this.store.value;
    const def = sceneById(s.scene);
    this.body.append(
      this.section(`${def.name}`, 'scene', def.blurb, def.params.map((p) => this.paramRow(def.id, p))),
      this.section('Look', 'look', null, [
        this.palettes(s),
        this.range('glow', 'Glow', s.glow, 0, 1, 0.05),
        this.range('speed', 'Speed', s.speed, 0, 1, 0.05),
        this.toggle('beatKick', 'Zoom on the beat', s.beatKick),
        h('div', { class: 'inline', style: { marginTop: '0.6rem' } }, h('button', { class: 'btn', 'data-key': 'randomise', on: { click: () => this.a.randomise() } }, 'Surprise me')),
      ]),
      this.section('Response', 'response', 'How the visuals follow the music.', [
        this.range('sensitivity', 'Sensitivity', s.sensitivity, 0, 1, 0.05),
        this.range('smoothing', 'Smoothing', s.smoothing, 0, 1, 0.05),
        this.range('beatSensitivity', 'Beat detection', s.beatSensitivity, 0, 1, 0.05),
        this.range('delayMs', 'Sync delay', s.delayMs, 0, 600, 10, 'ms', 'Bluetooth speakers play late. Raise this until the visuals land on the beat you hear.'),
      ]),
      this.section('Auto switch', 'auto', 'Change scene on its own while the music plays.', [
        this.choices<AutoCycle>('autoCycle', s.autoCycle, [['off', 'Off'], ['beats16', 'Every 16 beats'], ['beats32', 'Every 32 beats'], ['beats64', 'Every 64 beats'], ['sec30', 'Every 30 s'], ['sec60', 'Every minute'], ['sec120', 'Every 2 minutes']]),
        this.toggle('shuffle', 'Pick scenes at random', s.shuffle),
      ]),
      this.presetSection(),
      this.section('Display', 'display', null, [
        h('div', { class: 'row' }, h('span', { class: 'label' }, 'Track title')),
        this.choices<TrackDisplay>('trackDisplay', s.trackDisplay, [['always', 'Always'], ['change', 'When it changes'], ['never', 'Never']]),
        h('div', { class: 'row' }, h('span', { class: 'label' }, 'Quality')),
        this.choices<Quality>('quality', s.quality, [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]),
        this.toggle('showFps', 'Show frame rate', s.showFps),
        this.range('hideControlsAfter', 'Hide controls after', s.hideControlsAfter, 1, 15, 1, 's'),
      ]),
      this.spotifySection(s),
      this.section('Record', 'record', 'Save a video clip of the scene and sound to your downloads.', [
        h('button', { class: this.a.isRecording() ? 'btn primary' : 'btn', 'data-key': 'record', on: { click: () => { this.a.toggleRecording(); this.render(); } } },
          this.a.isRecording() ? 'Stop and save clip' : 'Start recording'),
      ]),
      this.section('Keyboard and remote', 'keys', null, [this.keys()]),
    );
    if (focusedKey) this.body.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
  }

  private section(title: string, id: string, hint: string | null, rows: Node[]): HTMLElement {
    return h('section', {}, h('h2', { 'data-section': id, tabIndex: -1 }, title), hint ? h('p', { class: 'hint' }, hint) : null, ...rows);
  }

  private range(key: keyof Settings, label: string, value: number, min: number, max: number, step: number, unit?: string, hint?: string): HTMLElement {
    const id = `r-${key}`;
    const out = h('output', { for: id }, fmt(value, step, unit, max));
    const input = h('input', { type: 'range', id, min, max, step, value, 'data-key': key });
    const setFill = () => input.style.setProperty('--fill', `${((Number(input.value) - min) / (max - min)) * 100}%`);
    setFill();
    input.addEventListener('input', () => {
      out.textContent = fmt(Number(input.value), step, unit, max);
      setFill();
      this.store.update({ [key]: Number(input.value) } as Partial<Settings>);
    });
    return h('div', { class: 'row' }, h('label', { htmlFor: id }, label), out, input, hint ? h('p', { class: 'hint', style: { gridColumn: '1 / -1', margin: '0.2rem 0 0' } }, hint) : null);
  }

  private toggle(key: keyof Settings, label: string, value: boolean): HTMLElement {
    const btn = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(value), 'aria-label': label, 'data-key': key,
      on: { click: () => this.store.update({ [key]: !this.store.value[key] } as Partial<Settings>) } });
    return h('div', { class: 'row' }, h('span', { class: 'label' }, label), btn);
  }

  private choices<T extends string>(key: keyof Settings, value: T, opts: [T, string][]): HTMLElement {
    return h('div', { class: 'choices', role: 'group' }, ...opts.map(([v, label]) =>
      h('button', { class: 'choice', 'aria-pressed': String(v === value), 'data-key': `${key}:${v}`, on: { click: () => this.store.update({ [key]: v } as Partial<Settings>) } }, label)));
  }

  private paramRow(sceneId: string, p: ParamDef): HTMLElement {
    const values = paramValues(sceneById(sceneId), this.store.value.sceneParams[sceneId]);
    const key = `param:${p.key}`;
    if (p.type === 'toggle') {
      const on = values[p.key] as boolean;
      return h('div', { class: 'row' }, h('span', { class: 'label' }, p.label),
        h('button', { class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': p.label, 'data-key': key,
          on: { click: (e) => { const now = !(values[p.key] as boolean); values[p.key] = now; (e.currentTarget as HTMLElement).setAttribute('aria-checked', String(now)); this.store.setSceneParam(sceneId, p.key, now); } } }));
    }
    const id = `p-${p.key}`;
    const v = values[p.key] as number;
    const out = h('output', { for: id }, fmt(v, p.step, p.unit, p.max));
    const input = h('input', { type: 'range', id, min: p.min, max: p.max, step: p.step, value: v, 'data-key': key });
    const setFill = () => input.style.setProperty('--fill', `${((Number(input.value) - p.min) / (p.max - p.min)) * 100}%`);
    setFill();
    input.addEventListener('input', () => { out.textContent = fmt(Number(input.value), p.step, p.unit, p.max); setFill(); this.store.setSceneParam(sceneId, p.key, Number(input.value)); });
    return h('div', { class: 'row' }, h('label', { htmlFor: id }, p.label), out, input);
  }

  private palettes(s: Readonly<Settings>): HTMLElement {
    const all = [...PALETTES, customPalette(s.customPalette)];
    const grid = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Colours' }, ...all.map((p) => {
      const chip = h('span', { class: 'gelchip', 'aria-hidden': 'true' });
      chip.style.background = gelGradient(p);
      return h('button', { class: 'swatch', 'aria-pressed': String(s.palette === p.id), 'data-key': `palette:${p.id}`, on: { click: () => this.store.update({ palette: p.id }) } }, chip, p.name);
    }));
    const colour = (i: number | 'bg') => {
      const value = i === 'bg' ? s.customPalette.background : s.customPalette.colors[i];
      const input = h('input', { type: 'color', value, 'aria-label': i === 'bg' ? 'Background colour' : `Colour ${i + 1}` });
      input.addEventListener('change', () => {
        const cp = structuredClone(this.store.value.customPalette);
        if (i === 'bg') cp.background = input.value; else cp.colors[i] = input.value;
        this.store.update({ customPalette: cp, palette: 'custom' });
      });
      return input;
    };
    return h('div', {}, h('div', { class: 'row' }, h('span', { class: 'label' }, 'Colours')), grid,
      h('div', { class: 'custom-colours' }, 'Your colours', colour(0), colour(1), colour(2), 'on', colour('bg')));
  }

  private presetSection(): HTMLElement {
    const name = h('input', { type: 'text', class: 'text-input', placeholder: 'Name this look', maxLength: 40, 'aria-label': 'Preset name' });
    const save = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      this.presets = upsertPreset(this.presets, n, this.store.value as Settings);
      savePresets(this.presets);
      this.a.notify(`Saved “${n}”`);
      this.render();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    const list = this.presets.length
      ? this.presets.map((p) => h('div', { class: 'preset' },
          h('span', { class: 'name' }, p.name),
          h('button', { class: 'btn', 'data-key': `load:${p.name}`, on: { click: () => { this.store.update(lookOf(p.settings)); this.a.notify(`Loaded “${p.name}”`); } } }, 'Load'),
          h('button', { class: 'btn danger', 'data-key': `del:${p.name}`, on: { click: () => { this.presets = this.presets.filter((x) => x !== p); savePresets(this.presets); this.render(); } } }, 'Delete')))
      : [h('p', { class: 'empty' }, 'No saved looks yet. Name the current one above to keep it.')];
    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr', tabIndex: -1, 'aria-hidden': 'true' });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      try {
        const incoming = importPresets(await f.text());
        this.presets = mergePresets(this.presets, incoming);
        savePresets(this.presets);
        this.a.notify(`Imported ${incoming.length} ${incoming.length === 1 ? 'look' : 'looks'}`);
        this.render();
      } catch (e) { this.a.notify(e instanceof Error ? e.message : 'Import failed.'); }
    });
    return this.section('Saved looks', 'presets', 'Kept in this browser only. Export them to move to another device.', [
      h('div', { class: 'inline' }, name, h('button', { class: 'btn primary', 'data-key': 'save', on: { click: save } }, 'Save')),
      h('div', { style: { marginTop: '0.6rem' } }, ...list),
      h('div', { class: 'inline', style: { marginTop: '0.8rem' } },
        h('button', { class: 'btn', 'data-key': 'export', disabled: !this.presets.length, on: { click: () => download('beatscape-looks.json', new Blob([exportPresets(this.presets)], { type: 'application/json' })) } }, 'Export looks'),
        h('button', { class: 'btn', 'data-key': 'import', on: { click: () => fileInput.click() } }, 'Import looks'),
        fileInput),
    ]);
  }

  private spotifySection(s: Readonly<Settings>): HTMLElement {
    const hint = 'Files show their own song names. When you capture system audio, beatscape can ask Spotify what is playing. This talks directly to Spotify from your browser and is stored only here.';
    if (spotify.isConnected()) {
      return this.section('Song names', 'songs', hint, [
        h('div', { class: 'inline' },
          h('span', { class: 'status-ok' }, 'Connected to Spotify'),
          h('button', { class: 'btn', 'data-key': 'spotify-off', on: { click: () => { spotify.disconnect(); this.a.notify('Spotify disconnected.'); this.render(); } } }, 'Disconnect')),
      ]);
    }
    const id = h('input', { type: 'text', class: 'text-input', value: s.spotifyClientId, placeholder: 'Spotify Client ID', maxLength: 32, spellcheck: false, autocomplete: 'off', 'aria-label': 'Spotify Client ID' });
    const go = async () => {
      try {
        this.store.update({ spotifyClientId: id.value.trim() });
        this.store.flush();
        await spotify.connect(id.value);
      } catch (e) { this.a.notify(e instanceof Error ? e.message : 'Could not connect to Spotify.'); }
    };
    id.addEventListener('keydown', (e) => { if (e.key === 'Enter') void go(); });
    const redirect = spotify.redirectUri();
    return this.section('Song names', 'songs', hint, [
      h('ol', { class: 'steps' },
        h('li', {}, 'Create a free app at ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noopener' }, 'developer.spotify.com'), ' (choose Web API).'),
        h('li', {}, 'Add this Redirect URI to it: ', h('code', {}, redirect)),
        h('li', {}, 'Paste the app’s Client ID below and connect.')),
      h('div', { class: 'inline' }, id, h('button', { class: 'btn primary', 'data-key': 'spotify-on', on: { click: () => void go() } }, 'Connect Spotify')),
    ]);
  }

  private keys(): HTMLElement {
    const rows: [string, string][] = [
      ['← →', 'Previous or next scene (when controls are hidden)'],
      ['Enter, ↑ ↓', 'Show controls'],
      ['1 to 4', 'Pick a source on the start screen'],
      ['1 to 9, 0', 'Jump to a scene'],
      ['[ ]', 'Previous or next Milkdrop preset'],
      ['C', 'Next colours'],
      ['R', 'Surprise me'],
      ['Space', 'Play or pause'],
      ['F', 'Full screen'],
      ['T', 'Open or close Tune'],
      ['H', 'Hide or show controls'],
      ['Esc or Back', 'Close, then hide controls'],
    ];
    return h('div', { class: 'keys' }, ...rows.flatMap(([k, d]) => [h('kbd', {}, k), h('span', {}, d)]));
  }
}
