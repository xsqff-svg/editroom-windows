import { describe, expect, it } from 'vitest';
import { detectVisionModel, parseContentTags } from '../electron/visionTag';
import { createDefaultProject } from '../src/shared/types';

describe('vision content tagging helpers', () => {
  it('parses messy multilingual replies into clean deduped keywords', () => {
    const reply = [
      '1. 彩条, color bars',
      '2、测试信号; test signal',
      '3) 几何图形 / geometric shapes',
      '"color bars"',
      '  纯色，solid color\n蓝色渐变 blue gradient',
    ].join('\n');
    const tags = parseContentTags(reply);
    expect(tags).toContain('彩条');
    expect(tags).toContain('color bars');
    expect(tags).toContain('geometric shapes');
    expect(tags).toContain('solid color');
    expect(tags.some((t) => /blue gradient/i.test(t))).toBe(true);
    // dedupe (case-insensitive) + numbering stripped
    expect(tags.filter((t) => t.toLowerCase() === 'color bars').length).toBe(1);
    expect(tags.some((t) => /^\d+[.)]/.test(t))).toBe(false);
  });

  it('accepts JSON array answers and caps the list', () => {
    const many = Array.from({ length: 45 }, (_, i) => `关键词${i}`);
    const tags = parseContentTags(JSON.stringify(many));
    expect(tags.length).toBe(30);
    expect(tags[0]).toBe('关键词0');
    expect(parseContentTags('')).toEqual([]);
  });

  it('returns null when the vision endpoint is unreachable', async () => {
    const model = await detectVisionModel('http://127.0.0.1:9/v1');
    expect(model).toBeNull();
  });

  it('rejects audio-only assets before contacting any endpoint', async () => {
    const proj = createDefaultProject('AudioOnly');
    const asset = {
      id: 'A1',
      path: 'D:/nope.mp3',
      name: 'song.mp3',
      kind: 'audio' as const,
      duration: 10,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    };
    proj.assets.push(asset);
    await expect(
      (await import('../electron/visionTag')).tagAssetContents(asset, { baseUrl: 'http://127.0.0.1:9/v1' })
    ).rejects.toThrow(/audio only/i);
  });
});
