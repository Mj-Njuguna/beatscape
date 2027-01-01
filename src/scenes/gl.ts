import type { AudioFrame } from '../audio/analysis';
import type { RenderContext, Scene } from './types';

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

/** Uniforms every shader scene receives. Fragment shaders declare what they use. */
export const SHADER_HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uRes;
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uEnergy;
uniform float uPulse;
uniform float uKick;
uniform float uSnare;
uniform float uHat;
uniform float uPhase;
uniform float uGlow;
uniform float uBands[64];
uniform vec3 uPal[5];
uniform vec3 uBg;
uniform float uP1;
uniform float uP2;
uniform float uP3;

vec3 pal(float t) {
  t = fract(t) * 4.0;
  int i = int(floor(t));
  float f = fract(t);
  vec3 a = uPal[0], b = uPal[1];
  if (i == 1) { a = uPal[1]; b = uPal[2]; }
  else if (i == 2) { a = uPal[2]; b = uPal[3]; }
  else if (i >= 3) { a = uPal[3]; b = uPal[4]; }
  return mix(a, b, f);
}
float band(float x) {
  float fi = clamp(x, 0.0, 1.0) * 63.0;
  int i = int(floor(fi));
  return mix(uBands[i], uBands[min(i + 1, 63)], fract(fi));
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v / 0.875;
}
`;

/** A full-screen fragment-shader scene. `p1..p3` come from the scene's first three numeric params. */
export class ShaderScene implements Scene {
  readonly canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private time = 0;
  private bands = new Float32Array(64);
  private pal = new Float32Array(15);

  constructor(fragBody: string, private paramKeys: string[] = []) {
    const gl = this.canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.prog = this.link(VERT, SHADER_HEADER + fragBody);
    gl.useProgram(this.prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    for (const u of ['uRes', 'uTime', 'uBass', 'uMid', 'uTreble', 'uEnergy', 'uPulse', 'uKick', 'uSnare', 'uHat', 'uPhase', 'uGlow', 'uBands', 'uPal', 'uBg', 'uP1', 'uP2', 'uP3']) {
      this.loc[u] = gl.getUniformLocation(this.prog, u);
    }
  }

  private link(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader error: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link error: ' + gl.getProgramInfoLog(p));
    return p;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.canvas.width = Math.max(1, Math.round(width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(height * pixelRatio));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  render(f: AudioFrame, rc: RenderContext): void {
    const gl = this.gl;
    // motion surges on each kick, so the flow itself keeps time with the drums
    this.time += f.dt * (0.25 + rc.speed * 1.5) * (0.6 + f.energy * 0.8) * (1 + 1.4 * f.kick);
    this.bands.set(f.bands);
    rc.palette.rgb.forEach((c, i) => this.pal.set(c, i * 3));
    const L = this.loc;
    gl.uniform2f(L.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(L.uTime, this.time);
    gl.uniform1f(L.uBass, f.bass);
    gl.uniform1f(L.uMid, f.mid);
    gl.uniform1f(L.uTreble, f.treble);
    gl.uniform1f(L.uEnergy, f.energy);
    gl.uniform1f(L.uPulse, f.pulse);
    gl.uniform1f(L.uKick, f.kick);
    gl.uniform1f(L.uSnare, f.snare);
    gl.uniform1f(L.uHat, f.hat);
    gl.uniform1f(L.uPhase, f.phase);
    gl.uniform1f(L.uGlow, rc.glow);
    gl.uniform1fv(L.uBands, this.bands);
    gl.uniform3fv(L.uPal, this.pal);
    gl.uniform3f(L.uBg, ...rc.palette.bgRgb);
    const pv = this.paramKeys.map((k) => Number(rc.params[k] ?? 0));
    gl.uniform1f(L.uP1, pv[0] ?? 0);
    gl.uniform1f(L.uP2, pv[1] ?? 0);
    gl.uniform1f(L.uP3, pv[2] ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.remove();
  }
}
