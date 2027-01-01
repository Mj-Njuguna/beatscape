import { ShaderScene } from './gl';
import type { SceneDef } from './types';

// uP1..uP3 map to each scene's params in the order listed in `keys`.

const TUNNEL = `
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float r = length(p);
  float z = 0.3 / max(r, 0.015) + uTime * 1.6;
  // angle in 0..1; the twist wobbles it with depth. Segment count is whole, so the wrap has no seam.
  float a = atan(p.y, p.x) / 6.28318 + 0.5 + uP2 * 0.12 * sin(z * 0.25 + uTime * 0.4);
  float segs = floor(uP1);
  float s = fract(a * segs);
  float seg = mod(floor(a * segs), segs);
  float ringIdx = floor(z * 0.5);
  float ring = fract(z * 0.5);
  // each wall tile lights up with one band of the spectrum
  float b = band(fract(seg / segs * 0.5 + ringIdx * 0.071));
  float lit = b * b;
  float lineS = smoothstep(0.43, 0.5, abs(s - 0.5));
  float lineR = smoothstep(0.40, 0.5, abs(ring - 0.5));
  vec3 wall = mix(uBg, pal(0.15 + 0.35 * b), 0.25 + 0.75 * lit);
  vec3 lines = pal(0.55 + 0.4 * fract(ringIdx * 0.13)) * max(lineS, lineR) * (0.45 + 1.3 * band(fract(z * 0.04)));
  vec3 col = wall * 0.75 + lines;
  col *= smoothstep(0.0, 0.35, r);                                       // the far end fades into darkness
  col += pal(0.95) * exp(-r * 9.0) * (0.25 + uBass * 0.8 + uKick * 1.2); // light at the end of the tunnel flares on the kick
  col += lines * uSnare * 0.6;                                             // the wall lines flash on the snare
  col *= 0.8 + uGlow * 0.45;
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}`;

const KALEIDO = `
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float segs = floor(uP1);
  float r = length(p);
  float a = atan(p.y, p.x) + uTime * 0.08;
  float seg = 6.28318 / segs;
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * r;
  q *= 1.6 - uBass * 0.5 * uP2;
  q += vec2(uTime * 0.07, -uTime * 0.05);
  float n = fbm(q * 3.0 + fbm(q * 2.0 + uTime * 0.1) * 1.5);
  float rings = sin(r * 18.0 - uTime * 2.0 + band(r) * 6.0) * 0.5 + 0.5;
  // thin bright contour lines through the pattern, like leading in stained glass
  float contour = smoothstep(0.035, 0.0, abs(fract(n * 5.0 + uMid * 0.6) - 0.5) - 0.44);
  vec3 base = mix(uBg, pal(0.12 + n * 0.5 + uTime * 0.01), smoothstep(0.42, 0.82, n));
  vec3 col = base * (0.35 + 0.55 * rings * (0.25 + band(fract(a / seg)) * 0.9));
  col += pal(0.85) * contour * (0.35 + uTreble * 1.1);
  col += pal(0.95) * exp(-r * 4.0) * (uKick * 0.5 + uSnare * 0.2);
  col *= smoothstep(1.3, 0.25, r);
  col *= 0.8 + uGlow * 0.45;
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}`;

const NEBULA = `
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float zoom = 1.6 - uP1 * 0.8;
  vec2 p = uv * zoom;
  float t = uTime * 0.12;
  // coarse warps need few octaves; only the final layer gets full detail
  vec2 w1 = vec2(fbm3(p + t), fbm3(p + vec2(5.2, 1.3) - t));
  vec2 w2 = vec2(fbm3(p + 3.0 * w1 + vec2(1.7, 9.2) + t * 1.4), fbm3(p + 3.0 * w1 + vec2(8.3, 2.8)));
  float n = fbm(p + (2.5 + uBass * 2.0 * uP2) * w2);
  // deep space with clouds of colour; only the densest wisps reach the bright end of the palette
  vec3 col = mix(uBg, pal(0.12 + n * 0.5 + length(w1) * 0.15), smoothstep(0.32, 0.85, n));
  col += pal(0.7 + uMid * 0.2) * pow(smoothstep(0.55, 1.0, n), 2.0) * (0.45 + uEnergy * 1.2);
  // stars twinkle with the highs
  vec2 sp = uv * 120.0;
  float st = hash(floor(sp));
  float star = step(0.992, st) * smoothstep(0.5, 0.0, length(fract(sp) - 0.5)) * (0.3 + uTreble * 1.2 + uHat * 1.8);
  col += vec3(star) * pal(0.95);
  col += pal(0.95) * uSnare * 0.1;
  col *= 0.85 + uGlow * 0.35;
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}`;

function shaderDef(def: Omit<SceneDef, 'create'> & { frag: string; keys: string[] }): SceneDef {
  const { frag, keys, ...rest } = def;
  return { ...rest, create: () => new ShaderScene(frag, keys) };
}

