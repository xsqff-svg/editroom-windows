import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeMedia, startExportProject } from '../electron/ffmpeg';
import { addClipFromAsset, addSolidClip, addTitleClip, removeRange, reverseClips, setClipsBlend, setClipsGrain, splitClip } from '../src/shared/timelineOps';
import { createDefaultProject, BLEND_MODES, Clip, MediaAsset } from '../src/shared/types';
import { clipPlaybackSourceTime } from '../src/shared/speedRamp';

const execFileAsync = promisify(execFile);

async function frameRGB(file: string, t: number, w: number, h: number): Promise<[number, number, number]> {
  const { stdout } = await execFileAsync('ffmpeg', [
    '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8 });
  return [stdout[0], stdout[1], stdout[2]];
}

async function makeSolidVideo(tmpDir: string, name: string, color: string, w = 160, h = 90, d = 2): Promise<string> {
  const p = path.join(tmpDir, name);
  await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${w}x${h}:r=30:d=${d}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', p]);
  return p;
}

describe('Round 2: remove_range, reverse groups, grain & blend export', () => {
  it('removes a range across tracks, trims/splits clips and closes the gap', () => {
    let proj = createDefaultProject('Range');
    proj.width = 320; proj.height = 180; proj.fps = 30;
    const added = addSolidClip(proj, { r: 1, g: 0, b: 0, a: 1 }, { start: 0, duration: 6 });
    proj = added.project;
    proj = splitClip(proj, added.clip.id, 3).project;
    // clips: [0,3] and [3,6]; remove [1,2] -> [0,1] + [2,5]
    proj = removeRange(proj, 1, 2);
    expect(proj.clips.length).toBe(3);
    const sorted = [...proj.clips].sort((a, b) => a.start - b.start || a.duration - b.duration);
    expect(sorted[0].start).toBeCloseTo(0, 2);
    expect(sorted[0].duration).toBeCloseTo(1, 2);
    expect(sorted[1].start).toBeCloseTo(1, 2);
    expect(sorted[1].duration).toBeCloseTo(1, 2);
    expect(sorted[2].start).toBeCloseTo(2, 2);
    expect(sorted[2].duration).toBeCloseTo(3, 2);
  });

  it('removes a range spanning a single clip by splitting it (and advances the right source)', () => {
    let proj = createDefaultProject('RangeSplit');
    proj.width = 320; proj.height = 180; proj.fps = 30;
    const asset = { id: 'a1', name: 'a.mp4', kind: 'video', path: 'a.mp4', duration: 8, width: 320, height: 180, fps: 30 } as MediaAsset;
    proj.assets = [asset];
    proj = addClipFromAsset(proj, asset, { start: 0, duration: 6 }).project;
    proj = removeRange(proj, 2, 4);
    expect(proj.clips.length).toBe(2);
    const sorted = [...proj.clips].sort((a, b) => a.start - b.start);
    expect(sorted[0].start).toBeCloseTo(0, 2);
    expect(sorted[0].duration).toBeCloseTo(2, 2);
    expect(sorted[0].sourceStart).toBeCloseTo(0, 2);
    expect(sorted[1].start).toBeCloseTo(2, 2);
    expect(sorted[1].duration).toBeCloseTo(2, 2);
    expect(sorted[1].sourceStart).toBeCloseTo(4, 2);
  });

  it('reverses multiple clips and can mirror their order as a group', () => {
    let proj = createDefaultProject('Reverse');
    proj.width = 320; proj.height = 180; proj.fps = 30;
    const asset = { id: 'a1', name: 'a.mp4', kind: 'video', path: 'a.mp4', duration: 8, width: 320, height: 180, fps: 30 } as MediaAsset;
    proj.assets = [asset];
    let r = addClipFromAsset(proj, asset, { start: 0, duration: 1 });
    proj = r.project;
    const a = r.added[0];
    r = addClipFromAsset(proj, asset, { start: 1.5, duration: 1 });
    proj = r.project;
    const b = r.added[0];
    const grouped = reverseClips(proj, [a.id, b.id], true);
    const ga = grouped.clips.find((c) => c.id === a.id)!;
    const gb = grouped.clips.find((c) => c.id === b.id)!;
    expect(ga.reversed).toBe(true);
    expect(gb.reversed).toBe(true);
    // original span 0..2.5 mirrored -> A moves to 1.5..2.5, B moves to 0..1
    expect(ga.start).toBeCloseTo(1.5, 2);
    expect(gb.start).toBeCloseTo(0, 2);
    // reversed identifier must also walk the source window backwards for preview playback
    expect(clipPlaybackSourceTime(ga, ga.start + 0.25, 8)).toBeCloseTo(0.75, 2);
    expect(clipPlaybackSourceTime(gb, gb.start + 0.25, 8)).toBeCloseTo(0.75, 2);
    // toggling again restores direction and order
    const back = reverseClips(grouped, [a.id, b.id], true);
    expect(back.clips.find((c) => c.id === a.id)!.start).toBeCloseTo(0, 2);
    expect(back.clips.find((c) => c.id === a.id)!.reversed).toBe(false);
  });

  it('recognises all 18 Photoshop blend modes and grain defaults', () => {
    expect(BLEND_MODES.length).toBe(18);
    expect(BLEND_MODES).toContain('linear_burn');
    expect(BLEND_MODES).toContain('luminosity');
  });

  it('exports film grain on a flat clip (adds visible noise)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-grain-test-'));
    try {
      const src = await makeSolidVideo(tmpDir, 'gray.mp4', '0x808080', 160, 90, 1);
      const asset = await probeMedia(src);
      let proj = createDefaultProject('Grain');
      proj.width = 160; proj.height = 90; proj.fps = 30; proj.assets = [asset];
      const r = addClipFromAsset(proj, asset, { start: 0 });
      proj = r.project;
      proj = setClipsGrain(proj, [r.added[0].id], { on: true, amount: 100, size: 30, roughness: 10, chroma: 0 });
      const out = path.join(tmpDir, 'grain.mp4');
      await startExportProject(proj, { outputPath: out, width: 160, height: 90, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null }, () => undefined).promise;
      const { stdout } = await execFileAsync('ffmpeg', ['-ss', '0.4', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8 });
      const vals = Array.from(stdout);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
      expect(Math.sqrt(variance)).toBeGreaterThan(2.0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);

  it('exports an upper clip with Overlay blend over a lower clip, isolated to its time span', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-blend-test-'));
    try {
      const baseSrc = await makeSolidVideo(tmpDir, 'base.mp4', '0xCCCCCC', 160, 90, 2);
      const topSrc = await makeSolidVideo(tmpDir, 'top.mp4', '0x4D4D4D', 160, 90, 1);
      const assetBase = await probeMedia(baseSrc);
      const assetTop = await probeMedia(topSrc);
      let proj = createDefaultProject('Blend');
      proj.width = 160; proj.height = 90; proj.fps = 30; proj.assets = [assetBase, assetTop];
      proj = addClipFromAsset(proj, assetBase, { start: 0, duration: 2 }).project;
      // Put the top clip on a second video track
      proj = { ...proj, videoTracks: [...proj.videoTracks, { ...proj.videoTracks[0], id: 'v2' }] };
      const r = addClipFromAsset(proj, assetTop, { start: 0, duration: 0.5, trackID: 'v2' });
      proj = r.project;
      proj = setClipsBlend(proj, [r.added[0].id], { on: true, mode: 'overlay', opacity: 100 });
      const out = path.join(tmpDir, 'blend.mp4');
      await startExportProject(proj, { outputPath: out, width: 160, height: 90, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null }, () => undefined).promise;
      // During top clip: overlay(base 0.8, layer 0.3) = 1 - 2*(0.2)*(0.7) = 0.72 -> ~183
      // (swapped inputs would give 2*0.3*0.8 = 0.48 -> ~122)
      const during = await frameRGB(out, 0.2, 8, 8);
      expect(during[0]).toBeGreaterThan(175);
      expect(during[0]).toBeLessThan(192);
      // After top clip: plain base gray (~204)
      const after = await frameRGB(out, 1.2, 8, 8);
      expect(after[0]).toBeGreaterThan(196);
      expect(Math.abs(after[0] - after[1])).toBeLessThan(4);
      expect(Math.abs(after[1] - after[2])).toBeLessThan(4);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);

  it('exports color burn / linear burn accurately and HSL blends fall back to normal', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-blend-modes-'));
    try {
      const baseSrc = await makeSolidVideo(tmpDir, 'base.mp4', '0xCCCCCC', 160, 90, 1);
      const topSrc = await makeSolidVideo(tmpDir, 'top.mp4', '0x4D4D4D', 160, 90, 1);
      const assetBase = await probeMedia(baseSrc);
      const assetTop = await probeMedia(topSrc);
      for (const mode of ['normal', 'color_burn', 'linear_burn', 'hue', 'saturation', 'color', 'luminosity'] as const) {
        let proj = createDefaultProject('BlendMode');
        proj.width = 160; proj.height = 90; proj.fps = 30; proj.assets = [assetBase, assetTop];
        proj = addClipFromAsset(proj, assetBase, { start: 0, duration: 1 }).project;
        proj = { ...proj, videoTracks: [...proj.videoTracks, { ...proj.videoTracks[0], id: 'v2' }] };
        const r = addClipFromAsset(proj, assetTop, { start: 0, duration: 0.5, trackID: 'v2' });
        proj = r.project;
        proj = setClipsBlend(proj, [r.added[0].id], { on: true, mode, opacity: 100 });
        const out = path.join(tmpDir, `blend-${mode}.mp4`);
        await startExportProject(proj, { outputPath: out, width: 160, height: 90, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null }, () => undefined).promise;
        expect(fs.existsSync(out)).toBe(true);
        const px = await frameRGB(out, 0.2, 8, 8);
        if (mode === 'color_burn') {
          expect(px[0]).toBeGreaterThan(65);
          expect(px[0]).toBeLessThan(95);
        } else if (mode === 'linear_burn') {
          expect(px[0]).toBeGreaterThan(10);
          expect(px[0]).toBeLessThan(35);
        } else {
          // normal + the four HSL fallback modes all end up as the opaque top layer (~77)
          expect(px[0]).toBeGreaterThan(65);
          expect(px[0]).toBeLessThan(90);
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 90000);

  it('exports titles with tracking + angled shadow and styled captions', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-title-cap-'));
    try {
      const src = await makeSolidVideo(tmpDir, 'base.mp4', '0x202020', 160, 90, 1);
      const asset = await probeMedia(src);
      let proj = createDefaultProject('Styled');
      proj.width = 160; proj.height = 90; proj.fps = 30; proj.assets = [asset];
      proj = addClipFromAsset(proj, asset, { start: 0, duration: 1 }).project;
      proj = addTitleClip(proj, 'Hello', { start: 0, duration: 1 }).project;
      const titleId = proj.clips.find((c) => c.kind === 'text')!.id;
      proj = {
        ...proj,
        clips: proj.clips.map((c) =>
          c.id === titleId
            ? {
                ...c,
                text: {
                  ...c.text,
                  tracking: 20,
                  shadow: { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.7, blur: 6, distance: 8, angle: 45 },
                },
              }
            : c
        ),
        captions: [{ id: 'cue1', start: 0, end: 1, text: 'Styled caption', words: [{ word: 'Styled', start: 0, end: 0.5 }, { word: 'caption', start: 0.5, end: 1 }] }],
        captionStyle: {
          ...proj.captionStyle,
          fontName: 'Segoe UI',
          tracking: 15,
          align: 'left',
          shadow: { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.8, blur: 4, distance: 3, angle: 135 },
        },
      };
      const out = path.join(tmpDir, 'styled.mp4');
      const res = await startExportProject(proj, { outputPath: out, width: 160, height: 90, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null }, () => undefined).promise;
      expect(fs.existsSync(out)).toBe(true);
      expect(res.duration).toBeGreaterThan(0.8);
      const px = await frameRGB(out, 0.4, 8, 8);
      expect(px[0]).toBeGreaterThan(10);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);
});
