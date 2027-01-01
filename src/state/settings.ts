// User settings, stored only in this browser (localStorage). Nothing is ever sent anywhere.

export type AutoCycle = 'off' | 'beats16' | 'beats32' | 'beats64' | 'sec30' | 'sec60' | 'sec120';
export type TrackDisplay = 'always' | 'change' | 'never';
export type Quality = 'auto' | 'low' | 'medium' | 'high';

export interface CustomPalette { colors: [string, string, string]; background: string }

export interface Settings {
  version: 1;
  scene: string;
  palette: string;
  customPalette: CustomPalette;
  sensitivity: number;
  smoothing: number;
  beatSensitivity: number;
  glow: number;
  speed: number;
  delayMs: number;
  autoCycle: AutoCycle;
  shuffle: boolean;
  trackDisplay: TrackDisplay;
  quality: Quality;
  showFps: boolean;
  /** the whole stage thumps (a slight zoom) on each beat */
  beatKick: boolean;
  /** the Spotify card stays on screen when the controls hide */
  pinNowPlaying: boolean;
  hideControlsAfter: number;
  sceneParams: Record<string, Record<string, number | boolean>>;
  /** the person's own Spotify app Client ID (public identifier, not a secret); empty when unused */
  spotifyClientId: string;
}

export const DEFAULTS: Settings = {
  version: 1,
  scene: 'halo',
  palette: 'sodium',
  customPalette: { colors: ['#ffb547', '#e8467c', '#3b5bff'], background: '#0e0c16' },
  sensitivity: 0.6,
  smoothing: 0.5,
  beatSensitivity: 0.5,
  glow: 0.6,
  speed: 0.5,
  delayMs: 0,
  autoCycle: 'off',
  shuffle: false,
  trackDisplay: 'change',
  quality: 'auto',
  showFps: false,
  beatKick: true,
  pinNowPlaying: false,
  hideControlsAfter: 3,
  sceneParams: {},
  spotifyClientId: '',
};

const KEY = 'beatscape.settings.v1';
const HEX = /^#[0-9a-f]{6}$/i;

const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const range = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const str = (v: unknown, d: string) => (typeof v === 'string' && v.length > 0 && v.length < 64 ? v : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : d);

/** Coerces anything (old versions, hand-edited JSON, imports) into valid settings. */
export function sanitize(input: unknown): Settings {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const cp = (o.customPalette && typeof o.customPalette === 'object' ? o.customPalette : {}) as Record<string, unknown>;
  const cols = Array.isArray(cp.colors) ? cp.colors : [];
  const sp: Settings['sceneParams'] = {};
  if (o.sceneParams && typeof o.sceneParams === 'object') {
    for (const [scene, params] of Object.entries(o.sceneParams as Record<string, unknown>).slice(0, 50)) {
      if (!params || typeof params !== 'object') continue;
      const clean: Record<string, number | boolean> = {};
      for (const [k, v] of Object.entries(params as Record<string, unknown>).slice(0, 30)) {
        if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) clean[k.slice(0, 40)] = v;
      }
      sp[scene.slice(0, 40)] = clean;
    }
  }
  return {
    version: 1,
    scene: str(o.scene, DEFAULTS.scene),
    palette: str(o.palette, DEFAULTS.palette),
    customPalette: {
      colors: [0, 1, 2].map((i) => hex(cols[i], DEFAULTS.customPalette.colors[i])) as [string, string, string],
      background: hex(cp.background, DEFAULTS.customPalette.background),
    },
    sensitivity: unit(o.sensitivity, DEFAULTS.sensitivity),
    smoothing: unit(o.smoothing, DEFAULTS.smoothing),
    beatSensitivity: unit(o.beatSensitivity, DEFAULTS.beatSensitivity),
    glow: unit(o.glow, DEFAULTS.glow),
    speed: unit(o.speed, DEFAULTS.speed),
    delayMs: Math.round(range(o.delayMs, 0, 1000, DEFAULTS.delayMs)),
    autoCycle: oneOf(o.autoCycle, ['off', 'beats16', 'beats32', 'beats64', 'sec30', 'sec60', 'sec120'] as const, DEFAULTS.autoCycle),
    shuffle: typeof o.shuffle === 'boolean' ? o.shuffle : DEFAULTS.shuffle,
    trackDisplay: oneOf(o.trackDisplay, ['always', 'change', 'never'] as const, DEFAULTS.trackDisplay),
    quality: oneOf(o.quality, ['auto', 'low', 'medium', 'high'] as const, DEFAULTS.quality),
    showFps: typeof o.showFps === 'boolean' ? o.showFps : DEFAULTS.showFps,
    beatKick: typeof o.beatKick === 'boolean' ? o.beatKick : DEFAULTS.beatKick,
    pinNowPlaying: typeof o.pinNowPlaying === 'boolean' ? o.pinNowPlaying : DEFAULTS.pinNowPlaying,
    hideControlsAfter: range(o.hideControlsAfter, 1, 30, DEFAULTS.hideControlsAfter),
    sceneParams: sp,
    spotifyClientId: typeof o.spotifyClientId === 'string' && /^[0-9a-f]{32}$/i.test(o.spotifyClientId) ? o.spotifyClientId : '',
  };
}

function storage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

export function loadSettings(): Settings {
  try {
    const raw = storage()?.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw)) : { ...DEFAULTS, customPalette: { ...DEFAULTS.customPalette }, sceneParams: {} };
  } catch {
    return sanitize({});
  }
}

export function saveSettings(s: Settings): void {
  try { storage()?.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked: keep working in memory */ }
}

type Listener = (s: Settings, changed: (keyof Settings)[]) => void;

/** Tiny observable store. */
export class SettingsStore {
  private s: Settings;
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;
  constructor(initial = loadSettings()) { this.s = initial; }
  get value(): Readonly<Settings> { return this.s; }
  update(patch: Partial<Settings>): void {
    const next = sanitize({ ...this.s, ...patch });
    const changed = (Object.keys(patch) as (keyof Settings)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(this.s[k]));
    if (!changed.length) return;
    this.s = next;
    this.listeners.forEach((l) => l(this.s, changed));
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => saveSettings(this.s), 250);
  }
  setSceneParam(scene: string, key: string, v: number | boolean): void {
    this.update({ sceneParams: { ...this.s.sceneParams, [scene]: { ...(this.s.sceneParams[scene] ?? {}), [key]: v } } });
  }
  replace(s: Settings): void { this.s = sanitize(s); saveSettings(this.s); this.listeners.forEach((l) => l(this.s, Object.keys(this.s) as (keyof Settings)[])); }
  subscribe(l: Listener): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  flush(): void { saveSettings(this.s); }
}