export const tunnelScene = shaderDef({
  id: 'tunnel', name: 'Tunnel', blurb: 'Fly through a tunnel lit by the spectrum', gel: ['#3b5bff', '#ffb547'],
  frag: TUNNEL, keys: ['segments', 'twist'],
  params: [
    { key: 'segments', label: 'Wall segments', type: 'range', min: 4, max: 32, step: 1, default: 12 },
    { key: 'twist', label: 'Twist', type: 'range', min: 0, max: 1, step: 0.05, default: 0.4 },
  ],
});

export const kaleidoScene = shaderDef({
  id: 'kaleido', name: 'Kaleido', blurb: 'A kaleidoscope that breathes with the bass', gel: ['#ff8fb1', '#46e39a'],
  frag: KALEIDO, keys: ['mirrors', 'breathe'],
  params: [
    { key: 'mirrors', label: 'Mirrors', type: 'range', min: 3, max: 16, step: 1, default: 8 },
    { key: 'breathe', label: 'Bass breathing', type: 'range', min: 0, max: 1, step: 0.05, default: 0.6 },
  ],
});

export const nebulaScene = shaderDef({
  id: 'nebula', name: 'Nebula', blurb: 'Drifting clouds of colour that swell with the music', gel: ['#7a3dff', '#ff6a2b'],
  frag: NEBULA, keys: ['zoom', 'swell'],
  params: [
    { key: 'zoom', label: 'Zoom', type: 'range', min: 0, max: 1, step: 0.05, default: 0.4 },
    { key: 'swell', label: 'Bass swell', type: 'range', min: 0, max: 1, step: 0.05, default: 0.6 },
  ],
});

const LASERS = `
// one beam from origin o pointing up at angle a: x = sharp core, y = wide glow lighting the haze
vec2 beam(vec2 p, vec2 o, float a, float w) {
  vec2 d = vec2(sin(a), cos(a));
  vec2 v = p - o;
  float along = dot(v, d);
  float gate = smoothstep(-0.04, 0.02, along); // soft start at the head, no hard edge in the glow
  along = max(along, 0.0);
  float perp = abs(v.x * d.y - v.y * d.x);
  float fade = exp(-along * 0.35) * gate;
  float ww = w * (1.0 + along * 0.8);
  return vec2(exp(-perp / ww), exp(-perp / (ww * 14.0))) * fade;
}
void main() {
  vec2 p = (gl_FragCoord.xy - vec2(0.5 * uRes.x, 0.0)) / uRes.y;
  const float floorY = 0.1;
  // below the rig the floor mirrors the show, dimmed
  float refl = 1.0;
  if (p.y < floorY) { p.y = 2.0 * floorY - p.y; refl = 0.22; }
  float n = floor(uP1);
  float halfW = 0.5 * uRes.x / uRes.y;
  float haze = 0.35 + 0.65 * fbm3(p * vec2(2.2, 3.0) + vec2(uTime * 0.18, -uTime * 0.07));
  vec3 col = uBg * (0.5 + 0.5 * haze);
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    if (fi >= n) break;
    float t = (fi + 0.5) / n;
    float b = band(0.04 + t * 0.85);
    vec2 o = vec2((t - 0.5) * halfW * 1.5, floorY);
    // each head sweeps on its own clock; the fan opens with the spread setting and the mids
    float sweep = sin(uTime * (0.5 + 0.35 * fract(fi * 0.618)) + fi * 2.1);
    float a = (t - 0.5) * uP2 * 1.4 + sweep * (0.18 + 0.5 * uP2) * (0.6 + uMid * 0.8);
    vec2 L = beam(p, o, a, 0.0018 + 0.0035 * uGlow);
    vec3 c = pal(0.3 + 0.65 * fract(t + uTime * 0.02));
    float lit = 0.15 + 1.9 * b * b + uKick * 0.35;
    col += c * (L.x * lit + L.y * haze * lit * 0.32);
    col += pal(0.95) * exp(-length(p - o) * 60.0) * (0.4 + b);     // the laser head itself
  }
  col += pal(0.9) * uSnare * uP3 * 0.18 * haze;                      // strobe on the snare
  col += pal(0.7) * uHat * 0.04 * haze;                              // hats shimmer in the haze
  col *= refl * (0.85 + uGlow * 0.3);
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}`;

export const lasersScene = shaderDef({
  id: 'lasers', name: 'Lasers', blurb: 'A laser rig sweeping through the haze', gel: ['#46e39a', '#e8467c'],
  frag: LASERS, keys: ['heads', 'spread', 'strobe'],
  params: [
    { key: 'heads', label: 'Laser heads', type: 'range', min: 3, max: 14, step: 1, default: 8 },
    { key: 'spread', label: 'Fan spread', type: 'range', min: 0, max: 1, step: 0.05, default: 0.55 },
    { key: 'strobe', label: 'Strobe on beats', type: 'range', min: 0, max: 1, step: 0.05, default: 0.5 },
  ],
});
