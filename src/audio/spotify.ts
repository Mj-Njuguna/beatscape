// Optional "what's playing on Spotify" lookup, so song names show while capturing system audio.
// Uses Spotify's PKCE sign-in (no client secret). The person brings their own Client ID; tokens stay in
// this browser's localStorage and requests go straight from the browser to Spotify. Nothing else is sent anywhere.

export interface NowPlaying {
  title: string;
  artist: string;
  album: string;
  /** ~300 px cover, for small placements */
  art: string | null;
  /** ~640 px cover, for the big now-playing overlay */
  artLarge: string | null;
  playing: boolean;
  /** position and length of the song when Spotify answered */
  progressMs: number;
  durationMs: number;
  /** Spotify's track id (for beat data), null for local files and some episodes */
  id: string | null;
  /** the device Spotify is playing on, e.g. "Kitchen speaker" (empty when unknown) */
  device: string;
}

/** Beat data for a song, when Spotify still shares it with this app (times in seconds). */
export interface Analysis {
  tempo: number;
  beats: Float32Array;
  segStart: Float32Array;
  /** loudness 0..1 per segment */
  segLoud: Float32Array;
}

interface Tokens { access: string; refresh: string; expires: number; clientId: string; /** scopes granted; missing on older sign-ins */ scope?: string }

const TOKENS_KEY = 'beatscape.spotify.v1';
const PKCE_KEY = 'beatscape.spotify.pkce';
// reading what plays, and (with Premium) play, pause and skip from beatscape's controls
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';

/** The address Spotify sends people back to. Must be added to the Spotify app's Redirect URIs. */
export function redirectUri(): string {
  // Spotify only accepts loopback IPs, not "localhost", for local development
  const origin = location.origin.replace('://localhost', '://127.0.0.1');
  return origin + import.meta.env.BASE_URL;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function load(): Tokens | null {
  try { const t = JSON.parse(localStorage.getItem(TOKENS_KEY) ?? 'null'); return t && t.access && t.refresh ? t : null; } catch { return null; }
}
function save(t: Tokens | null): void {
  try { if (t) localStorage.setItem(TOKENS_KEY, JSON.stringify(t)); else localStorage.removeItem(TOKENS_KEY); } catch { /* ignore */ }
}

export function isConnected(): boolean { return load() !== null; }
export function disconnect(): void { save(null); }

export function validClientId(id: string): boolean { return /^[0-9a-f]{32}$/i.test(id.trim()); }

/** Sends the person to Spotify to approve access. */
export async function connect(clientId: string): Promise<void> {
  const id = clientId.trim();
  if (!validClientId(id)) throw new Error('That does not look like a Spotify Client ID. It is 32 letters and numbers.');
  if (location.hostname === 'localhost') {
    // Spotify will redirect to 127.0.0.1; move there first so the sign-in data is in the same storage
    location.href = location.href.replace('://localhost', '://127.0.0.1');
    return;
  }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, clientId: id }));
  const q = new URLSearchParams({
    response_type: 'code', client_id: id, scope: SCOPES, redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, state,
  });
  location.href = `https://accounts.spotify.com/authorize?${q}`;
}

async function tokenRequest(body: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in: number; scope?: string }> {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  if (!res.ok) throw new Error(`Spotify sign-in failed (${res.status}).`);
  return res.json();
}

/** Finishes sign-in when Spotify redirects back. Returns a message to show, or null if this was not a sign-in return. */
export async function completeSignIn(): Promise<string | null> {
  const params = new URLSearchParams(location.search);
  const code = params.get('code'), state = params.get('state'), error = params.get('error');
  if (!code && !error) return null;
  history.replaceState(null, '', location.pathname); // never leave the code in the address bar
  if (error) return error === 'access_denied' ? 'Spotify connection was cancelled.' : `Spotify said: ${error}`;
  let pkce: { verifier: string; state: string; clientId: string };
  try { pkce = JSON.parse(sessionStorage.getItem(PKCE_KEY) ?? ''); } catch { return 'Spotify sign-in expired. Try connecting again.'; }
  sessionStorage.removeItem(PKCE_KEY);
  if (pkce.state !== state) return 'Spotify sign-in did not match. Try connecting again.';
  try {
    const t = await tokenRequest({ grant_type: 'authorization_code', code: code!, redirect_uri: redirectUri(), client_id: pkce.clientId, code_verifier: pkce.verifier });
    save({ access: t.access_token, refresh: t.refresh_token ?? '', expires: Date.now() + t.expires_in * 1000, clientId: pkce.clientId, scope: t.scope ?? '' });
    return 'Spotify connected.';
  } catch (e) {
    return e instanceof Error ? e.message : 'Spotify sign-in failed.';
  }
}

