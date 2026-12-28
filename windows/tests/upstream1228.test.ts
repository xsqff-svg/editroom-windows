import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ensureAudioRecordingProxies,
  ensureBrokenStartRepair,
  extractThumbnailDataUrl,
  probeMedia,
  startExportProject,
} from '../electron/ffmpeg';
import { makeClipBase } from '../src/shared/timelineOps';
import { createDefaultProject, MediaAsset } from '../src/shared/types';
import { PLAYBACK_SPEEDS, isPlaybackSpeed, speedLabel } from '../src/shared/playbackSpeed';
import { TRANSPORT_PARTS, transportHidden, transportNeeded } from '../src/shared/transportFit';
import { clampRecordingIndex, recordingOrdinal } from '../src/shared/recordings';

const execFileAsync = promisify(execFile);

async function maxVolume(file: string): Promise<number> {
  const { stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  const matches = [...stderr.matchAll(/max_volume: (-?[\d.]+) dB/g)];
  return matches.length ? parseFloat(matches[matches.length - 1][1]) : -200;
}

function audioProject(asset: MediaAsset, recording?: number) {
  const p = createDefaultProject('AudioRec');
  p.width = 320;
  p.height = 180;
  p.fps = 30;
  p.assets = [asset];
  const clip = {
    ...makeClipBase({ trackID: p.audioTracks[0].id, kind: 'audio', start: 0, duration: 0.8 }),
    assetID: asset.id,
    gainDB: 0,
    fadeIn: 0,
    fadeOut: 0,
    speed: 1,
    sourceStart: 0,
  };
  if (recording !== undefined) clip.recording = recording;
  p.clips = [clip];
  return p;
}

describe('upstream 1227: playback speed, transport fit, recordings, broken start', () => {
  it('playback speeds are 0.5–2× with format labels and validation', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([0.5, 1, 1.25, 1.5, 2]);
    expect(speedLabel(0.5)).toBe('0.5×');
    expect(speedLabel(1)).toBe('1×');
    expect(speedLabel(1.25)).toBe('1.25×');
    expect(isPlaybackSpeed(1.5)).toBe(true);
    expect(isPlaybackSpeed(1.33)).toBe(false);
  });

  it('transport bar drops optional parts in order and always leaves time, play and fullscreen', () => {
    const dims = { time: 92, total: 88, info: 118, speed: 64 };
    expect(transportHidden(1000, dims).size).toBe(0);
    for (let w = 1000; w >= 200; w--) {
      const hidden = transportHidden(w, dims);
      const ordered = TRANSPORT_PARTS.filter((p) => hidden.has(p));
      expect([...hidden].sort()).toEqual([...ordered].sort());
      // A prefix of TRANSPORT_PARTS: no later part is hidden before an earlier one.
      const indices = ordered.map((p) => TRANSPORT_PARTS.indexOf(p));
      expect(indices).toEqual(indices.map((_, i) => i).slice(0, indices.length));
      if (w >= 240) {
        expect(transportNeeded(hidden, dims)).toBeLessThanOrEqual(w - 28);
      }
    }
    const narrower = transportHidden(300, dims);
    const wider = transportHidden(700, dims);
    expect(narrower.size).toBeGreaterThanOrEqual(wider.size);
    expect(narrower.has('total')).toBe(true);
    expect(narrower.has('frames') || narrower.has('edits')).toBe(true);
    expect(transportHidden(288, dims).has('speed')).toBe(false);
    expect(transportHidden(200, dims).has('speed')).toBe(true);
  });

  it('clamps recording choices and maps them to audio stream ordinals', () => {
    const asset = {
      audioRecordings: [
        { index: 0, title: 'Camera' },
        { index: 1, title: 'Lapel' },
      ],
    } as MediaAsset;
    expect(clampRecordingIndex(asset, undefined)).toBe(0);
    expect(clampRecordingIndex(asset, 1)).toBe(1);
    expect(clampRecordingIndex(asset, 9)).toBe(0);
    expect(recordingOrdinal(asset, 1)).toBe(1);
    expect(recordingOrdinal(undefined, 1)).toBe(0);
  });

  it('probes multiple recordings, builds preview proxies/waveforms and exports the chosen recording', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-up1228-rec-'));
    try {
      const file = path.join(tmpDir, 'dual.mp4');
      const cache = path.join(tmpDir, 'cache');
      await execFileAsync('ffmpeg', [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1',
        '-f', 'lavfi', '-t', '1', '-i', 'sine=frequency=440:duration=1',
        '-f', 'lavfi', '-t', '1', '-i', 'anullsrc=channel_layout=mono:sample_rate=48000',
        '-map', '0:v', '-map', '1:a', '-map', '2:a',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k',
        '-metadata:s:a:0', 'handler_name=Camera',
        '-metadata:s:a:1', 'handler_name=Lapel',
        '-shortest', file,
      ]);
      const asset = await probeMedia(file);
      expect(asset.audioRecordings?.length).toBe(2);
      expect(asset.audioRecordings?.map((r) => r.title)).toEqual(['Camera', 'Lapel']);
      expect(asset.audioRecordings?.map((r) => r.index)).toEqual([0, 1]);

      await ensureAudioRecordingProxies(asset, cache);
      expect(asset.audioRecordings?.[1].proxyPath && fs.existsSync(asset.audioRecordings[1].proxyPath!)).toBe(true);
      expect(asset.audioRecordings?.[1].waveform?.length ?? 0).toBeGreaterThan(0);

      const outSecond = path.join(tmpDir, 'second.mp4');
      const runner = startExportProject(
        audioProject(asset, 1),
        { outputPath: outSecond, width: 320, height: 180, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null },
        () => undefined
      );
      const res = await runner.promise;
      expect(fs.existsSync(res.outputPath)).toBe(true);
      const secondVol = await maxVolume(outSecond);
      expect(secondVol).toBeLessThan(-60);

      const outFirst = path.join(tmpDir, 'first.mp4');
      const runner0 = startExportProject(
        audioProject(asset),
        { outputPath: outFirst, width: 320, height: 180, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null },
        () => undefined
      );
      await runner0.promise;
      const firstVol = await maxVolume(outFirst);
      expect(firstVol).toBeGreaterThan(-40);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);

  it('repairs a video whose first decodable picture is after time zero (thumb + export)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-up1228-broken-'));
    try {
      const plain = path.join(tmpDir, 'plain.mp4');
      const ts = path.join(tmpDir, 'plain.ts');
      const broken = path.join(tmpDir, 'broken.ts');
      const cache = path.join(tmpDir, 'cache');
      await execFileAsync('ffmpeg', [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '10', '-keyint_min', '10', '-bf', '0',
        '-x264-params', 'scenecut=0', plain,
      ]);
      await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', plain, '-c', 'copy', ts]);
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pos,flags', '-of', 'json', ts,
      ]);
      const packets = JSON.parse(stdout).packets as Array<{ pos: string; flags: string }>;
      const firstPos = Number(packets[0].pos);
      const secondPos = Number(packets[1].pos);
      const buf = fs.readFileSync(ts);
      fs.writeFileSync(broken, Buffer.concat([buf.subarray(0, firstPos), buf.subarray(secondPos)]));

      const healthy = await probeMedia(plain);
      expect(await ensureBrokenStartRepair(healthy, cache)).toBeUndefined();

      const asset = await probeMedia(broken);
      expect(asset.kind).toBe('video');
      const repair = await ensureBrokenStartRepair(asset, cache);
      expect(repair && fs.existsSync(repair)).toBeTruthy();
      asset.videoRepairPath = repair;

      const thumb = await extractThumbnailDataUrl(asset, 0);
      expect(thumb?.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect((thumb?.length ?? 0) > 1000).toBe(true);

      const p = createDefaultProject('BrokenStart');
      p.width = 320;
      p.height = 180;
      p.fps = 30;
      p.assets = [asset];
      p.clips = [
        {
          ...makeClipBase({ trackID: p.videoTracks[0].id, kind: 'video', start: 0, duration: Math.min(0.8, asset.duration) }),
          assetID: asset.id,
          speed: 1,
          sourceStart: 0,
        },
      ];
      const out = path.join(tmpDir, 'out.mp4');
      const runner = startExportProject(
        p,
        { outputPath: out, width: 320, height: 180, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null },
        () => undefined
      );
      const res = await runner.promise;
      expect(fs.existsSync(res.outputPath)).toBe(true);
      const { stdout: durOut } = await execFileAsync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', out,
      ]);
      expect(parseFloat(durOut)).toBeGreaterThan(0.7);

      const revOut = path.join(tmpDir, 'out-reversed.mp4');
      const revProject = { ...p, clips: p.clips.map((c) => ({ ...c, reversed: true })) };
      const runnerRev = startExportProject(
        revProject,
        { outputPath: revOut, width: 320, height: 180, fps: 30, useInOut: false, quality: 'draft', encoder: 'libx264', loudnessTarget: null },
        () => undefined
      );
      await runnerRev.promise;
      expect(fs.existsSync(revOut)).toBe(true);
      const { stdout: durRev } = await execFileAsync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', revOut,
      ]);
      expect(parseFloat(durRev)).toBeGreaterThan(0.7);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);
});
