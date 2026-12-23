import { describe, expect, it } from 'vitest';
import { audioRetryDelay } from '../src/shared/playbackResilience';
import { SCOPE_SIZE, createScopeTraces, readScopes, scopePlace, scopeTarget, scopeWeights } from '../src/shared/videoScopes';

describe('Video scopes (upstream 1b75293 / a714116)', () => {
  it('uses Rec.709 for SDR and Rec.2020 weights for HDR', () => {
    expect(scopeWeights(false)).toEqual({ r: 54, b: 19 });
    expect(scopeWeights(true)).toEqual({ r: 67, b: 15 });
  });

  it('places neutral and primary colours like the upstream scopes', () => {
    const grey = scopePlace(128, 128, 128);
    expect(grey).toEqual({ y: 128, column: 128, row: 127 });

    const red = scopePlace(255, 0, 0, scopeWeights(false));
    expect(red).toEqual({ y: 53, column: 100, row: 0 });
    const redHdr = scopePlace(255, 0, 0, scopeWeights(true));
    expect(redHdr).toEqual({ y: 66, column: 93, row: 0 });

    const white = scopeTarget(255, 255, 255, false);
    expect(white.x).toBeCloseTo(128 / 255, 6);
    expect(white.y).toBeCloseTo(127 / 255, 6);
    expect(createScopeTraces().size).toBe(SCOPE_SIZE);
  });

  it('builds waveform, RGB parade and vectorscope traces from sampled pixels', () => {
    const black = new Uint8ClampedArray(4 * 4); // 4×1 opaque black pixels (alpha ignored)
    for (let i = 3; i < black.length; i += 4) black[i] = 255;
    const traces = readScopes(black, 4, 1);
    expect(traces.waveform).toHaveLength(SCOPE_SIZE * SCOPE_SIZE);
    // Every black sample lands on the bottom luminance row at its own column.
    for (let x = 0; x < 4; x++) expect(traces.waveform[255 * 256 + x]).toBe(80);
    expect(traces.waveform[255 * 256 + 4]).toBe(0);
    // Parade: black at the bottom row of each third (x/3 → 0,0,0,1).
    expect(traces.parade[255 * 256 + 0]).toBe(120);
    expect(traces.parade[255 * 256 + 1]).toBe(80);
    expect(traces.parade[255 * 256 + 85]).toBe(120);
    expect(traces.parade[255 * 256 + 170]).toBe(120);
    // Vectorscope: four identical hits on the neutral point brighten once per hit (+3).
    expect(traces.vectorscope[127 * 256 + 128]).toBe(80 + 3 * 3);

    const white = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255]);
    const light = readScopes(white, 2, 1);
    expect(light.waveform[0]).toBe(80);
    expect(light.waveform[1]).toBe(80);
    expect(light.waveform[2]).toBe(0);
    expect(light.parade[0]).toBe(100);
    expect(light.parade[85]).toBe(100);
    expect(light.parade[170]).toBe(100);
    expect(light.vectorscope[127 * 256 + 128]).toBe(83);
    expect(light.waveform[255 * 256]).toBe(0);
  });
});

describe('Preview audio retry backoff (upstream b8a8599)', () => {
  it('retries quickly then backs off to four seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(audioRetryDelay)).toEqual([50, 250, 500, 1000, 2000, 4000, 4000]);
  });
});
