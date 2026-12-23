export interface ScopeWeights {
  r: number;
  b: number;
}

export interface ScopePoint {
  y: number;
  column: number;
  row: number;
}

export interface ScopeTraces {
  /** Side of the square trace buffers (256, as in the macOS upstream). */
  size: number;
  /** 256×256 white-on-black luminance traces, Uint8Array row-major. */
  waveform: Uint8Array;
  parade: Uint8Array;
  vectorscope: Uint8Array;
}

export const SCOPE_SIZE = 256;

/** Rec.2020 for HDR (67, 15), Rec.709 for SDR (54, 19); green takes the rest. */
export function scopeWeights(hdr = false): ScopeWeights {
  return hdr ? { r: 67, b: 15 } : { r: 54, b: 19 };
}

export function scopePlace(r: number, g: number, b: number, weights: ScopeWeights = scopeWeights(false)): ScopePoint {
  const y = (weights.r * r + (256 - weights.r - weights.b) * g + weights.b * b) >> 8;
  const column = Math.min(255, 128 + Math.trunc(((b - y) * 128) / (256 - weights.b)));
  const row = Math.max(0, 127 - Math.trunc(((r - y) * 128) / (256 - weights.r)));
  return { y, column, row };
}

/** A colour's place in the square vectorscope, 0..1 from the top-left. */
export function scopeTarget(r: number, g: number, b: number, hdr = false): { x: number; y: number } {
  const at = scopePlace(r, g, b, scopeWeights(hdr));
  return { x: at.column / 255, y: at.row / 255 };
}

export function createScopeTraces(): ScopeTraces {
  const n = SCOPE_SIZE * SCOPE_SIZE;
  return {
    size: SCOPE_SIZE,
    waveform: new Uint8Array(n),
    parade: new Uint8Array(n),
    vectorscope: new Uint8Array(n),
  };
}

function hit(buf: Uint8Array, index: number, more = 20): void {
  const current = buf[index];
  buf[index] = current === 0 ? 80 : Math.min(255, current + more);
}

/**
 * Reads the sampled frame (RGBA bytes, e.g. 256×144) into waveform, RGB
 * parade and vectorscope traces. Mirrors upstream VideoScopes.read for SDR
 * frames; HDR weights are kept for parity but the Windows compositor is SDR.
 */
export function readScopes(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  hdr = false,
  out: ScopeTraces = createScopeTraces()
): ScopeTraces {
  out.waveform.fill(0);
  out.parade.fill(0);
  out.vectorscope.fill(0);
  const weights = scopeWeights(hdr);
  const side = out.size;
  const thirdWidth = Math.trunc(side / 3);
  for (let sy = 0; sy < height; sy++) {
    const rowBase = sy * width * 4;
    for (let x = 0; x < width; x++) {
      const p = rowBase + x * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const at = scopePlace(r, g, b, weights);
      hit(out.waveform, (255 - at.y) * side + Math.min(side - 1, x));
      const col = Math.min(side - 1, Math.trunc(x / 3));
      hit(out.parade, (255 - r) * side + col);
      hit(out.parade, (255 - g) * side + col + thirdWidth);
      hit(out.parade, (255 - b) * side + col + thirdWidth * 2);
      hit(out.vectorscope, at.row * side + at.column, 3);
    }
  }
  return out;
}
