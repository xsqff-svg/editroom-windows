import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { measureLoudness } from '../electron/audioTools';
import { probeMedia, startExportProject } from '../electron/ffmpeg';
import { addClipFromAsset, setClipEQ } from '../src/shared/timelineOps';
import { EQ_PRESETS, createDefaultProject, eqBands } from '../src/shared/types';

const execFileAsync = promisify(execFile);

describe('M4 audio: EQ + loudness tools', () => {
  it('eqBands handles defaults, presets, clamping and bypass', () => {
    expect(eqBands(undefined)).toEqual({ low: 0, mid: 0, high: 0 });
    const voice = eqBands(EQ_PRESETS.clearerVoice);
    expect(voice.mid).toBeGreaterThan(0);
    expect(voice.low).toBeLessThan(0);
    expect(eqBands({ low: 99, mid: -99, high: 2 })).toEqual({ low: 15, mid: -15, high: 2 });
    expect(eqBands({ low: 4, mid: 4, high: 4, enabled: false })).toEqual({ low: 0, mid: 0, high: 0 });
  });

  it('measures integrated loudness (EBU R128) and reflects level differences', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-lufs-test-'));
    try {
      const loud = path.join(tmpDir, 'loud.wav');
      const quiet = path.join(tmpDir, 'quiet.wav');
      await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2', '-af', 'volume=-6dB', loud]);
      await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2', '-af', 'volume=-18dB', quiet]);
      const l = await measureLoudness(loud, 0, 2);
      const q = await measureLoudness(quiet, 0, 2);
      expect(l).not.toBeNull();
      expect(q).not.toBeNull();
      expect(Math.abs((l as number) - (q as number) - 12)).toBeLessThan(2.5);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);

  it('applies mid-band EQ in export (+12 dB @ 1 kHz raises loudness ~12 LU)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-eq-export-'));
    try {
      const blackMp4 = path.join(tmpDir, 'black.mp4');
      const toneWav = path.join(tmpDir, 'tone.wav');
      await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blackMp4]);
      await execFileAsync('ffmpeg', [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2:sample_rate=48000',
        '-af', 'volume=-20dB', '-ac', '2', toneWav,
      ]);

      const videoAsset = await probeMedia(blackMp4);
      const toneAsset = await probeMedia(toneWav);

      const build = (withEq: boolean) => {
        let proj = createDefaultProject('EQ');
        proj.width = 640;
        proj.height = 360;
        proj.fps = 30;
        proj.assets = [videoAsset, toneAsset];
        proj = addClipFromAsset(proj, videoAsset, { start: 0, duration: 2 }).project;
        const r = addClipFromAsset(proj, toneAsset, { start: 0, duration: 2 });
        proj = r.project;
        if (withEq) proj = setClipEQ(proj, r.added[0].id, { low: 0, mid: 12, high: 0, enabled: true });
        return proj;
      };

      const exportTo = async (proj: any, out: string) => {
        const runner = startExportProject(
          proj,
          {
            outputPath: out,
            width: 640,
            height: 360,
            fps: 30,
            useInOut: false,
            quality: 'draft',
            encoder: 'libx264',
            loudnessTarget: null,
          },
          () => undefined
        );
        await runner.promise;
      };

      const base = path.join(tmpDir, 'base.mp4');
      const eq = path.join(tmpDir, 'eq.mp4');
      await exportTo(build(false), base);
      await exportTo(build(true), eq);

      const baseLufs = await measureLoudness(base, 0, 2);
      const eqLufs = await measureLoudness(eq, 0, 2);
      expect(baseLufs).not.toBeNull();
      expect(eqLufs).not.toBeNull();
      const delta = (eqLufs as number) - (baseLufs as number);
      expect(delta).toBeGreaterThan(8);
      expect(delta).toBeLessThan(15);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);
});
