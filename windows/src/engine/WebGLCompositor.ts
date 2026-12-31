import { Clip, ColorGrade, MediaAsset, Project, blendIsActive, clipFadeGain, dbToLinear, eqBands, grainIsActive } from '../shared/types';
import { CubeLUT, GRADE_CUBE_DIMENSION, bakeGradeCube, parseCubeLUT } from '../shared/colorMath';
import { clipPlaybackSourceTime, clipSourceTime } from '../shared/speedRamp';
import { audioRetryDelay } from '../shared/playbackResilience';
import { recordingIndexForClip } from '../shared/recordings';
import { layerCoversCanvas } from '../shared/canvasCoverage';

const CUT_TOLERANCE = 1e-4;

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
uniform vec2 uScale;
uniform vec2 uOffset;
out vec2 vUv;
void main() {
  vec2 p = aPos * uScale + vec2(uOffset.x * 2.0, -uOffset.y * 2.0);
  gl_Position = vec4(p, 0.0, 1.0);
  vUv = aUv;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uBaseTex;
uniform sampler3D uLut;
uniform int uUseLut;
uniform float uAlpha;
uniform float uDipBlack;
uniform float uWipeX;
uniform vec4 uSolidColor;
uniform int uIsSolid;
uniform int uUseBase;
uniform int uBlendMode;
uniform float uBlendOpacity;
uniform vec4 uGrain; // amount 0..1, size 0..1, roughness 0..1, chroma 0..1
uniform float uSeed;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  vec3 hsl = vec3(0.0, 0.0, l);
  if (d > 1e-5) {
    float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    hsl.y = s;
    if (mx == c.r) hsl.x = mod((c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0), 6.0) / 6.0;
    else if (mx == c.g) hsl.x = ((c.b - c.r) / d + 2.0) / 6.0;
    else hsl.x = ((c.r - c.g) / d + 4.0) / 6.0;
  }
  return hsl;
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  float h = hsl.x, s = hsl.y, l = hsl.z;
  if (s <= 1e-5) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(hue2rgb(p, q, h + 1.0 / 3.0), hue2rgb(p, q, h), hue2rgb(p, q, h - 1.0 / 3.0));
}

vec3 blendPixels(vec3 b, vec3 l, int mode) {
  if (mode == 1) return min(b, l);
  if (mode == 2) return b * l;
  if (mode == 3) return vec3(l.r <= 0.0 ? 0.0 : (l.r >= 1.0 ? 1.0 : 1.0 - min(1.0, (1.0 - b.r) / l.r)),
                               l.g <= 0.0 ? 0.0 : (l.g >= 1.0 ? 1.0 : 1.0 - min(1.0, (1.0 - b.g) / l.g)),
                               l.b <= 0.0 ? 0.0 : (l.b >= 1.0 ? 1.0 : 1.0 - min(1.0, (1.0 - b.b) / l.b)));
  if (mode == 4) return max(vec3(0.0), b + l - 1.0);
  if (mode == 5) return max(b, l);
  if (mode == 6) return 1.0 - (1.0 - b) * (1.0 - l);
  if (mode == 7) return vec3(l.r >= 1.0 ? 1.0 : min(1.0, b.r / (1.0 - l.r)),
                             l.g >= 1.0 ? 1.0 : min(1.0, b.g / (1.0 - l.g)),
                             l.b >= 1.0 ? 1.0 : min(1.0, b.b / (1.0 - l.b)));
  if (mode == 8) return min(vec3(1.0), b + l);
  if (mode == 9) return mix(2.0 * b * l, 1.0 - 2.0 * (1.0 - b) * (1.0 - l), step(0.5, b));
  if (mode == 10) {
    vec3 soft = mix(((16.0 * b - 12.0) * b + 4.0) * b, sqrt(max(b, 0.0)), step(vec3(0.25), b));
    return mix(b - (1.0 - 2.0 * l) * b * (1.0 - b), b + (2.0 * l - 1.0) * (soft - b), step(0.5, l));
  }
  if (mode == 11) return mix(2.0 * b * l, 1.0 - 2.0 * (1.0 - b) * (1.0 - l), step(0.5, l));
  if (mode == 12) return abs(b - l);
  if (mode == 13) return b + l - 2.0 * b * l;
  if (mode == 14) {
    vec3 bl = rgb2hsl(b), ll = rgb2hsl(l);
    return hsl2rgb(vec3(ll.x, bl.y, bl.z));
  }
  if (mode == 15) {
    vec3 bl = rgb2hsl(b), ll = rgb2hsl(l);
    return hsl2rgb(vec3(bl.x, ll.y, bl.z));
  }
  if (mode == 16) {
    vec3 bl = rgb2hsl(b), ll = rgb2hsl(l);
    return hsl2rgb(vec3(ll.x, ll.y, bl.z));
  }
  if (mode == 17) {
    vec3 bl = rgb2hsl(b), ll = rgb2hsl(l);
    return hsl2rgb(vec3(bl.x, bl.y, ll.z));
  }
  return l;
}

