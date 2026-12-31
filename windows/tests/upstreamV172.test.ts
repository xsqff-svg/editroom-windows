import { describe, expect, it } from 'vitest';
import { layerCoversCanvas } from '../src/shared/canvasCoverage';

describe('upstream v1.7.2: fitted layer coverage', () => {
  const canvasW = 1280;
  const canvasH = 720;
  const seqAspect = canvasW / canvasH;
  const fitted = (w: number, h: number, scale = 1) => {
    const media = w / h;
    return media > seqAspect
      ? { sx: scale, sy: scale * (seqAspect / media) }
      : { sx: scale * (media / seqAspect), sy: scale };
  };

  it('an exactly matching decoded frame covers the canvas', () => {
    const { sx, sy } = fitted(1280, 720);
    expect(layerCoversCanvas(sx, sy)).toBe(true);
  });

  it('nearly matching frames expose rows or columns instead of being treated as full-frame', () => {
    const wide = fitted(1282, 718);
    expect(wide.sy).toBeLessThan(1);
    expect(layerCoversCanvas(wide.sx, wide.sy)).toBe(false);

    const narrow = fitted(1276, 720);
    expect(narrow.sx).toBeLessThan(1);
    expect(layerCoversCanvas(narrow.sx, narrow.sy)).toBe(false);
  });

  it('scaled or offset layers must still span the whole canvas', () => {
    expect(layerCoversCanvas(1.01, 1.01, 0, 0)).toBe(true);
    expect(layerCoversCanvas(1.01, 1.01, 0.01, 0)).toBe(false);
    expect(layerCoversCanvas(1.02, 1.02, 0.01, 0.01)).toBe(true);
    expect(layerCoversCanvas(1, 1, 0.001, 0)).toBe(false);
    expect(layerCoversCanvas(0, 1)).toBe(false);
    expect(layerCoversCanvas(-1, 1)).toBe(false);
    expect(layerCoversCanvas(Number.NaN, 1)).toBe(false);
  });
});
