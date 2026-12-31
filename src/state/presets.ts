// Named looks the user saves. Stored in localStorage and shareable as JSON files.
import { sanitize, type Settings } from './settings';

export interface Preset {
  name: string;
  created: string;
  settings: Settings;
}

const KEY = 'beatscape.presets.v1';
const FORMAT = 'beatscape-presets';
export const MAX_PRESETS = 100;

/** The parts of settings a preset captures (the look and feel, not display preferences). */
const LOOK_KEYS = ['scene', 'palette', 'customPalette', 'sensitivity', 'smoothing', 'beatSensitivity', 'glow', 'speed', 'sceneParams', 'autoCycle', 'shuffle'] as const;

export function lookOf(s: Settings): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const k of LOOK_KEYS) out[k] = structuredClone(s[k]);
  return out as Partial<Settings>;
}

export function cleanName(name: string): string {
  // drop control characters (codes below 32)
  return Array.from(name).filter((ch) => ch.charCodeAt(0) >= 32).join('').trim().slice(0, 40);
}

export function validatePreset(p: unknown): Preset | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const name = typeof o.name === 'string' ? cleanName(o.name) : '';
  if (!name) return null;
  const created = typeof o.created === 'string' && !Number.isNaN(Date.parse(o.created)) ? o.created : new Date().toISOString();
  return { name, created, settings: sanitize(o.settings) };
}

export function loadPresets(): Preset[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(validatePreset).filter((p): p is Preset => !!p).slice(0, MAX_PRESETS) : [];
  } catch {
    return [];
  }
}

export function savePresets(list: Preset[]): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_PRESETS))); } catch { /* ignore */ }
}

/** Adds or replaces (same name, case-insensitive) a preset; newest first. */
export function upsertPreset(list: Preset[], name: string, settings: Settings): Preset[] {
  const n = cleanName(name);
  if (!n) return list;
  const rest = list.filter((p) => p.name.toLowerCase() !== n.toLowerCase());
  return [{ name: n, created: new Date().toISOString(), settings: sanitize(settings) }, ...rest].slice(0, MAX_PRESETS);
}

export function exportPresets(list: Preset[]): string {
  return JSON.stringify({ format: FORMAT, version: 1, presets: list }, null, 2);
}

/** Parses an exported file. Throws an Error with a user-facing message when invalid. */
export function importPresets(text: string): Preset[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  const o = data as Record<string, unknown>;
  if (!o || o.format !== FORMAT || !Array.isArray(o.presets)) throw new Error('That file is not a beatscape presets file.');
  const presets = o.presets.map(validatePreset).filter((p): p is Preset => !!p);
  if (!presets.length) throw new Error('No presets were found in that file.');
  return presets.slice(0, MAX_PRESETS);
}

/** Merges imported presets into the existing list; imported ones win on name clashes. */
export function mergePresets(existing: Preset[], incoming: Preset[]): Preset[] {
  const names = new Set(incoming.map((p) => p.name.toLowerCase()));
  return [...incoming, ...existing.filter((p) => !names.has(p.name.toLowerCase()))].slice(0, MAX_PRESETS);
}