void main() {
  vec4 col = uIsSolid == 1 ? uSolidColor : texture(uTex, vUv);
  // Film grain BEFORE the grade (as film's grain is in the picture before printing/grading)
  if (uGrain.x > 0.001) {
    float unit = 1.0 + uGrain.y * 0.6;
    vec2 gp = gl_FragCoord.xy / unit;
    vec2 cell = floor(gp);
    float fine = hash21(cell + uSeed) - 0.5;
    float coarse = hash21(floor(gp * 0.5) + uSeed + 17.0) - 0.5;
    float n = mix(fine, coarse * 1.35 + fine * 0.35, uGrain.z);
    float luma = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
    float weight = 0.25 + 0.75 * sin(clamp(luma, 0.0, 1.0) * 3.14159265);
    vec3 g = vec3(n);
    if (uGrain.w > 0.001) {
      vec3 cn = vec3(hash21(cell + uSeed + 1.3), hash21(cell + uSeed + 5.7), hash21(cell + uSeed + 9.1)) - 0.5;
      g += cn * uGrain.w * 0.6;
    }
    col.rgb = clamp(col.rgb + g * (uGrain.x * 0.32) * weight, 0.0, 1.0);
  }
  if (uUseLut == 1) {
    col.rgb = texture(uLut, clamp(col.rgb, 0.0, 1.0)).rgb;
  }
  col.rgb *= (1.0 - uDipBlack);
  float wipeMask = step(uWipeX, vUv.x);
  float layerA = clamp(col.a * uAlpha * wipeMask, 0.0, 1.0);
  vec3 layer = col.rgb;
  if (uUseBase == 1) {
    // uBaseTex is the previous ping-pong FBO, which is vertically flipped: sample with V inverted.
    vec3 base = texture(uBaseTex, vec2(vUv.x, 1.0 - vUv.y)).rgb;
    vec3 blended = blendPixels(base, layer, uBlendMode);
    float k = clamp(layerA * uBlendOpacity, 0.0, 1.0);
    fragColor = vec4(mix(base, blended, k), 1.0);
  } else {
    fragColor = vec4(layer, layerA);
  }
}
`;

const BLIT_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
out vec2 vUv;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  // Scene layers are rendered into an offscreen FBO, which stores the image vertically flipped
  // relative to the video texture convention (FBO v=1 is screen top). Flip V when blitting back
  // to the default framebuffer so the preview is upright.
  vUv = vec2(aUv.x, 1.0 - aUv.y);
}
`;

const BLIT_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
out vec4 fragColor;
void main() {
  vec4 c = texture(uScene, vUv);
  fragColor = vec4(c.rgb, 1.0);
}
`;

const BLEND_MODE_INDEX: Record<string, number> = {
  normal: 0,
  darken: 1,
  multiply: 2,
  color_burn: 3,
  linear_burn: 4,
  lighten: 5,
  screen: 6,
  color_dodge: 7,
  add: 8,
  overlay: 9,
  soft_light: 10,
  hard_light: 11,
  difference: 12,
  exclusion: 13,
  hue: 14,
  saturation: 15,
  color: 16,
  luminosity: 17,
};

function mediaUrlForPath(filePath: string): string {
  // Prefer the loopback HTTP media server (proper Range seeking); fall back to the custom protocol.
  const base = (window as any).editroom?.mediaBaseUrl as string | undefined;
  if (base) return `${base}/media?path=${encodeURIComponent(filePath)}`;
  return `editroom-media://local/?path=${encodeURIComponent(filePath)}`;
}

export function mediaUrlForAsset(asset: MediaAsset): string {
  return mediaUrlForPath(asset.playablePath ?? asset.path);
}

/** Audio slots are per asset + recording so one file can drive two different microphones. */
export function audioSlotKey(assetId: string, recording: number): string {
  return `${assetId}#a${recording}`;
}

function audioSourcePath(asset: MediaAsset, recording: number): string {
  const rec = asset.audioRecordings?.[recording];
  return rec?.proxyPath ?? asset.playablePath ?? asset.path;
}

function mediaUrlForAudio(asset: MediaAsset, recording: number): string {
  return mediaUrlForPath(audioSourcePath(asset, recording));
}

interface RevAudioSlot {
  el: HTMLAudioElement;
  url: string;
  ready: boolean;
  loading: boolean;
  failed?: boolean;
  failures?: number;
  retryAt?: number;
}

interface MediaSlot {
  assetId: string;
  kind: 'video' | 'audio' | 'image';
  el: HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
  ready: boolean;
  tex: WebGLTexture | null;
  url: string;
  /** Audio retry state after a preview media-element error. */
  failed?: boolean;
  failures?: number;
  retryAt?: number;
}

export class WebGLCompositor {
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private blitProgram: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private sceneFbos: WebGLFramebuffer[] = [];
  private sceneTexs: WebGLTexture[] = [];
  private sceneW = 0;
  private sceneH = 0;
  private lutTex: WebGLTexture | null = null;
  private identityLut: WebGLTexture | null = null;
  private slots = new Map<string, MediaSlot>();
  private videoSync = new Map<string, { playhead: number; target: number; clipId: string }>();
  private lutCache = new Map<string, Uint8Array>();
  private customLutCache = new Map<string, CubeLUT>();

  private audioCtx: AudioContext | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private audioSources = new Map<
    string,
    {
      source: MediaElementAudioSourceNode;
      gain: GainNode;
      filters?: { low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode; rumble: BiquadFilterNode };
    }
  >();
  private revAudioSlots = new Map<string, RevAudioSlot>();
  private meterBufL = new Float32Array(256);
  private meterBufR = new Float32Array(256);
  /** Called when a media element fails to load/decode in the preview (e.g. bitstream Chromium rejects). */
  onSlotError: ((asset: MediaAsset) => void) | null = null;

  init(canvas: HTMLCanvasElement): void {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) return;
    this.gl = gl;

    const vs = this.compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    this.program = prog;

