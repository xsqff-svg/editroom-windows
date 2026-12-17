import { spawn } from 'node:child_process';

/** Run ffmpeg to measure integrated loudness (EBU R128, LUFS) of a segment. Resolves null on failure. */
export function measureLoudness(
  file: string,
  startSec: number,
  durSec: number,
  ffmpeg = 'ffmpeg'
): Promise<number | null> {
  return new Promise((resolve) => {
    const args = [
      '-hide_banner',
      '-nostats',
      '-nostdin',
      '-ss',
      Math.max(0, startSec).toFixed(3),
      '-t',
      Math.max(0.05, durSec).toFixed(3),
      '-i',
      file,
      '-vn',
      '-af',
      'ebur128=framelog=quiet',
      '-f',
      'null',
      '-',
    ];
    let err = '';
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(ffmpeg, args);
    } catch {
      resolve(null);
      return;
    }
    p.stderr?.on('data', (c) => {
      err += c.toString();
      if (err.length > 200000) err = err.slice(-100000);
    });
    p.on('close', () => {
      const matches = [...err.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
      if (matches.length === 0) {
        resolve(null);
        return;
      }
      const v = parseFloat(matches[matches.length - 1][1]);
      resolve(Number.isFinite(v) ? v : null);
    });
    p.on('error', () => resolve(null));
  });
}
