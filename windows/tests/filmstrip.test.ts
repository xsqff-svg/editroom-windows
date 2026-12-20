import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { extractFilmstripDataUrl, probeMedia } from '../electron/ffmpeg';

const execFileAsync = promisify(execFile);

describe('Timeline filmstrip sprite', () => {
  it('builds an evenly spaced horizontal JPEG strip across the video duration', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-strip-'));
    try {
      const video = path.join(tmpDir, 'ramp.mp4');
      // Brightness ramps with time so the first and last strip frames are clearly different.
      await execFileAsync('ffmpeg', [
        '-y', '-v', 'error', '-f', 'lavfi',
        '-i', "color=c=black:s=320x180:r=10:d=1.5,geq=lum='min(255,20+140*T)':cb=128:cr=128",
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video,
      ]);
      const asset = await probeMedia(video);
      const strip = await extractFilmstripDataUrl(asset);
      expect(strip).toBeDefined();
      const frames = strip!.frames;
      expect(frames).toBeGreaterThanOrEqual(6);

      const b64 = strip!.dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      const stripPath = path.join(tmpDir, 'strip.jpg');
      fs.writeFileSync(stripPath, Buffer.from(b64, 'base64'));
      const meta = await probeMedia(stripPath);
      expect(meta.width).toBe(frames * 160);
      expect(meta.height).toBe(90);

      const lumaAt = async (frame: number): Promise<number> => {
        const { stdout } = await execFileAsync('ffmpeg', [
          '-v', 'error', '-i', stripPath,
          '-vf', `crop=160:90:${frame * 160}:0,scale=1:1:flags=area`,
          '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
        ], { encoding: 'buffer' });
        return Math.round((stdout[0] + stdout[1] + stdout[2]) / 3);
      };
      const first = await lumaAt(0);
      const middle = await lumaAt(Math.floor(frames / 2));
      const last = await lumaAt(frames - 1);
      expect(first).toBeLessThan(middle);
      expect(middle).toBeLessThan(last);
      expect(last - first).toBeGreaterThan(40);

      const audioAsset = { ...asset, kind: 'audio' as const };
      expect(await extractFilmstripDataUrl(audioAsset)).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);
});
