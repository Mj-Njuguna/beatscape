// Reads song info embedded in audio files (ID3v2 for MP3, Vorbis comments for FLAC) and tidies
// file names into readable titles. Pure functions so they can be unit-tested.

export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
  picture?: { mime: string; data: Uint8Array };
}

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');
const utf16le = new TextDecoder('utf-16le');
const utf16be = new TextDecoder('utf-16be');

function clean(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000+$/g, '').replace(/\u0000/g, ' / ').trim();
}

function decodeText(enc: number, bytes: Uint8Array): string {
  switch (enc) {
    case 0: return clean(latin1.decode(bytes));
    case 1: {
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return clean(utf16be.decode(bytes.subarray(2)));
      if (bytes[0] === 0xff && bytes[1] === 0xfe) return clean(utf16le.decode(bytes.subarray(2)));
      return clean(utf16le.decode(bytes));
    }
    case 2: return clean(utf16be.decode(bytes));
    default: return clean(utf8.decode(bytes));
  }
}

/** Index just past a string terminator (1 byte for latin1/utf8, 2 aligned bytes for utf16). */
function skipTerminated(bytes: Uint8Array, start: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = start; i + 1 < bytes.length; i += 2) if (bytes[i] === 0 && bytes[i + 1] === 0) return i + 2;
  } else {
    for (let i = start; i < bytes.length; i++) if (bytes[i] === 0) return i + 1;
  }
  return bytes.length;
}

const synchsafe = (b: Uint8Array, o: number) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const le32 = (b: Uint8Array, o: number) => b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0);

export function parseId3(buf: Uint8Array): Tags | null {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return null; // "ID3"
  const version = buf[3];
  if (version < 3 || version > 4) return null;
  const flags = buf[5];
  const size = synchsafe(buf, 6);
  const end = Math.min(buf.length, 10 + size);
  let pos = 10;
  if (flags & 0x40) pos += version === 4 ? synchsafe(buf, pos) : be32(buf, pos) + 4; // extended header
  const tags: Tags = {};
  while (pos + 10 <= end) {
    const id = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // padding
    const fsize = version === 4 ? synchsafe(buf, pos + 4) : be32(buf, pos + 4);
    const body = buf.subarray(pos + 10, Math.min(end, pos + 10 + fsize));
    pos += 10 + fsize;
    if (!body.length) continue;
    if (id === 'TIT2' || id === 'TPE1' || id === 'TALB') {
      const text = decodeText(body[0], body.subarray(1));
      if (text) tags[id === 'TIT2' ? 'title' : id === 'TPE1' ? 'artist' : 'album'] = text;
    } else if (id === 'APIC' && !tags.picture) {
      const enc = body[0];
      const mimeEnd = skipTerminated(body, 1, 0);
      const mime = latin1.decode(body.subarray(1, mimeEnd - 1)) || 'image/jpeg';
      const descEnd = skipTerminated(body, mimeEnd + 1, enc); // +1 skips picture type
      const data = body.subarray(descEnd);
      if (data.length > 64) tags.picture = { mime: mime.includes('/') ? mime : `image/${mime.toLowerCase()}`, data };
    }
  }
  return tags;
}

export function parseFlac(buf: Uint8Array): Tags | null {
  if (buf.length < 8 || buf[0] !== 0x66 || buf[1] !== 0x4c || buf[2] !== 0x61 || buf[3] !== 0x43) return null; // "fLaC"
  const tags: Tags = {};
  let pos = 4;
  for (let guard = 0; guard < 64 && pos + 4 <= buf.length; guard++) {
    const header = buf[pos];
    const last = (header & 0x80) !== 0;
    const type = header & 0x7f;
    const len = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
    const body = buf.subarray(pos + 4, pos + 4 + len);
    pos += 4 + len;
    if (type === 4 && body.length >= 8) {
      let p = 4 + le32(body, 0); // skip vendor string
      const count = le32(body, p); p += 4;
      for (let i = 0; i < count && p + 4 <= body.length; i++) {
        const l = le32(body, p); p += 4;
        const entry = utf8.decode(body.subarray(p, p + l)); p += l;
        const eq = entry.indexOf('=');
        if (eq < 0) continue;
        const key = entry.slice(0, eq).toUpperCase();
        const value = entry.slice(eq + 1).trim();
        if (key === 'TITLE' && !tags.title) tags.title = value;
        else if (key === 'ARTIST' && !tags.artist) tags.artist = value;
        else if (key === 'ALBUM' && !tags.album) tags.album = value;
      }
    } else if (type === 6 && body.length > 32 && !tags.picture) {
      let p = 4;
      const ml = be32(body, p); p += 4;
      const mime = latin1.decode(body.subarray(p, p + ml)); p += ml;
      const dl = be32(body, p); p += 4 + dl + 16; // description, width, height, depth, colours
      const n = be32(body, p); p += 4;
      tags.picture = { mime: mime || 'image/jpeg', data: body.subarray(p, p + n) };
    }
    if (last) break;
  }
  return tags;
}

export function parseTags(buf: Uint8Array): Tags | null {
  return parseId3(buf) ?? parseFlac(buf);
}

/** Reads tags from the start of a file (tags live in the first few MB). */
export async function readFileTags(file: File): Promise<Tags | null> {
  try {
    const head = new Uint8Array(await file.slice(0, 4 * 1024 * 1024).arrayBuffer());
    return parseTags(head);
  } catch {
    return null;
  }
}

/**
 * Turns a file name into a title (and artist when the name has one):
 * "03 - Burna_Boy - Last Last.mp3" -> { artist: "Burna Boy", title: "Last Last" }
 */
export function titleFromFileName(name: string): { title: string; artist: string } {
  let s = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(\d{1,3}|[A-D]\d{1,2})(\s*[-.)]\s*|\s+)(?=\S)/, ''); // leading track numbers
  const m = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { title: s, artist: '' };
}

/** Straight quotes to typographic ones, for display. */
export function smartQuotes(s: string): string {
  return s
    .replace(/(^|[\s([{“])"/g, '$1“').replace(/"/g, '”')
    .replace(/(^|[\s([{])'/g, '$1‘').replace(/'/g, '’');
}