async function accessToken(): Promise<string | null> {
  const t = load();
  if (!t) return null;
  if (Date.now() < t.expires - 60_000) return t.access;
  try {
    const r = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: t.clientId });
    const next = { ...t, access: r.access_token, refresh: r.refresh_token ?? t.refresh, expires: Date.now() + r.expires_in * 1000, scope: r.scope ?? t.scope };
    save(next);
    return next.access;
  } catch {
    save(null); // refresh token revoked: ask to connect again
    return null;
  }
}

interface Image { url: string; width: number | null }
interface Item { id?: string | null; name: string; duration_ms?: number; artists?: { name: string }[]; album?: { name: string; images: Image[] }; show?: { name: string; images: Image[] } }

/** The image closest to `size` pixels wide. */
function pick(images: Image[], size: number): string | null {
  return [...images].sort((a, b) => Math.abs((a.width ?? size) - size) - Math.abs((b.width ?? size) - size))[0]?.url ?? null;
}

export function parseNowPlaying(data: { is_playing?: boolean; progress_ms?: number | null; item?: Item | null; device?: { name?: string } | null } | null): NowPlaying | null {
  const it = data?.item;
  if (!it?.name) return null;
  const images = it.album?.images ?? it.show?.images ?? [];
  return {
    title: it.name,
    artist: it.artists?.map((a) => a.name).join(', ') ?? it.show?.name ?? '',
    album: it.album?.name ?? '',
    art: pick(images, 300),
    artLarge: pick(images, 640),
    playing: !!data?.is_playing,
    progressMs: Math.max(0, data?.progress_ms ?? 0),
    durationMs: Math.max(0, it.duration_ms ?? 0),
    id: it.id ?? null,
    device: data?.device?.name ?? '',
  };
}

interface RawAnalysis { track?: { tempo?: number }; beats?: { start: number }[]; segments?: { start: number; loudness_max: number }[] }

export function parseAnalysis(a: RawAnalysis): Analysis | null {
  const tempo = a.track?.tempo ?? 0;
  if (!tempo || !a.beats?.length) return null;
  const segs = a.segments ?? [];
  return {
    tempo,
    beats: Float32Array.from(a.beats.map((b) => b.start)),
    segStart: Float32Array.from(segs.map((s) => s.start)),
    // -40 dB (quiet) .. 0 dB (loud) mapped to 0..1
    segLoud: Float32Array.from(segs.map((s) => Math.min(1, Math.max(0, (s.loudness_max + 40) / 40)))),
  };
}

/** Spotify stopped sharing beat data with apps created after November 2024; once refused, stop asking. */
let analysisRefused = false;

export async function fetchAnalysis(id: string): Promise<Analysis | null> {
  if (analysisRefused) return null;
  const token = await accessToken();
  if (!token) return null;
  try {
    const res = await fetch(`https://api.spotify.com/v1/audio-analysis/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 403 || res.status === 401) { analysisRefused = true; return null; }
    if (!res.ok) return null;
    return parseAnalysis(await res.json());
  } catch { return null; }
}

export async function fetchNowPlaying(): Promise<NowPlaying | null> {
  const token = await accessToken();
  if (!token) return null;
  // the player endpoint covers every device on the account (phone, speaker, TV), and names it
  const res = await fetch('https://api.spotify.com/v1/me/player?additional_types=episode', { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 204 || !res.ok) return null;
  return parseNowPlaying(await res.json());
}

export type ControlAction = 'play' | 'pause' | 'next' | 'previous';
/** `scope`: the sign-in predates the control permission; `premium`: Spotify allows control only with Premium. */
export type ControlResult = 'ok' | 'scope' | 'premium' | 'nodevice' | 'error';

/** False when the saved sign-in was made without the permission to control playback. */
export function mayControl(): boolean {
  const scope = load()?.scope;
  return scope === undefined || scope === '' ? false : scope.includes('user-modify-playback-state');
}

/** Play, pause or skip on whichever device Spotify is playing on. */
export async function control(action: ControlAction): Promise<ControlResult> {
  if (!mayControl()) return 'scope';
  const token = await accessToken();
  if (!token) return 'scope';
  const method = action === 'play' || action === 'pause' ? 'PUT' : 'POST';
  try {
    const res = await fetch(`https://api.spotify.com/v1/me/player/${action}`, { method, headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return 'ok';
    return controlError(res.status, await res.text().catch(() => ''));
  } catch { return 'error'; }
}

/** Sorts Spotify's refusals into what the person can do about them. */
export function controlError(status: number, body: string): ControlResult {
  if (/PREMIUM_REQUIRED|premium/i.test(body)) return 'premium';
  if (status === 401 || /scope/i.test(body)) return 'scope';
  if (status === 404 || /NO_ACTIVE_DEVICE/i.test(body)) return 'nodevice';
  return 'error';
}