    const bvs = this.compile(gl.VERTEX_SHADER, BLIT_VERT_SRC);
    const bfs = this.compile(gl.FRAGMENT_SHADER, BLIT_FRAG_SRC);
    const bprog = gl.createProgram()!;
    gl.attachShader(bprog, bvs);
    gl.attachShader(bprog, bfs);
    gl.linkProgram(bprog);
    this.blitProgram = bprog;

    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);
    this.vao = vao;

    this.lutTex = gl.createTexture();
    this.identityLut = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, this.identityLut);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([
      0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 0, 255,
      0, 0, 255, 255, 255, 0, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255,
    ]));

    gl.disable(gl.BLEND);
  }

  private ensureSceneTargets(gl: WebGL2RenderingContext): void {
    const w = gl.canvas.width || 1;
    const h = gl.canvas.height || 1;
    if (this.sceneFbos.length === 2 && this.sceneW === w && this.sceneH === h) return;
    for (const f of this.sceneFbos) gl.deleteFramebuffer(f);
    for (const t of this.sceneTexs) gl.deleteTexture(t);
    this.sceneFbos = [];
    this.sceneTexs = [];
    for (let i = 0; i < 2; i++) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.sceneFbos.push(fbo);
      this.sceneTexs.push(tex);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.sceneW = w;
    this.sceneH = h;
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl!;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  private ensureAudioGraph(): void {
    if (this.audioCtx) return;
    try {
      const ctx = new AudioContext();
      const splitter = ctx.createChannelSplitter(2);
      const aL = ctx.createAnalyser();
      const aR = ctx.createAnalyser();
      aL.fftSize = 256;
      aR.fftSize = 256;
      splitter.connect(aL, 0);
      splitter.connect(aR, 1);
      splitter.connect(ctx.destination);
      this.audioCtx = ctx;
      this.analyserL = aL;
      this.analyserR = aR;
    } catch {
      // ignore if audio unavailable
    }
  }

  sampleMeters(): { left: number; right: number } {
    if (!this.analyserL || !this.analyserR) return { left: 0, right: 0 };
    this.analyserL.getFloatTimeDomainData(this.meterBufL);
    this.analyserR.getFloatTimeDomainData(this.meterBufR);
    let pkL = 0;
    let pkR = 0;
    for (let i = 0; i < this.meterBufL.length; i++) {
      pkL = Math.max(pkL, Math.abs(this.meterBufL[i]));
      pkR = Math.max(pkR, Math.abs(this.meterBufR[i]));
    }
    return { left: Math.min(1, pkL * 1.4), right: Math.min(1, pkR * 1.4) };
  }

  syncMediaAssets(assets: MediaAsset[], clips: Clip[] = []): void {
    const desired = new Map<string, { asset: MediaAsset; url: string; kind: 'video' | 'audio' | 'image' }>();
    for (const a of assets) {
      if (a.kind === 'audio') continue;
      desired.set(a.id, { asset: a, url: mediaUrlForAsset(a), kind: a.kind });
    }
    for (const clip of clips) {
      if (clip.kind !== 'audio' || !clip.assetID) continue;
      const a = assets.find((x) => x.id === clip.assetID);
      if (!a) continue;
      const recIdx = recordingIndexForClip(a, clip);
      desired.set(audioSlotKey(a.id, recIdx), { asset: a, url: mediaUrlForAudio(a, recIdx), kind: 'audio' });
    }

    for (const [id, slot] of this.slots.entries()) {
      const want = desired.get(id);
      if (!want || slot.url !== want.url) {
        if (slot.kind === 'audio') this.disconnectAudioSource(id);
        if (slot.el instanceof HTMLMediaElement) {
          slot.el.onerror = null;
          slot.el.pause();
          slot.el.src = '';
        }
        if (slot.tex && this.gl) this.gl.deleteTexture(slot.tex);
        this.slots.delete(id);
      }
    }

    for (const [key, rev] of this.revAudioSlots) {
      if (!desired.has(key)) {
        this.disconnectAudioSource(`${key}#rev`);
        rev.el.pause();
        rev.el.src = '';
        this.revAudioSlots.delete(key);
      }
    }

    for (const [id, want] of desired) {
      if (this.slots.has(id)) continue;
      const a = want.asset;
      const url = want.url;
      if (want.kind === 'image') {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const slot: MediaSlot = { assetId: a.id, kind: 'image', el: img, ready: false, tex: null, url };
        img.onload = () => {
          slot.ready = true;
        };
        img.src = url;
        this.slots.set(id, slot);
      } else {
        const el = document.createElement(want.kind === 'audio' ? 'audio' : 'video') as HTMLVideoElement | HTMLAudioElement;
        el.preload = 'auto';
        el.crossOrigin = 'anonymous';
        if (el instanceof HTMLVideoElement) {
          el.muted = true; // Video clip audio plays via the linked audio clip!
          el.playsInline = true;
        }
        const slot: MediaSlot = { assetId: a.id, kind: want.kind, el, ready: false, tex: null, url };
        el.onloadeddata = () => {
          slot.ready = true;
          slot.failed = false;
          slot.failures = 0;
          slot.retryAt = undefined;
        };
        el.onerror = () => {
          slot.ready = false;
          if (want.kind === 'audio') {
            // A reader that fails partway is replaced and logged instead of being treated as
            // the end of the track's sound (mirrors upstream AudioStream retryLater).
            const before = slot.failures ?? 0;
            slot.failures = before + 1;
            slot.failed = true;
            const delay = audioRetryDelay(before);
            slot.retryAt = performance.now() + delay;
            console.warn(`[editroom] audio playback failed for ${a.name}; retrying in ${Math.round(delay)}ms`);
            // A missing extra-recording proxy can't be repaired by transcoding the same path.
            if (id.endsWith('#a0')) this.onSlotError?.(a);
            return;
          }
          // Some codecs/streams that ffmpeg handles fine cannot be decoded by Chromium's video
          // element (e.g. certain H.264 bitstreams). Ask the host to build a transcoded proxy.
          this.onSlotError?.(a);
        };
        el.src = url;
        this.slots.set(id, slot);
      }
    }
  }

  private ensureReversedAudioSlot(key: string, asset: MediaAsset | undefined, recording: number) {
    const existing = this.revAudioSlots.get(key);
    if (existing) return existing;
    if (!asset) return null;
    const api = (window as any).editroom;
    if (!api?.ensureReversedAudio) return null;
    const el = document.createElement('audio') as HTMLAudioElement;
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    const slot: RevAudioSlot = { el, url: '', ready: false, loading: true };
    this.revAudioSlots.set(key, slot);
    void api.ensureReversedAudio(audioSourcePath(asset, recording)).then((revPath: string | null) => {
      if (!revPath) {
        slot.loading = false;
        return;
      }
      const base = api.mediaBaseUrl as string | undefined;
      const url = base
        ? `${base}/media?path=${encodeURIComponent(revPath)}`
        : `editroom-media://local/?path=${encodeURIComponent(revPath)}`;
      slot.url = url;
      el.onloadeddata = () => {
        slot.ready = true;
        slot.loading = false;
        slot.failed = false;
        slot.failures = 0;
        slot.retryAt = undefined;
      };
      el.onerror = () => {
        slot.ready = false;
        slot.loading = false;
        const before = slot.failures ?? 0;
        slot.failures = before + 1;
        slot.failed = true;
        const delay = audioRetryDelay(before);
        slot.retryAt = performance.now() + delay;
        console.warn(`[editroom] reversed audio playback failed; retrying in ${Math.round(delay)}ms`);
      };
      el.src = url;
      el.load();
    }).catch(() => {
      slot.loading = false;
    });
    return slot;
  }

  /** Drop the old WebAudio binding when a preview element is replaced (e.g. proxy fallback). */
  private disconnectAudioSource(key: string): void {
    const es = this.audioSources.get(key);
    if (!es) return;
    try {
      es.source.disconnect();
    } catch {
      // already disconnected
    }
    try {
      es.gain.disconnect();
    } catch {
      // already disconnected
    }
    this.audioSources.delete(key);
  }

  private connectAudioSource(key: string, el: HTMLMediaElement): void {
    this.ensureAudioGraph();
    if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume();
    if (!this.audioCtx || this.audioSources.has(key)) return;
    try {
      const srcNode = this.audioCtx.createMediaElementSource(el);
      const gainNode = this.audioCtx.createGain();
      const rumble = this.audioCtx.createBiquadFilter();
      rumble.type = 'highpass';
      rumble.frequency.value = 80;
      rumble.Q.value = 0.71;
      const low = this.audioCtx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 110;
      const mid = this.audioCtx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 1;
      const high = this.audioCtx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 8000;
      srcNode.connect(rumble);
      rumble.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);
      if (this.analyserL && this.analyserR) {
        const sp = this.audioCtx.createChannelSplitter(2);
        gainNode.connect(sp);
        sp.connect(this.analyserL, 0);
        sp.connect(this.analyserR, 1);
      }
      this.audioSources.set(key, { source: srcNode, gain: gainNode, filters: { low, mid, high, rumble } });
    } catch {
      // ignore if already connected
    }
  }

  private applyClipEq(key: string, clip: Clip): void {
    const es = this.audioSources.get(key);
    if (!es?.filters) return;
    const bands = eqBands(clip.eq);
    es.filters.low.gain.value = bands.low;
    es.filters.mid.gain.value = bands.mid;
    es.filters.high.gain.value = bands.high;
    const cut = Boolean(clip.eq && clip.eq.enabled !== false && clip.eq.cutRumble);
    es.filters.rumble.frequency.value = cut ? 80 : 10;
  }

  private async ensureCustomCube(lookPath: string): Promise<CubeLUT | null> {
    if (this.customLutCache.has(lookPath)) return this.customLutCache.get(lookPath)!;
    if (!lookPath.toLowerCase().endsWith('.cube') || !window.editroom) return null;
    try {
      const txt = await window.editroom.readTextFile(lookPath);
      const parsed = parseCubeLUT(txt);
      if (parsed) this.customLutCache.set(lookPath, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  private getBakedCube(grade: ColorGrade): Uint8Array | null {
    const key = JSON.stringify(grade);
    if (this.lutCache.has(key)) return this.lutCache.get(key)!;
    let custom: CubeLUT | null = null;
    if (grade.look && grade.look.toLowerCase().endsWith('.cube')) {
      custom = this.customLutCache.get(grade.look) ?? null;
      if (!custom) void this.ensureCustomCube(grade.look);
    }
    const baked = bakeGradeCube(grade, custom);
    if (baked) {
      if (this.lutCache.size > 120) this.lutCache.clear();
      this.lutCache.set(key, baked);
    }
    return baked;
  }

  renderFrame(
    project: Project,
    playhead: number,
    playing: boolean,
    playbackRate: number,
    overlayCanvas: HTMLCanvasElement | null
  ): void {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao) return;

    this.syncMediaAssets(project.assets, project.clips);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    this.ensureSceneTargets(gl);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    // Each layer is blended into a ping-pong scene buffer so Blend modes can sample what is below.
    let sceneIdx = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbos[0]);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const activeVideoClipAssets = new Set<string>();
    const activeAudioClipAssets = new Set<string>();

    // Render video tracks bottom-to-top
    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      const probeTime = playhead + CUT_TOLERANCE;
      const clip = project.clips.find(
        (c) => c.trackID === track.id && c.kind !== 'text' && c.kind !== 'audio' && probeTime >= c.start && probeTime < c.start + c.duration
      );
      if (!clip) continue;

      if (clip.kind !== 'solid' && clip.assetID) {
        activeVideoClipAssets.add(clip.assetID);
        const slot = this.slots.get(clip.assetID);
        if (slot && slot.el instanceof HTMLVideoElement) {
          const visAsset = clip.assetID ? project.assets.find((a) => a.id === clip.assetID) : undefined;
          const targetSrcTime = clipPlaybackSourceTime(clip, playhead, visAsset?.duration);
          if (playing && !clip.freeze && !clip.reversed) {
            const rate = Math.max(0.1, Math.min(8, clip.speed * Math.abs(playbackRate)));
            if (Math.abs(slot.el.playbackRate - rate) > 0.05) slot.el.playbackRate = rate;
            const prev = this.videoSync.get(clip.assetID);
            const expected = prev && prev.clipId === clip.id
              ? prev.target + (playhead - prev.playhead) * clip.speed
              : targetSrcTime;
            // A trim/move during playback changes the clip's timeline mapping. Re-sync the element
            // immediately (instead of waiting for the 0.25s drift threshold) so pre-trim frames
            // never linger in the viewer after the trim is released.
            const mappingChanged =
              !prev || prev.clipId !== clip.id ||
              Math.abs(targetSrcTime - expected) > Math.max(0.0125, 0.25 / (project.fps || 30));
            // Looping/short clips: an ended element doesn't restart on play(), so seek it explicitly.
            if (slot.el.ended || mappingChanged || Math.abs(slot.el.currentTime - targetSrcTime) > 0.25) {
              slot.el.currentTime = targetSrcTime;
            }
            if (slot.el.paused) void slot.el.play().catch(() => undefined);
            this.videoSync.set(clip.assetID, { playhead, target: targetSrcTime, clipId: clip.id });
          } else {
            this.videoSync.delete(clip.assetID);
            if (!slot.el.paused) slot.el.pause();
            // Frame-accurate scrubbing: request the exact frame instead of accepting a stale one.
            if (Math.abs(slot.el.currentTime - targetSrcTime) > 0.001) slot.el.currentTime = targetSrcTime;
          }
        }
      }

      if (this.drawVisualClip(gl, project, clip, playhead, this.sceneFbos[1 - sceneIdx], this.sceneTexs[sceneIdx], this.sceneFbos[sceneIdx])) {
        sceneIdx = 1 - sceneIdx;
      }
    }

    // Blit the composed scene to the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    if (this.blitProgram) {
      gl.useProgram(this.blitProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTexs[sceneIdx]);
      const uScene = gl.getUniformLocation(this.blitProgram, 'uScene');
      gl.uniform1i(uScene, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Pause inactive videos
    for (const slot of this.slots.values()) {
      if (slot.kind === 'video' && slot.el instanceof HTMLVideoElement && !activeVideoClipAssets.has(slot.assetId)) {
        if (!slot.el.paused) slot.el.pause();
        this.videoSync.delete(slot.assetId);
      }
    }

    // Audio playback sync
    const anySolo = project.audioTracks.some((t) => t.solo);
    const trackMap = new Map(project.audioTracks.map((t) => [t.id, t]));
    const activeRevAudio = new Set<string>();
    for (const clip of project.clips) {
      if (clip.kind !== 'audio' || !clip.assetID) continue;
      const tr = trackMap.get(clip.trackID);
      if (!tr || tr.muted || (anySolo && !tr.solo)) continue;
      if (playhead >= clip.start && playhead < clip.start + clip.duration) {
        const audAsset = project.assets.find((a) => a.id === clip.assetID);
        const recIdx = recordingIndexForClip(audAsset, clip);
        const aKey = audioSlotKey(clip.assetID, recIdx);
        activeAudioClipAssets.add(aKey);
        const slot = this.slots.get(aKey);
        if (slot && slot.el instanceof HTMLMediaElement) {
          if (slot.failed) {
            if (playing && slot.retryAt !== undefined && performance.now() >= slot.retryAt) {
              slot.failed = false;
              slot.retryAt = undefined;
              slot.ready = false;
              try {
                slot.el.src = slot.url;
                slot.el.load();
              } catch {
                // The error handler schedules the next attempt.
              }
            }
            if (!slot.el.paused) slot.el.pause();
            continue;
          }
          const targetSrc = clipPlaybackSourceTime(clip, playhead, audAsset?.duration);
          const linearGain = Math.min(1.5, dbToLinear(clip.gainDB + tr.gainDB) * clipFadeGain(clip, playhead));
          slot.el.volume = Math.min(1, Math.max(0, linearGain));
          if (clip.reversed) {
            // Reversed audio can't be played backwards by HTMLMediaElement: play a cached whole-file
            // reversed WAV. Its time equals the monotonic source time of the reversed clip window.
            if (!slot.el.paused) slot.el.pause();
            const rev = this.ensureReversedAudioSlot(aKey, audAsset, recIdx);
            if (rev) {
              activeRevAudio.add(aKey);
              rev.el.volume = Math.min(1, Math.max(0, linearGain));
              if (rev.failed) {
                if (playing && rev.retryAt !== undefined && performance.now() >= rev.retryAt) {
                  rev.failed = false;
                  rev.retryAt = undefined;
                  rev.ready = false;
                  try {
                    rev.el.src = rev.url;
                    rev.el.load();
                  } catch {
                    // The error handler schedules the next attempt.
                  }
                }
                if (!rev.el.paused) rev.el.pause();
                continue;
              }
              if (rev.ready) {
                const key = `${aKey}#rev`;
                const targetRev = Math.max(0, Math.min(audAsset?.duration ?? rev.el.duration ?? 0, clipSourceTime(clip, playhead)));
                if (playing) {
                  this.connectAudioSource(key, rev.el);
                  this.applyClipEq(key, clip);
                  const rate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));
                  if (Math.abs(rev.el.playbackRate - rate) > 0.05) rev.el.playbackRate = rate;
                  if (rev.el.ended || Math.abs(rev.el.currentTime - targetRev) > 0.25) rev.el.currentTime = targetRev;
                  if (rev.el.paused) void rev.el.play().catch(() => undefined);
                } else {
                  if (!rev.el.paused) rev.el.pause();
                  if (Math.abs(rev.el.currentTime - targetRev) > 0.001) rev.el.currentTime = targetRev;
                }
              }
            }
          } else if (playing) {
            this.connectAudioSource(aKey, slot.el);
            this.applyClipEq(aKey, clip);
            const rate = Math.max(0.25, Math.min(4, clip.speed * Math.abs(playbackRate)));
            if (Math.abs(slot.el.playbackRate - rate) > 0.05) slot.el.playbackRate = rate;
            if (slot.el.ended || Math.abs(slot.el.currentTime - targetSrc) > 0.25) slot.el.currentTime = targetSrc;
            if (slot.el.paused) void slot.el.play().catch(() => undefined);
          } else if (!slot.el.paused) {
            slot.el.pause();
          }
        }
      }
    }

    for (const [id, slot] of this.slots.entries()) {
      if (slot.kind === 'audio' && slot.el instanceof HTMLMediaElement && !activeAudioClipAssets.has(id)) {
        if (!slot.el.paused) slot.el.pause();
      }
    }
    for (const [key, rev] of this.revAudioSlots) {
      if (!activeRevAudio.has(key) && !rev.el.paused) rev.el.pause();
    }

    // 2D Overlay for Titles & Captions
    if (overlayCanvas) {
      this.drawOverlay2D(project, playhead, overlayCanvas);
    }
  }

  private drawVisualClip(
    gl: WebGL2RenderingContext,
    project: Project,
    clip: Clip,
    playhead: number,
    targetFbo: WebGLFramebuffer,
    baseTex: WebGLTexture,
    baseFbo: WebGLFramebuffer
  ): boolean {
    const prog = this.program!;
    gl.useProgram(prog);
    const uScale = gl.getUniformLocation(prog, 'uScale');
    const uOffset = gl.getUniformLocation(prog, 'uOffset');
    const uTex = gl.getUniformLocation(prog, 'uTex');
    const uLut = gl.getUniformLocation(prog, 'uLut');
    const uUseLut = gl.getUniformLocation(prog, 'uUseLut');
    const uAlpha = gl.getUniformLocation(prog, 'uAlpha');
    const uDipBlack = gl.getUniformLocation(prog, 'uDipBlack');
    const uWipeX = gl.getUniformLocation(prog, 'uWipeX');
    const uSolidColor = gl.getUniformLocation(prog, 'uSolidColor');
    const uIsSolid = gl.getUniformLocation(prog, 'uIsSolid');
    const uBaseTex = gl.getUniformLocation(prog, 'uBaseTex');
    const uUseBase = gl.getUniformLocation(prog, 'uUseBase');
    const uBlendMode = gl.getUniformLocation(prog, 'uBlendMode');
    const uBlendOpacity = gl.getUniformLocation(prog, 'uBlendOpacity');
    const uGrain = gl.getUniformLocation(prog, 'uGrain');
    const uSeed = gl.getUniformLocation(prog, 'uSeed');

    const scale = clip.transform?.scale ?? 1;
    let aspectScaleX = scale;
    let aspectScaleY = scale;

    if (clip.kind === 'solid') {
      // Solid clips have no picture texture: clear slice 0 so last frame's scene texture can't
      // form a feedback loop with the bound framebuffer.
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.uniform1i(uTex, 0);
      gl.uniform1i(uIsSolid, 1);
      gl.uniform4f(uSolidColor, clip.color.r, clip.color.g, clip.color.b, clip.color.a);
    } else {
      const slot = clip.assetID ? this.slots.get(clip.assetID) : undefined;
      if (!slot || !slot.ready) return false;
      let mediaW = project.width;
      let mediaH = project.height;
      let uploadVideoFrame = true;
      if (slot.el instanceof HTMLVideoElement) {
        if (slot.el.readyState < 2) {
          // While a trim/seek is decoding, keep showing the last uploaded frame instead of
          // returning false (which flashes the empty scene / flickers on trim release).
          if (!slot.tex) return false;
          uploadVideoFrame = false;
        }
        mediaW = slot.el.videoWidth || project.width;
        mediaH = slot.el.videoHeight || project.height;
      } else if (slot.el instanceof HTMLImageElement) {
        mediaW = slot.el.naturalWidth || project.width;
        mediaH = slot.el.naturalHeight || project.height;
      }

      const seqAspect = project.width / Math.max(1, project.height);
      const medAspect = mediaW / Math.max(1, mediaH);
      if (medAspect > seqAspect) {
        aspectScaleY = scale * (seqAspect / medAspect);
      } else {
        aspectScaleX = scale * (medAspect / seqAspect);
      }

      if (!slot.tex) {
        slot.tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, slot.tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, slot.tex);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, slot.tex);
      if (uploadVideoFrame) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, slot.el as any);
      }
      gl.uniform1i(uTex, 0);
      gl.uniform1i(uIsSolid, 0);
    }

    const offsetX = clip.transform?.x ?? 0;
    const offsetY = clip.transform?.y ?? 0;
    gl.uniform2f(uScale, aspectScaleX, aspectScaleY);
    gl.uniform2f(uOffset, offsetX, offsetY);
    // A fitted clip that leaves even one row/column exposed must composite
    // over the track below (or black), never over stale pixels from a reused
    // ping-pong buffer. Only a quad that really spans the canvas can skip
    // seeding the target from the base.
    const coversCanvas = layerCoversCanvas(aspectScaleX, aspectScaleY, offsetX, offsetY);

    // Baked 32^3 LUT
    const baked = clip.grade && !clip.grade.off ? this.getBakedCube(clip.grade) : null;
    gl.activeTexture(gl.TEXTURE1);
    if (baked && this.lutTex) {
      gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGBA8,
        GRADE_CUBE_DIMENSION,
        GRADE_CUBE_DIMENSION,
        GRADE_CUBE_DIMENSION,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        baked
      );
      gl.uniform1i(uUseLut, 1);
    } else {
      gl.bindTexture(gl.TEXTURE_3D, this.identityLut);
      gl.uniform1i(uUseLut, 0);
    }
    gl.uniform1i(uLut, 1);

    // Alpha fades & transitions
    let alpha = clipFadeGain(clip, playhead);
    let dipBlack = 0;
    let wipeX = 0;
    if (clip.transitionIn && clip.transitionIn.duration > 0.01) {
      const p = Math.min(1, Math.max(0, (playhead - clip.start) / clip.transitionIn.duration));
      if (p < 1) {
        if (clip.transitionIn.kind === 'dissolve') alpha *= p;
        else if (clip.transitionIn.kind === 'dipToBlack') dipBlack = 1 - p;
        else if (clip.transitionIn.kind === 'wipe') wipeX = 1 - p;
      }
    }
    gl.uniform1f(uAlpha, alpha);
    gl.uniform1f(uDipBlack, dipBlack);
    gl.uniform1f(uWipeX, wipeX);

    // Scene below this layer (for Blend modes)
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, baseTex);
    gl.uniform1i(uBaseTex, 2);
    gl.uniform1i(uUseBase, 1);
    const blendOn = blendIsActive(clip.blend);
    gl.uniform1i(uBlendMode, blendOn ? (BLEND_MODE_INDEX[clip.blend!.mode] ?? 0) : 0);
    gl.uniform1f(uBlendOpacity, blendOn ? Math.max(0, Math.min(100, clip.blend!.opacity)) / 100 : 1);

    // Film grain (before the grade, matching the preview/export look)
    const gr = grainIsActive(clip.grain) ? clip.grain! : null;
    gl.uniform4f(
      uGrain,
      gr ? Math.max(0, Math.min(100, gr.amount)) / 100 : 0,
      gr ? Math.max(0, Math.min(100, gr.size)) / 100 : 0,
      gr ? Math.max(0, Math.min(100, gr.roughness)) / 100 : 0,
      gr ? Math.max(0, Math.min(100, gr.chroma ?? 10)) / 100 : 0
    );
    gl.uniform1f(uSeed, Math.floor(playhead * (project.fps || 30)) * 1.37 + 3.1);

    if (!coversCanvas) {
      // Fill exposed rows/columns with the layer below (or the cleared black
      // scene) before drawing the fitted quad. The target ping-pong buffer can
      // still hold an earlier frame when there are three or more layers.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, baseFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targetFbo);
      gl.blitFramebuffer(
        0, 0, gl.canvas.width, gl.canvas.height,
        0, 0, gl.canvas.width, gl.canvas.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST
      );
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  private drawOverlay2D(project: Project, playhead: number, canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const scale = h / 1080;

    for (const track of project.videoTracks) {
      if (track.hidden) continue;
      for (const clip of project.clips) {
        if (clip.trackID !== track.id || clip.kind !== 'text') continue;
        if (playhead < clip.start || playhead >= clip.start + clip.duration) continue;

        const alpha = clipFadeGain(clip, playhead);
        ctx.save();
        ctx.globalAlpha = alpha;
        const ts = clip.text;
        const pxSize = Math.max(10, ts.size * scale);
        ctx.font = `${ts.italic ? 'italic ' : ''}${ts.bold ? '700' : '400'} ${pxSize}px "${ts.fontName || 'Segoe UI'}", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const lines = (ts.string || '').split('\n');
        const lineHeight = pxSize * 1.22;
        const baseY = ts.y * h - ((lines.length - 1) * lineHeight) / 2;
        const cx = ts.x * w;
        const fillStyle = `rgba(${Math.round(ts.color.r * 255)},${Math.round(ts.color.g * 255)},${Math.round(ts.color.b * 255)},${ts.color.a})`;

        const drawLine = (line: string, ly: number, mode: 'fill' | 'stroke') => {
          const trackingPx = ((ts.tracking ?? 0) / 100) * pxSize;
          if (Math.abs(trackingPx) < 0.01) {
            if (mode === 'fill') ctx.fillText(line, cx, ly);
            else ctx.strokeText(line, cx, ly);
            return;
          }
          // Letter tracking: draw glyph by glyph so spacing can be widened/narrowed.
          const chars = Array.from(line);
          const widths = chars.map((ch) => ctx.measureText(ch).width);
          const total = widths.reduce((a, b) => a + b, 0) + trackingPx * Math.max(0, chars.length - 1);
          let x = cx - total / 2;
          const prevAlign = ctx.textAlign;
          ctx.textAlign = 'left';
          for (let i = 0; i < chars.length; i++) {
            if (mode === 'fill') ctx.fillText(chars[i], x, ly);
            else ctx.strokeText(chars[i], x, ly);
            x += widths[i] + trackingPx;
          }
          ctx.textAlign = prevAlign;
        };
        lines.forEach((line, idx) => {
          const ly = baseY + idx * lineHeight;
          if (ts.shadow?.on) {
            // Single drop shadow behind the glyph (matches ASS shadow layer); reset before stroke/fill.
            const angle = ((ts.shadow.angle ?? 180) * Math.PI) / 180;
            ctx.shadowColor = `rgba(${Math.round(ts.shadow.color.r * 255)},${Math.round(ts.shadow.color.g * 255)},${Math.round(ts.shadow.color.b * 255)},${ts.shadow.opacity})`;
            ctx.shadowBlur = ts.shadow.blur * scale;
            ctx.shadowOffsetX = Math.sin(angle) * ts.shadow.distance * scale;
            ctx.shadowOffsetY = -Math.cos(angle) * ts.shadow.distance * scale;
            ctx.fillStyle = fillStyle;
            drawLine(line, ly, 'fill');
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 0;
          }
          if (ts.outline?.on && ts.outline.width > 0) {
            ctx.lineWidth = ts.outline.width * scale;
            ctx.strokeStyle = `rgba(${Math.round(ts.outline.color.r * 255)},${Math.round(ts.outline.color.g * 255)},${Math.round(ts.outline.color.b * 255)},${ts.outline.color.a})`;
            drawLine(line, ly, 'stroke');
          }
          ctx.fillStyle = fillStyle;
          drawLine(line, ly, 'fill');
        });
        ctx.restore();
      }
    }

    // Captions Track
    if (project.captionStyle.enabled && !project.captionStyle.hidden) {
      const cue = project.captions.find((c) => playhead >= c.start && playhead <= c.end);
      if (cue) {
        const cs = project.captionStyle;
        ctx.save();
        const pxSize = Math.max(14, cs.size * scale);
        const fam = cs.fontName || 'Segoe UI';
        ctx.font = `700 ${pxSize}px "${fam}", sans-serif`;
        ctx.textBaseline = 'middle';
        const cy = cs.position * h;
        const words = cue.words && cue.words.length > 0
          ? cue.words
          : [{ word: cue.text, start: cue.start, end: cue.end }];
        const trackPx = ((cs.tracking ?? 0) / 100) * pxSize;
        const gap = pxSize * 0.28 + trackPx;
        const widths = words.map((wd) => {
          if (Math.abs(trackPx) < 0.01) return ctx.measureText(wd.word).width;
          return Array.from(wd.word).reduce((a, ch) => a + ctx.measureText(ch).width, 0) + trackPx * Math.max(0, Array.from(wd.word).length - 1);
        });
        const totalW = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, words.length - 1);
        const align = cs.align ?? 'center';
        const across = cs.x ?? (align === 'left' ? 0.07 : align === 'right' ? 0.93 : 0.5);
        const anchorX = across * w;
        const boxLeft = align === 'left' ? anchorX : align === 'right' ? anchorX - totalW : anchorX - totalW / 2;

        // Subtle pill background
        ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
        const padX = pxSize * 0.45;
        const padY = pxSize * 0.25;
        ctx.beginPath();
        ctx.roundRect(boxLeft - padX, cy - pxSize / 2 - padY, totalW + padX * 2, pxSize + padY * 2, 8 * scale);
        ctx.fill();

        let cursorX = boxLeft;
        ctx.textAlign = 'left';
        const shadowOn = cs.shadow?.on;
        if (shadowOn && cs.shadow) {
          const ang = ((cs.shadow.angle ?? 180) * Math.PI) / 180;
          ctx.shadowColor = `rgba(${Math.round(cs.shadow.color.r * 255)},${Math.round(cs.shadow.color.g * 255)},${Math.round(cs.shadow.color.b * 255)},${cs.shadow.opacity})`;
          ctx.shadowBlur = cs.shadow.blur * scale;
          ctx.shadowOffsetX = Math.sin(ang) * cs.shadow.distance * scale;
          ctx.shadowOffsetY = -Math.cos(ang) * cs.shadow.distance * scale;
        }
        const drawWord = (text: string, x0: number, y0: number) => {
          if (Math.abs(trackPx) < 0.01) {
            ctx.fillText(text, x0, y0);
            return;
          }
          let x = x0;
          for (const ch of Array.from(text)) {
            ctx.fillText(ch, x, y0);
            x += ctx.measureText(ch).width + trackPx;
          }
        };
        words.forEach((wd, i) => {
          const isActive = cs.highlight && playhead >= wd.start && playhead <= wd.end;
          ctx.fillStyle = isActive ? '#FF4A1C' : '#F2F2F0';
          drawWord(wd.word, cursorX, cy);
          cursorX += widths[i] + gap;
        });
        ctx.restore();
      }
    }
  }
}
