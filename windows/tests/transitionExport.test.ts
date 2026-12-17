import { describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeMedia, startExportProject } from '../electron/ffmpeg';
import { addClipFromAsset, setClipTransition } from '../src/shared/timelineOps';
import { createDefaultProject } from '../src/shared/types';

const execFileAsync = promisify(execFile);

function samplePixel(file: string, t: number, x: number, y: number): Promise<[number, number, number]> {
  return new Promise((resolve, reject) => {
    const ex = Math.round(x / 8) * 8; // keep crop offsets aligned for 4:2:0
    const ey = Math.round(y / 8) * 8;
    const p = spawn('ffmpeg', [
      '-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1',
      '-vf', `crop=8:8:${ex}:${ey},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (c) => chunks.push(c as Buffer));
    p.stderr.on('data', (c) => (err += c.toString()));
    p.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length < 3) reject(new Error(`sample failed code=${code} len=${buf.length} ${err.slice(-300)}`));
      else resolve([buf[0], buf[1], buf[2]]);
    });
    p.on('error', reject);
  });
}

async function makeColorClip(file: string, color: string, dur = 2): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=30:d=${dur}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file,
  ]);
}

function exportAt(proj: any, outMp4: string) {
  return startExportProject(
    proj,
    {
      outputPath: outMp4,
      width: 640,
      height: 360,
      fps: 30,
      useInOut: false,
      quality: 'draft',
      encoder: 'libx264',
      loudnessTarget: null,
    },
    () => undefined
  ).promise;
}

const near = (v: number, exp: number, tol = 28) => Math.abs(v - exp) <= tol;

describe('Transition export matches preview semantics', () => {
  it('wipe: reveals the incoming clip right-to-left with a hard edge (preview: discard x < 1-p)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-wipe-test-'));
    try {
      const a = path.join(tmpDir, 'a.mp4');
      const b = path.join(tmpDir, 'b.mp4');
      const outMp4 = path.join(tmpDir, 'wipe.mp4');
      await makeColorClip(a, 'red');
      await makeColorClip(b, 'blue');

      const assetA = await probeMedia(a);
      const assetB = await probeMedia(b);
      let proj = createDefaultProject('WipeTest');
      proj.width = 640;
      proj.height = 360;
      proj.fps = 30;
      proj.assets = [assetA, assetB];
      const r1 = addClipFromAsset(proj, assetA, { start: 0, duration: 2 });
      proj = r1.project;
      const r2 = addClipFromAsset(proj, assetB, { start: 2, duration: 2 });
      proj = r2.project;
      proj = setClipTransition(proj, r2.added[0].id, { kind: 'wipe', duration: 1 });

      await exportAt(proj, outMp4);

      // t = 2.25 -> p = 0.25 -> visible where x >= 0.75*640 = 480
      // sample left (x=128) black / right (x=560) blue
      const leftA = await samplePixel(outMp4, 2.25, 128, 180);
      const rightA = await samplePixel(outMp4, 2.25, 560, 180);
      expect(leftA[2]).toBeLessThan(40); // black (base), not blue
      expect(rightA[2]).toBeGreaterThan(150); // blue revealed
      expect(near(rightA[0], 0)).toBe(true);

      // t = 2.75 -> p = 0.75 -> visible where x >= 0.25*640 = 160
      const leftB = await samplePixel(outMp4, 2.75, 64, 180); // < 160 -> still black
      const midB = await samplePixel(outMp4, 2.75, 320, 180); // > 160 -> blue
      expect(leftB[2]).toBeLessThan(40);
      expect(midB[2]).toBeGreaterThan(150);

      // after transition (t = 3.2) clip fully covers: left side is blue too
      const after = await samplePixel(outMp4, 3.2, 64, 180);
      expect(after[2]).toBeGreaterThan(150);
      expect(after[0]).toBeLessThan(60);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);

  it('dissolve blends over the lower track; dipToBlack darkens the incoming clip instead', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-trans-test-'));
    try {
      const a = path.join(tmpDir, 'a.mp4');
      const b = path.join(tmpDir, 'b.mp4');
      const g = path.join(tmpDir, 'g.mp4');
      await makeColorClip(a, 'red');
      await makeColorClip(b, 'blue');
      await makeColorClip(g, 'green', 4);

      const assetA = await probeMedia(a);
      const assetB = await probeMedia(b);
      const assetG = await probeMedia(g);

      const build = async (kind: 'dissolve' | 'dipToBlack', out: string) => {
        let proj = createDefaultProject('TransTest');
        proj.width = 640;
        proj.height = 360;
        proj.fps = 30;
        proj.assets = [assetA, assetB, assetG];
        const v1 = proj.videoTracks[0].id;
        const v2 = proj.videoTracks[1].id;
        proj = addClipFromAsset(proj, assetA, { start: 0, duration: 2, trackID: v1 }).project;
        // green underlay on V1 for 2..4
        proj = addClipFromAsset(proj, assetG, { start: 2, duration: 2, trackID: v1 }).project;
        const r = addClipFromAsset(proj, assetB, { start: 2, duration: 2, trackID: v2 });
        proj = r.project;
        proj = setClipTransition(proj, r.added[0].id, { kind, duration: 1 });
        await exportAt(proj, out);
      };

      const dis = path.join(tmpDir, 'dis.mp4');
      const dip = path.join(tmpDir, 'dip.mp4');
      await build('dissolve', dis);
      await build('dipToBlack', dip);

      // At t=2.5 p=0.5, sample center:
      // dissolve: 0.5*blue + 0.5*green -> R~0, G~128, B~128
      // (FFmpeg "green" is 0x008000 -> (0,128,0))
      const d = await samplePixel(dis, 2.5, 320, 180);
      expect(near(d[1], 64)).toBe(true); // 0.5*128
      expect(near(d[2], 128)).toBe(true); // 0.5*255
      // full clip after transition: pure blue
      const d2 = await samplePixel(dis, 3.2, 320, 180);
      expect(d2[1]).toBeLessThan(40);
      expect(d2[2]).toBeGreaterThan(200);
      // dipToBlack: blue darkened to 50% and opaque over green -> R~0, G~0, B~128
      const k = await samplePixel(dip, 2.5, 320, 180);
      expect(k[1]).toBeLessThan(40);
      expect(near(k[2], 128)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 90000);
});
