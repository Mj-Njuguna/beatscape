// Where the person was, so a reload brings them back there: the screen, the source and the
// now-playing view. Stored only in this browser (localStorage); nothing leaves the device.
import type { SourceKind } from '../audio/engine';

export interface Session {
  screen: 'home' | 'visual';
  source: SourceKind | null;
  /** the full now-playing view was open */
  npOpen: boolean;
}

const KEY = 'beatscape.session.v1';
const SOURCES: readonly SourceKind[] = ['system', 'mic', 'file', 'demo', 'spotify'];
export const EMPTY_SESSION: Session = { screen: 'home', source: null, npOpen: false };

export function sanitizeSession(input: unknown): Session {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    screen: o.screen === 'visual' ? 'visual' : 'home',
    source: SOURCES.includes(o.source as SourceKind) ? (o.source as SourceKind) : null,
    npOpen: o.npOpen === true,
  };
}

export function loadSession(): Session {
  try { return sanitizeSession(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return { ...EMPTY_SESSION }; }
}

export function saveSession(patch: Partial<Session>): void {
  try { localStorage.setItem(KEY, JSON.stringify(sanitizeSession({ ...loadSession(), ...patch }))); } catch { /* storage blocked: just don't remember */ }
}
