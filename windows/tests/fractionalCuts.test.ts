import { describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeMedia, startExportProject } from '../electron/ffmpeg';
import { addClipFromAsset } from '../src/shared/timelineOps';
import { createDefaultProject } from '../src/shared/types';

const execFileAsync = promisify(execFile);

async function makeGrayClip(file: string, value: number, fps: string, dur = 2): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', `color=c=0x${value.toString(16).padStart(2, '0').repeat(3)}:s=320x180:r=${fps}:d=${dur}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
  ]);
}

function readLumaFrames(file: string): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', [
      '-v', 'error', '-i', file, '-vf', 'scale=4:4',
      '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
    ]);
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (c) => chunks.push(c as Buffer));
    p.stderr.on('data', (c) => (err += c.toString()));
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.slice(-300)));
      const buf = Buffer.concat(chunks);
      const out: number[] = [];
      for (let i = 0; i < buf.length; i += 16) {
        out.push(Math.round((buf[i] + buf[i + 1] + buf[i + 2] + buf[i + 3]) / 4));
      }
      resolve(out);
    });
    p.on('error', reject);
  });
}

describe('Fractional frame rate cuts (#68)', () => {
  it('keeps incoming/outgoing clips and one-frame gaps aligned on the 29.97 output clock', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-frac-'));
    try {
      const dark = path.join(tmpDir, 'dark.mp4');
      const light = path.join(tmpDir, 'light.mp4');
      const audio = path.join(tmpDir, 'audio.wav');
      await makeGrayClip(dark, 0x66, '30000/1001');
      await makeGrayClip(light, 0xe0, '30000/1001');
      await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', audio]);

      const assetDark = await probeMedia(dark);
      const assetLight = await probeMedia(light);
      const assetAudio = await probeMedia(audio);
      const fps = 29.97;
      let proj = createDefaultProject('FractionalCuts');
      proj.width = 320;
      proj.height = 180;
      proj.fps = fps;
      proj.assets = [assetDark, assetLight, assetAudio];
      const v1 = proj.videoTracks[0].id;
      const a1 = proj.audioTracks[0].id;
      proj = addClipFromAsset(proj, assetDark, { start: 271 / fps, duration: 4 / fps, trackID: v1 }).project;
      const r2 = addClipFromAsset(proj, assetLight, { start: 275 / fps, duration: 4 / fps, trackID: v1 });
      proj = { ...r2.project, clips: r2.project.clips.map((c) => (c.id === r2.added[0].id ? { ...c, sourceStart: 0.2 } : c)) };
      proj = addClipFromAsset(proj, assetDark, { start: 280 / fps, duration: 1 / fps, trackID: v1 }).project;
      proj = addClipFromAsset(proj, assetAudio, { start: 271 / fps, duration: 10 / fps, trackID: a1 }).project;

      const out = path.join(tmpDir, 'fractional-cuts.mp4');
      await startExportProject(
        proj,
        {
          outputPath: out, width: 320, height: 180, fps, useInOut: false,
          quality: 'draft', encoder: 'libx264', loudnessTarget: null,
        },
        () => undefined
      ).promise;

      const luma = await readLumaFrames(out);
      console.log('frames', luma.length, 'slice', luma.slice(269, 284));
      expect(luma.length).toBe(281);
      expect(luma[274]).toBeGreaterThan(32);
      for (let i = 275; i <= 278; i++) expect(luma[i]).toBeGreaterThan(luma[274] + 40);
      expect(luma[279]).toBeLessThan(32);
      expect(Math.abs(luma[280] - luma[274])).toBeLessThan(8);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);
});
