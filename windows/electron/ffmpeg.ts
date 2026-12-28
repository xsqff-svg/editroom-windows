import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  AudioRecording,
  Clip,
  ColorGrade,
  ExportOptions,
  MediaAsset,
  MediaKind,
  Project,
  RGBA,
  uid,
} from '../src/shared/types';
import { parseCubeLUT, serializeCubeLUT } from '../src/shared/colorMath';
import { clipSourceLength, clipSourceTime } from '../src/shared/speedRamp';
import { blendIsActive, dbToLinear, eqBands, grainIsActive } from '../src/shared/types';
import { projectDuration } from '../src/shared/timelineOps';
import { recordingOrdinal } from '../src/shared/recordings';

const execFileAsync = promisify(execFile);

export interface FFmpegPaths {
  ffmpeg: string;
  ffprobe: string;
}

let _filterScriptFlag: string | null = null;

/**
 * FFmpeg 8（libavutil >= 61）删掉了 `-filter_complex_script`，改成 `-/filter_complex`；
 * 旧版 FFmpeg 7 及以下认后者不了。CI（choco 装最新 ffmpeg）9 个导出测试全挂在
 * "Unrecognized option 'filter_complex_script'"（2026-12-19 run 50444401450）。
 * 按 -version 里的 libavutil 主版本选一次，进程内缓存。
 */
async function filterScriptFlag(paths: FFmpegPaths): Promise<string> {
  if (_filterScriptFlag) return _filterScriptFlag;
  try {
    const { stdout } = await execFileAsync(paths.ffmpeg, ['-hide_banner', '-version']);
    const m = /libavutil\s+(\d+)\./.exec(stdout);
    const major = m ? parseInt(m[1], 10) : 0;
    _filterScriptFlag = major >= 61 ? '-/filter_complex' : '-filter_complex_script';
  } catch {
    _filterScriptFlag = '-filter_complex_script';
  }
  return _filterScriptFlag;
}

export function resolveFFmpeg(customFfmpeg?: string, customFfprobe?: string): FFmpegPaths {
  const ffmpeg = customFfmpeg && fs.existsSync(customFfmpeg) ? customFfmpeg : 'ffmpeg';
  let ffprobe = customFfprobe && fs.existsSync(customFfprobe) ? customFfprobe : 'ffprobe';
  if (ffmpeg !== 'ffmpeg' && ffprobe === 'ffprobe') {
    const sibling = path.join(path.dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (fs.existsSync(sibling)) ffprobe = sibling;
  }
  return { ffmpeg, ffprobe };
}

export function escapeFFmpegFilterPath(filePath: string): string {
  // Windows FFmpeg filter_complex requires forward slashes and escaped drive colons (C\:/path/to/file)
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.heic']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wma', '.aiff']);
const NATIVE_VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.webm']);

export async function probeMedia(filePath: string, paths = resolveFFmpeg()): Promise<MediaAsset> {
  const ext = path.extname(filePath).toLowerCase();
  const name = path.basename(filePath);

  if (IMAGE_EXTS.has(ext)) {
    const { stdout } = await execFileAsync(paths.ffprobe, [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'json',
      filePath,
    ]);
    const data = JSON.parse(stdout || '{}');
    const st = data.streams?.[0] ?? {};
    return {
      id: uid(),
      path: filePath,
      name,
      kind: 'image',
      duration: 5,
      width: st.width || 1920,
      height: st.height || 1080,
      fps: 30,
      hasAudio: false,
    };
  }

  const { stdout } = await execFileAsync(paths.ffprobe, [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,channels:stream_tags=title,handler_name',
    '-of', 'json',
    filePath,
  ]);
  const info = JSON.parse(stdout || '{}');
  const streams: Array<Record<string, any>> = info.streams ?? [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio');
  const aStream = audioStreams[0];
  const audioRecordings: AudioRecording[] = [];
  audioStreams.forEach((st, ordinal) => {
    const codec = String(st.codec_name ?? '').toLowerCase();
    // Spatial audio files expose the same mix twice (AAC + APAC); keep the playable copy only.
    if (ordinal > 0 && codec === 'apac') return;
    const title = String(st.tags?.title ?? st.tags?.handler_name ?? '').trim();
    audioRecordings.push({
      index: ordinal,
      codec: codec || undefined,
      channels: typeof st.channels === 'number' ? st.channels : undefined,
      title: title || undefined,
    });
  });
  const duration = Math.max(0.1, parseFloat(info.format?.duration ?? '0') || 5);

  const kind: MediaKind = vStream && !AUDIO_EXTS.has(ext) ? 'video' : 'audio';

  let fps = 30;
  const rateStr = vStream?.avg_frame_rate || vStream?.r_frame_rate;
  if (typeof rateStr === 'string' && rateStr.includes('/')) {
    const [n, d] = rateStr.split('/').map(Number);
    if (d > 0 && n > 0) fps = Math.round((n / d) * 1000) / 1000;
  }

  return {
    id: uid(),
    path: filePath,
    name,
    kind,
    duration,
    width: vStream?.width || 1920,
    height: vStream?.height || 1080,
    fps,
    hasAudio: audioRecordings.length > 0,
    codec: vStream?.codec_name ?? aStream?.codec_name,
    audioRecordings: audioRecordings.length > 0 ? audioRecordings : undefined,
  };
}

/**
 * Dashcams and segmented recorders can write files whose first pictures depend on frames
 * that are missing: the stream only becomes decodable at the first keyframe. Repair it by
 * freezing that first good picture over the undecodable lead-in, preserving the file's
 * own timing (mirrors upstream BrokenStart.swift pictureAsset).
 */
export async function ensureBrokenStartRepair(
  asset: MediaAsset,
  cacheDir: string,
  paths = resolveFFmpeg()
): Promise<string | undefined> {
  if (asset.kind !== 'video') return undefined;
  let packets: Array<{ pts_time?: string; flags?: string }> = [];
  try {
    const { stdout } = await execFileAsync(
      paths.ffprobe,
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-read_intervals', '%+30',
        '-show_entries', 'packet=pts_time,flags',
        '-of', 'json',
        asset.path,
      ],
      { maxBuffer: 1024 * 1024 * 32 }
    );
    packets = JSON.parse(stdout || '{}').packets ?? [];
  } catch {
    return undefined;
  }
  const usable = packets.filter((p) => Number.isFinite(parseFloat(String(p.pts_time ?? ''))));
  if (usable.length === 0) return undefined;
  const first = usable[0];
  if (String(first.flags ?? '').includes('K')) return undefined;
  const key = usable.find((p) => String(p.flags ?? '').includes('K'));
  if (!key) return undefined;
  const gap = parseFloat(String(key.pts_time)) - parseFloat(String(first.pts_time));
  if (!(gap > 0.02)) return undefined;

  let stamp = '';
  try {
    stamp = String(fs.statSync(asset.path).mtimeMs);
  } catch {
    stamp = '0';
  }
  const hash = crypto
    .createHash('sha1')
    .update(`${asset.path}|${stamp}|broken-start|${gap.toFixed(4)}`)
    .digest('hex')
    .slice(0, 16);
  const outPath = path.join(cacheDir, `repair_${hash}.mp4`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return outPath;
  fs.mkdirSync(cacheDir, { recursive: true });
  try {
    await execFileAsync(
      paths.ffmpeg,
      [
        '-y', '-v', 'error',
        '-ss', gap.toFixed(4), '-i', asset.path,
        '-vf',
        `setpts=PTS-STARTPTS,tpad=start_duration=${gap.toFixed(4)}:start_mode=clone,trim=duration=${Math.max(0.1, asset.duration).toFixed(4)}`,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        outPath,
      ],
      { maxBuffer: 1024 * 1024 * 16 }
    );
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) return undefined;
    return outPath;
  } catch (err) {
    console.warn(`[editroom] could not repair broken-start video ${asset.path}`, err);
    return undefined;
  }
}

export async function ensurePlayableProxy(
  asset: MediaAsset,
  cacheDir: string,
  paths = resolveFFmpeg()
): Promise<string | undefined> {
  if (asset.kind !== 'video') return undefined;
  const ext = path.extname(asset.path).toLowerCase();
  const codec = (asset.codec ?? '').toLowerCase();
  const browserFriendlyCodec = codec === 'h264' || codec === 'vp8' || codec === 'vp9' || codec === 'av1';
  if (NATIVE_VIDEO_EXTS.has(ext) && browserFriendlyCodec) {
    return undefined;
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const outPath = path.join(cacheDir, `${asset.id}.mp4`);
  if (fs.existsSync(outPath)) return outPath;

  const source = asset.videoRepairPath ?? asset.path;
  const args = browserFriendlyCodec
    ? ['-y', '-i', source, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outPath]
    : ['-y', '-i', source, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outPath];

  await execFileAsync(paths.ffmpeg, args, { maxBuffer: 1024 * 1024 * 16 });
  return outPath;
}

/**
 * Multi-recording files (camera mic + clip-on mic): make an audio-only preview proxy
 * and waveform for every recording past the first so a clip can switch between them.
 */
export async function ensureAudioRecordingProxies(
  asset: MediaAsset,
  cacheDir: string,
  paths = resolveFFmpeg()
): Promise<void> {
  const recs = asset.audioRecordings;
  if (!recs || recs.length < 2 || asset.kind === 'image') return;
  let stamp = '';
  try {
    stamp = String(fs.statSync(asset.path).mtimeMs);
  } catch {
    stamp = '0';
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  for (let i = 1; i < recs.length; i++) {
    const rec = recs[i];
    if (!rec.proxyPath || !fs.existsSync(rec.proxyPath)) {
      const key = crypto
        .createHash('sha1')
        .update(`${asset.path}|${stamp}|rec${rec.index}`)
        .digest('hex')
        .slice(0, 16);
      const outPath = path.join(cacheDir, `rec_${key}.m4a`);
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        try {
          await execFileAsync(
            paths.ffmpeg,
            [
              '-y', '-v', 'error', '-i', asset.path,
              '-map', `0:a:${rec.index}`, '-vn',
              '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
              outPath,
            ],
            { maxBuffer: 1024 * 1024 * 16 }
          );
        } catch (err) {
          console.warn(`[editroom] could not extract audio recording ${rec.index} from ${asset.path}`, err);
          continue;
        }
      }
      rec.proxyPath = outPath;
    }
    if (!rec.waveform?.length) {
      rec.waveform = await extractWaveformPeaks(rec.proxyPath, 40, paths);
    }
  }
}

export async function transcodePreviewProxy(
  sourcePath: string,
  cacheDir: string,
  paths = resolveFFmpeg()
): Promise<string> {
  fs.mkdirSync(cacheDir, { recursive: true });
  // Deterministic cache key from source path + mtime so re-imports reuse the proxy.
  let stamp = '';
  try {
    stamp = String(fs.statSync(sourcePath).mtimeMs);
  } catch {
    stamp = '0';
  }
  const key = crypto.createHash('sha1').update(`${sourcePath}|${stamp}`).digest('hex').slice(0, 16);
  const outPath = path.join(cacheDir, `preview_${key}.mp4`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return outPath;
  await execFileAsync(
    paths.ffmpeg,
    [
      '-y', '-i', sourcePath,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outPath,
    ],
    { maxBuffer: 1024 * 1024 * 16 }
  );
  return outPath;
}

export async function extractThumbnailDataUrl(
  asset: MediaAsset,
  timeSec = 0.5,
  paths = resolveFFmpeg()
): Promise<string | undefined> {
  if (asset.kind === 'audio') return undefined;
  const args =
    asset.kind === 'image'
      ? ['-y', '-i', asset.path, '-vf', 'scale=320:-2', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']
      : ['-y', '-ss', String(Math.min(timeSec, Math.max(0, asset.duration - 0.1))), '-i', asset.videoRepairPath ?? asset.path, '-vf', 'scale=320:-2', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'];
  try {
    const { stdout } = await execFileAsync(paths.ffmpeg, args, { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8 });
    if (!stdout || stdout.length === 0) return undefined;
    return `data:image/jpeg;base64,${stdout.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/**
 * Build a horizontal filmstrip sprite of evenly spaced stills across a video asset.
 * Short/medium clips decode once with fps+tile (fast and accurate); long clips use parallel
 * fast seeks so import stays responsive. Returned as a JPEG data URL plus frame count; the
 * timeline tiles slices of this sprite across each clip (CapCut-style filmstrip thumbnails).
 */
export async function extractFilmstripDataUrl(
  asset: MediaAsset,
  paths = resolveFFmpeg()
): Promise<{ dataUrl: string; frames: number } | undefined> {
  if (asset.kind !== 'video' || !(asset.duration > 0)) return undefined;
  const frames = Math.min(24, Math.max(8, Math.ceil(Math.max(0.2, asset.duration) * 1.5)));
  const jpegArgs = ['-frames:v', '1', '-q:v', '6', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'];
  const toResult = (stdout: Buffer) =>
    stdout && stdout.length > 0 ? { dataUrl: `data:image/jpeg;base64,${stdout.toString('base64')}`, frames } : undefined;
  try {
    if (asset.duration <= 60) {
      const { stdout } = await execFileAsync(
        paths.ffmpeg,
        [
          '-y', '-v', 'error', '-i', asset.videoRepairPath ?? asset.path,
          '-vf', `fps=${frames}/${asset.duration},scale=160:-2,setsar=1,tile=${frames}x1`,
          ...jpegArgs,
        ],
        { encoding: 'buffer', maxBuffer: 1024 * 1024 * 16 }
      );
      const ok = toResult(stdout);
      if (ok) return ok;
    }
    // Long clips: seek to evenly spaced sample times in parallel (accurate seeks, no keyframe-only shortcut).
    const last = Math.max(0, asset.duration - 0.05);
    const times = Array.from({ length: frames }, (_, i) =>
      Math.min(last, (i / frames) * asset.duration)
    );
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-strip-'));
    try {
      const files = new Array<string>(times.length);
      let nextIdx = 0;
      const worker = async () => {
        while (nextIdx < times.length) {
          const i = nextIdx++;
          const out = path.join(tmpDir, `f${i}.jpg`);
          await execFileAsync(paths.ffmpeg, [
            '-y', '-v', 'error', '-ss', times[i].toFixed(3), '-i', asset.videoRepairPath ?? asset.path,
            '-vf', 'scale=160:-2,setsar=1', '-frames:v', '1', '-q:v', '6', out,
          ]);
          files[i] = out;
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, times.length) }, worker));
      const inputs = files.flatMap((f) => ['-i', f]);
      const filter =
        files.map((_, i) => `[${i}:v]`).join('') +
        `hstack=inputs=${frames}[strip]`;
      const { stdout } = await execFileAsync(
        paths.ffmpeg,
        ['-y', '-v', 'error', ...inputs, '-filter_complex', filter, '-map', '[strip]', ...jpegArgs],
        { encoding: 'buffer', maxBuffer: 1024 * 1024 * 16 }
      );
      return toResult(stdout);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } catch {
    return undefined;
  }
}

export async function extractContactSheetBase64(
  asset: MediaAsset,
  frames = 6,
  times?: number[],
  paths = resolveFFmpeg()
): Promise<{ base64: string; mimeType: string; times: number[] }> {
  const count = Math.min(12, Math.max(1, times?.length ?? frames));
  const usedTimes: number[] =
    times && times.length > 0
      ? times.slice(0, 12).map((t) => Math.max(0, Math.min(asset.duration - 0.05, t)))
      : Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * Math.max(0.2, asset.duration));

  if (asset.kind === 'image') {
    const { stdout } = await execFileAsync(
      paths.ffmpeg,
      ['-y', '-i', asset.path, '-vf', 'scale=640:-2', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8 }
    );
    return { base64: stdout.toString('base64'), mimeType: 'image/jpeg', times: [0] };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-sheet-'));
  try {
    const inputs: string[] = [];
    const labels: string[] = [];
    for (let i = 0; i < usedTimes.length; i++) {
      const fPath = path.join(tmpDir, `f${i}.jpg`);
      await execFileAsync(paths.ffmpeg, [
        '-y',
        '-ss', usedTimes[i].toFixed(3),
        '-i', asset.videoRepairPath ?? asset.path,
        '-vf', 'scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:black',
        '-frames:v', '1',
        fPath,
      ]);
      inputs.push('-i', fPath);
      labels.push(`[${i}:v]`);
    }

    const cols = count <= 2 ? count : count <= 6 ? 3 : 4;
    const rows = Math.ceil(usedTimes.length / cols);
    const outPath = path.join(tmpDir, 'sheet.jpg');
    await execFileAsync(paths.ffmpeg, [
      '-y',
      ...inputs,
      '-filter_complex',
      `${labels.join('')}xstack=inputs=${usedTimes.length}:layout=${Array.from({ length: usedTimes.length }, (_, i) => `${(i % cols) * 320}_${Math.floor(i / cols) * 180}`).join('|')}:fill=black`,
      '-frames:v', '1',
      outPath,
    ]);
    const buf = fs.readFileSync(outPath);
    void rows;
    return { base64: buf.toString('base64'), mimeType: 'image/jpeg', times: usedTimes };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function extractWaveformPeaks(
  filePath: string,
  peaksPerSec = 40,
  paths = resolveFFmpeg()
): Promise<number[]> {
  const sampleRate = 8000;
  const samplesPerPeak = Math.max(1, Math.floor(sampleRate / peaksPerSec));
  return new Promise((resolve) => {
    const proc = spawn(paths.ffmpeg, [
      '-v', 'error',
      '-i', filePath,
      '-vn',
      '-ac', '1',
      '-ar', String(sampleRate),
      '-f', 's16le',
      'pipe:1',
    ]);
    const chunks: Buffer[] = [];
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('close', () => {
      const buf = Buffer.concat(chunks);
      const totalSamples = Math.floor(buf.length / 2);
      if (totalSamples === 0) {
        resolve([]);
        return;
      }
      const peaks: number[] = [];
      for (let i = 0; i < totalSamples; i += samplesPerPeak) {
        const end = Math.min(totalSamples, i + samplesPerPeak);
        let peak = 0;
        for (let j = i; j < end; j++) {
          const val = Math.abs(buf.readInt16LE(j * 2)) / 32768;
          if (val > peak) peak = val;
        }
        peaks.push(Math.round(peak * 1000) / 1000);
      }
      resolve(peaks);
    });
    proc.on('error', () => resolve([]));
  });
}

export async function detectHardwareEncoder(
  paths = resolveFFmpeg()
): Promise<'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'libx264'> {
  const candidates: Array<'h264_nvenc' | 'h264_amf' | 'h264_qsv'> = ['h264_nvenc', 'h264_amf', 'h264_qsv'];
  for (const enc of candidates) {
    try {
      await execFileAsync(paths.ffmpeg, [
        '-v', 'error',
        '-f', 'lavfi',
        '-i', 'color=c=black:s=256x256:d=0.1',
        '-c:v', enc,
        '-f', 'null',
        '-',
      ]);
      return enc;
    } catch {
      // Not available on this GPU/driver
    }
  }
  return 'libx264';
}

function rgbaToAssColor(c: RGBA, alphaOverride?: number): string {
  // ASS color format: &HAABBGGRR (AA is transparency 00=opaque, FF=transparent)
  const a = alphaOverride !== undefined ? alphaOverride : c.a;
  const aa = Math.round((1 - Math.min(1, Math.max(0, a))) * 255).toString(16).padStart(2, '0').toUpperCase();
  const bb = Math.round(Math.min(1, Math.max(0, c.b)) * 255).toString(16).padStart(2, '0').toUpperCase();
  const gg = Math.round(Math.min(1, Math.max(0, c.g)) * 255).toString(16).padStart(2, '0').toUpperCase();
  const rr = Math.round(Math.min(1, Math.max(0, c.r)) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `&H${aa}${bb}${gg}${rr}`;
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function generateAssSubtitles(
  project: Project,
  rangeStart: number,
  rangeEnd: number,
  outW: number,
  outH: number
): string | null {
  const hiddenVideoTracks = new Set(project.videoTracks.filter((t) => t.hidden).map((t) => t.id));
  const titleClips = project.clips.filter(
    (c) => c.kind === 'text' && !hiddenVideoTracks.has(c.trackID) && c.start + c.duration > rangeStart && c.start < rangeEnd
  );
  const activeCaptions =
    project.captionStyle.enabled && !project.captionStyle.hidden
      ? project.captions.filter((c) => c.end > rangeStart && c.start < rangeEnd)
      : [];

  if (titleClips.length === 0 && activeCaptions.length === 0) return null;

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${outW}`,
    `PlayResY: ${outH}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  ];

  const events: string[] = ['[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];

  titleClips.forEach((c, idx) => {
    const styleName = `Title_${idx}`;
    const scale = outH / 1080;
    const fontSize = Math.max(12, Math.round(c.text.size * scale));
    const primary = rgbaToAssColor(c.text.color);
    const outlineCol = c.text.outline?.on ? rgbaToAssColor(c.text.outline.color) : '&HFF000000';
    const outlineW = c.text.outline?.on ? (c.text.outline.width * scale).toFixed(1) : '0';
    const shadowCol = c.text.shadow?.on ? rgbaToAssColor(c.text.shadow.color, c.text.shadow.opacity) : '&HFF000000';
    const shadowD = c.text.shadow?.on ? (c.text.shadow.distance * scale).toFixed(1) : '0';
    const boldFlag = c.text.bold ? -1 : 0;
    const italicFlag = c.text.italic ? -1 : 0;
    const trackingPx = ((c.text.tracking ?? 0) / 100) * c.text.size * scale;

    lines.push(
      `Style: ${styleName},${c.text.fontName || 'Segoe UI'},${fontSize},${primary},&H000000FF,${outlineCol},${shadowCol},${boldFlag},${italicFlag},0,0,100,100,${trackingPx.toFixed(2)},0,1,${outlineW},${shadowD},5,10,10,10,1`
    );

    const s = Math.max(0, c.start - rangeStart);
    const e = Math.max(s + 0.04, Math.min(rangeEnd - rangeStart, c.start + c.duration - rangeStart));
    const posX = Math.round(c.text.x * outW);
    const posY = Math.round(c.text.y * outH);
    const escapedText = c.text.string.replace(/\r?\n/g, '\\N');
    let shadowTag = '';
    if (c.text.shadow?.on && c.text.shadow.angle !== undefined) {
      const ang = (c.text.shadow.angle * Math.PI) / 180;
      const dx = Math.sin(ang) * c.text.shadow.distance * scale;
      const dy = -Math.cos(ang) * c.text.shadow.distance * scale;
      const bs = String.fromCharCode(92);
      shadowTag = `${bs}xshad${dx.toFixed(1)}${bs}yshad${dy.toFixed(1)}`;
    }
    events.push(`Dialogue: 2,${formatAssTime(s)},${formatAssTime(e)},${styleName},,0,0,0,,{\\pos(${posX},${posY})${shadowTag}}${escapedText}`);
  });

  if (activeCaptions.length > 0) {
    const scale = outH / 1080;
    const cs = project.captionStyle;
    const fontSize = Math.max(18, Math.round(cs.size * scale));
    const fontName = cs.fontName || 'Segoe UI';
    const trackPx = ((cs.tracking ?? 0) / 100) * cs.size * scale;
    const alignCode = cs.align === 'left' ? 4 : cs.align === 'right' ? 6 : 5;
    const shadowOn = cs.shadow?.on === true && cs.shadow;
    const shadowCol = shadowOn ? rgbaToAssColor(cs.shadow!.color, cs.shadow!.opacity) : '&H99000000';
    const shadowD = shadowOn ? (cs.shadow!.distance * scale).toFixed(1) : (3 * scale).toFixed(1);
    lines.push(
      `Style: Captions,${fontName},${fontSize},&H00FFFFFF,&H001C4AFF,&H00000000,${shadowCol},-1,0,0,0,100,100,${trackPx.toFixed(2)},0,1,${(4 * scale).toFixed(1)},${shadowD},${alignCode},20,20,20,1`
    );
    const across = cs.x ?? (cs.align === 'left' ? 0.07 : cs.align === 'right' ? 0.93 : 0.5);
    const posX = Math.round(across * outW);
    const posY = Math.round(cs.position * outH);
    let capShadowTag = '';
    if (shadowOn && cs.shadow!.angle !== undefined) {
      const ang = (cs.shadow!.angle * Math.PI) / 180;
      const dx = Math.sin(ang) * cs.shadow!.distance * scale;
      const dy = -Math.cos(ang) * cs.shadow!.distance * scale;
      capShadowTag = `${String.fromCharCode(92)}xshad${dx.toFixed(1)}${String.fromCharCode(92)}yshad${dy.toFixed(1)}`;
    }
    for (const cue of activeCaptions) {
      const s = Math.max(0, cue.start - rangeStart);
      const e = Math.max(s + 0.04, Math.min(rangeEnd - rangeStart, cue.end - rangeStart));
      let body = cue.text;
      if (cs.highlight && cue.words && cue.words.length > 0) {
        body = cue.words
          .map((w) => {
            const csK = Math.max(1, Math.round((w.end - w.start) * 100));
            return `{\\k${csK}}${w.word}`;
          })
          .join(' ');
      }
      events.push(`Dialogue: 3,${formatAssTime(s)},${formatAssTime(e)},Captions,,0,0,0,,{\\pos(${posX},${posY})${capShadowTag}}${body}`);
    }
  }

  return [...lines, '', ...events, ''].join('\n');
}

function resolveGradeCubeText(grade: ColorGrade): string | null {
  let customLut = null;
  if (grade.look && fs.existsSync(grade.look)) {
    try {
      customLut = parseCubeLUT(fs.readFileSync(grade.look, 'utf8'));
    } catch {
      customLut = null;
    }
  }
  return serializeCubeLUT(grade, customLut);
}

export interface ExportResult {
  outputPath: string;
  duration: number;
  loudness?: { lufs: number; truePeak: number };
}

export interface RunningExport {
  cancel: () => void;
  promise: Promise<ExportResult>;
}

// Video edits are snapped to the project frame grid; align them to the output frame clock when
// exporting so cuts land on whole output frames even at NTSC rates like 29.97/23.976.
const CUT_TOLERANCE = 1e-4;
function alignVideoBoundary(t: number, projectFps: number, outFps: number): number {
  const outExact = Math.round(t * outFps) / outFps;
  if (Math.abs(t - outExact) <= CUT_TOLERANCE) return outExact;
  if (projectFps > 0) {
    const idx = Math.round(t * projectFps);
    if (Math.abs(t - idx / projectFps) <= 1e-5) return idx / outFps;
  }
  return t;
}
const fmtT = (t: number): string => t.toFixed(6);

export function startExportProject(
  project: Project,
  options: ExportOptions,
  onProgress: (percent: number, stage: string) => void,
  paths = resolveFFmpeg(),
  fontsDir?: string
): RunningExport {
  let cancelled = false;
  let activeProc: ReturnType<typeof spawn> | null = null;

  const promise = (async (): Promise<ExportResult> => {
    const totalProjDur = projectDuration(project);
    const rangeStart = options.useInOut && project.inPoint !== null ? project.inPoint : 0;
    const rangeEnd =
      options.useInOut && project.outPoint !== null
        ? Math.min(totalProjDur || project.outPoint, project.outPoint)
        : Math.max(0.1, totalProjDur);
    const exportDur = Math.max(0.1, rangeEnd - rangeStart);
    const outW = options.width || project.width;
    const outH = options.height || project.height;
    const outFps = options.fps || project.fps || 30;
    const totalFrames = Math.max(1, Math.round(exportDur * outFps));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-export-'));
    try {
      onProgress(2, 'Preparing filtergraph...');

      const inputs: string[] = [];
      const filterParts: string[] = [];
      let inputIdx = 0;

      // Base black canvas input (index 0)
      inputs.push('-f', 'lavfi', '-i', `color=c=black:s=${outW}x${outH}:r=${outFps}:d=${((totalFrames + 4) / outFps).toFixed(6)}`);
      const baseIdx = inputIdx++;
      let currentVideoLabel = `[${baseIdx}:v]`;

      const assetMap = new Map(project.assets.map((a) => [a.id, a]));
      const hiddenTracks = new Set(project.videoTracks.filter((t) => t.hidden).map((t) => t.id));

      // Composite video tracks bottom-to-top (V1 -> Vn)
      for (let ti = 0; ti < project.videoTracks.length; ti++) {
        const track = project.videoTracks[ti];
        if (hiddenTracks.has(track.id)) continue;

        const clips = project.clips
          .filter(
            (c) =>
              c.trackID === track.id &&
              c.kind !== 'text' &&
              c.kind !== 'audio' &&
              c.start + c.duration > rangeStart + 1e-4 &&
              c.start < rangeEnd - 1e-4
          )
          .sort((a, b) => a.start - b.start);

        for (let ci = 0; ci < clips.length; ci++) {
          const rawClip = clips[ci];
          const alignedStart = alignVideoBoundary(rawClip.start, project.fps || 30, outFps);
          const alignedEnd = alignVideoBoundary(rawClip.start + rawClip.duration, project.fps || 30, outFps);
          if (alignedEnd <= alignedStart + 1e-9) continue;
          const clip =
            Math.abs(alignedStart - rawClip.start) < 1e-9 && Math.abs(alignedEnd - (rawClip.start + rawClip.duration)) < 1e-9
              ? rawClip
              : { ...rawClip, start: alignedStart, duration: alignedEnd - alignedStart };
          const visStart = Math.max(rangeStart, clip.start);
          const visEnd = Math.min(rangeEnd, clip.start + clip.duration);
          if (visEnd <= visStart + 1e-9) continue;
          const visDur = visEnd - visStart;
          const visFrames = Math.max(1, Math.round(visDur * outFps));
          const offsetOnOut = Math.max(0, visStart - rangeStart);
          // Start overlays a hair early so the output frame exactly on a cut never misses the incoming
          // picture; the enable window below still ends before the next frame.
          const placed = offsetOnOut <= CUT_TOLERANCE ? 0 : offsetOnOut - CUT_TOLERANCE;

          let srcInputIdx: number;
          const chain: string[] = [];

          if (clip.kind === 'solid') {
            const hex =
              Math.round(clip.color.r * 255).toString(16).padStart(2, '0') +
              Math.round(clip.color.g * 255).toString(16).padStart(2, '0') +
              Math.round(clip.color.b * 255).toString(16).padStart(2, '0');
            inputs.push('-f', 'lavfi', '-i', `color=c=0x${hex}:s=${outW}x${outH}:r=${outFps}:d=${((visFrames + 2) / outFps).toFixed(6)}`);
            srcInputIdx = inputIdx++;
            chain.push(`fps=${outFps}`, `trim=end_frame=${visFrames}`, 'setpts=PTS-STARTPTS', 'format=rgba');
          } else {
            const asset = clip.assetID ? assetMap.get(clip.assetID) : undefined;
            const videoSource = asset ? (asset.videoRepairPath ?? asset.path) : '';
            if (!asset || !fs.existsSync(videoSource)) continue;
            if (clip.kind === 'image') {
              inputs.push('-loop', '1', '-t', (visDur + 0.2).toFixed(6), '-i', asset.path);
              srcInputIdx = inputIdx++;
              chain.push(`fps=${outFps}`, `trim=end_frame=${visFrames}`, 'setpts=PTS-STARTPTS', 'format=rgba');
            } else {
              const s0 = Math.max(0, clipSourceTime(clip, visStart));
              const s1 = Math.max(s0 + 0.03, clipSourceTime(clip, visEnd));
              if (clip.freeze) {
                inputs.push('-ss', s0.toFixed(6), '-i', videoSource);
                srcInputIdx = inputIdx++;
                chain.push(`trim=duration=0.1`, `tpad=stop_mode=clone:stop_duration=${(visDur + 0.1).toFixed(6)}`, `fps=${outFps}`, `trim=end_frame=${visFrames}`, 'setpts=PTS-STARTPTS', 'format=rgba');
              } else {
                inputs.push('-ss', s0.toFixed(6), '-t', ((s1 - s0) + 0.25).toFixed(6), '-i', videoSource);
                srcInputIdx = inputIdx++;
                const avgSpeed = Math.max(0.05, (s1 - s0) / visDur);
                chain.push(`trim=0:${(s1 - s0 + CUT_TOLERANCE).toFixed(6)}`, 'setpts=PTS-STARTPTS');
                if (clip.reversed) chain.push('reverse', 'setpts=PTS-STARTPTS');
                if (Math.abs(avgSpeed - 1) > 1e-3) chain.push(`setpts=${(1 / avgSpeed).toFixed(6)}*PTS`);
                chain.push(`fps=${outFps}`, `trim=end_frame=${visFrames}`, 'setpts=PTS-STARTPTS', 'format=rgba');
              }
            }
          }

          // Scale to fit output frame + optional transform
          const scaleFactor = clip.transform?.scale ?? 1;
          const scaledW = Math.max(2, Math.round(outW * scaleFactor) & ~1);
          const scaledH = Math.max(2, Math.round(outH * scaleFactor) & ~1);
          chain.push(
            `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease`,
            `pad=${scaledW}:${scaledH}:(ow-iw)/2:(oh-ih)/2:color=black@0`
          );

          // Film grain (before the grade, like the preview compositor)
          if (grainIsActive(clip.grain) && clip.grain) {
            const strength = Math.max(1, Math.round(Math.max(0, Math.min(100, clip.grain.amount)) * 0.6));
            chain.push(`noise=alls=${strength}:allf=t+u`);
          }

          // Color grade via baked 32^3 .cube LUT
          if (clip.grade && !clip.grade.off) {
            const cubeText = resolveGradeCubeText(clip.grade);
            if (cubeText) {
              const cubePath = path.join(tmpDir, `grade_${ti}_${ci}.cube`);
              fs.writeFileSync(cubePath, cubeText, 'utf8');
              chain.push(`lut3d=file='${escapeFFmpegFilterPath(cubePath)}'`);
            }
          }

          // Fades on clip
          if (clip.fadeIn > 0.01) {
            chain.push(`fade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}:alpha=1`);
          }
          if (clip.fadeOut > 0.01) {
            const fadeOutSt = Math.max(0, visDur - clip.fadeOut);
            chain.push(`fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${clip.fadeOut.toFixed(3)}:alpha=1`);
          }

          // Transition In — must match the preview compositor (WebGLCompositor.drawVisualClip):
          // the transition plays over the first `duration` seconds of the clip, over whatever is
          // underneath (lower tracks / base canvas):
          //   dissolve   : alpha *= p                     -> fade in alpha
          //   dipToBlack : rgb *= p (alpha untouched)     -> fade colour from black
          //   wipe       : hard edge at x = 1-p, clip discarded left of it -> right-to-left reveal
          const trans = clip.transitionIn;
          let wipeEnd = -1;
          let wipeP0 = 0;
          if (trans && trans.duration > 0.02) {
            // transition window in timeline time is [clip.start, clip.start + duration);
            // convert to this export segment's local time (0 = visStart)
            const tl0 = clip.start - visStart; // <= 0
            const tl1 = Math.min(clip.start + trans.duration, visEnd) - visStart;
            if (tl1 > 0.02) {
              if (trans.kind === 'wipe') {
                wipeEnd = tl1;
                wipeP0 = Math.max(0, -tl0 / trans.duration);
              } else {
                const td = tl1;
                if (trans.kind === 'dissolve') {
                  chain.push(`fade=t=in:st=0:d=${td.toFixed(4)}:alpha=1`);
                } else if (trans.kind === 'dipToBlack') {
                  chain.push(`fade=t=in:st=0:d=${td.toFixed(4)}:alpha=0`);
                }
              }
            }
          }

          const ox = Math.round((outW - scaledW) / 2 + (clip.transform?.x ?? 0) * outW);
          const oy = Math.round((outH - scaledH) / 2 + (clip.transform?.y ?? 0) * outH);
          const overlayOpts = (from: number, to: number) =>
            `overlay=x=${ox}:y=${oy}:enable='between(t,${fmtT(Math.max(0, from - CUT_TOLERANCE))},${fmtT(to - 1e-6)})':eof_action=repeat`;

          const blendOn = blendIsActive(clip.blend) && clip.blend && !(wipeEnd > 0.02);
          if (blendOn && clip.blend) {
            // Photoshop-style blend of this clip onto the already-composited scene underneath.
            // Render the clip as a full-length RGBA layer (transparent outside its span), blend it
            // with the base, then maskedmerge by the layer's alpha so transforms/fades/transitions
            // and the blend opacity all keep working.
            const key = `${ti}_${ci}`;
            const op = Math.max(0, Math.min(100, clip.blend.opacity)) / 100;
            const padStart = offsetOnOut;
            const padEnd = Math.max(0, exportDur - offsetOnOut - visDur);
            const padChain = [...chain];
            if (padStart > 0.0001) padChain.push(`tpad=start_mode=add:start_duration=${fmtT(padStart)}:color=black@0`);
            if (padEnd > 0.0001) padChain.push(`tpad=stop_mode=add:stop_duration=${fmtT(padEnd)}:color=black@0`);
            padChain.push(`trim=end_frame=${totalFrames}`, 'setpts=PTS-STARTPTS', 'format=rgba');
            if (op < 0.9999) padChain.push(`colorchannelmixer=aa=${op.toFixed(4)}`);
            const layerPre = `[vbl_${key}]`;
            filterParts.push(`[${srcInputIdx}:v]${padChain.join(',')}${layerPre}`);
            const layerA = `[vbla_${key}]`;
            const layerB = `[vblb_${key}]`;
            filterParts.push(`${layerPre}split=2${layerA}${layerB}`);
            const mask = `[vblm_${key}]`;
            filterParts.push(`${layerB}alphaextract,format=gray${mask}`);
            const layerRgb = `[vblg_${key}]`;
            filterParts.push(`${layerA}format=gbrp${layerRgb}`);
            const baseA = `[vba_${key}]`;
            const baseB = `[vbb_${key}]`;
            const blendOut = `[vblo_${key}]`;
            const ffMode: Record<string, string> = {
              normal: 'normal',
              darken: 'darken',
              multiply: 'multiply',
              color_burn: 'burn',
              lighten: 'lighten',
              screen: 'screen',
              color_dodge: 'dodge',
              add: 'addition',
              overlay: 'overlay',
              soft_light: 'softlight',
              hard_light: 'hardlight',
              difference: 'difference',
              exclusion: 'exclusion',
            };
            const m = clip.blend.mode;
            let baseForMerge = baseB;
            if (m === 'normal' || m === 'hue' || m === 'saturation' || m === 'color' || m === 'luminosity') {
              // Plain normal / HSL fallback: no blend filter, so do NOT split the base (an unused split
              // output makes FFmpeg fail with "Filter 'split' has output 0 ... unconnected").
              const basePlain = `[vbp_${key}]`;
              filterParts.push(`${currentVideoLabel}format=gbrp${basePlain}`);
              filterParts.push(`${layerRgb}null${blendOut}`);
              baseForMerge = basePlain;
            } else {
              filterParts.push(`${currentVideoLabel}format=gbrp,split=2${baseA}${baseB}`);
              let blendFilter: string;
              // blend expressions run on 0..255 sample values (not 0..1) and silently wrap instead of clamping.
              if (m === 'linear_burn') blendFilter = `blend=all_expr='max(0,A+B-255)'`;
              else if (m === 'color_burn') blendFilter = `blend=all_expr='if(eq(B,0),0,255-min(255,(255-A)*255/B))'`;
              else blendFilter = `blend=all_mode=${ffMode[m] ?? 'normal'}`;
              // FFmpeg's overlay/hardlight/etc. branch on the first input, which must be the base so the
              // result matches the preview/Photoshop definition (base, then clip on top).
              filterParts.push(`${baseA}${layerRgb}${blendFilter},format=gbrp${blendOut}`);
            }
            const merged = `[vbm_${key}]`;
            filterParts.push(`${baseForMerge}${blendOut}${mask}maskedmerge,format=gbrp${merged}`);
            currentVideoLabel = merged;
          } else if (wipeEnd > 0.02) {
            // Real wipe: reveal the clip with a moving hard alpha edge during [0, wipeEnd),
            // then overlay the remainder normally. geq only runs on the short head segment.
            const dur = trans!.duration.toFixed(4);
            const preLabel = `[vpre_${ti}_${ci}]`;
            filterParts.push(`[${srcInputIdx}:v]${chain.join(',')}${preLabel}`);
            const hasMain = wipeEnd < visDur - 0.01;
            const wipeSrc = `[vw_${ti}_${ci}]`;
            if (hasMain) {
              filterParts.push(`${preLabel}split=2${wipeSrc}[vm_${ti}_${ci}]`);
            } else {
              filterParts.push(`${preLabel}null${wipeSrc}`);
            }
            const wipeExpr = `if(gte(X,W*(1-clip(T/${dur}+${wipeP0.toFixed(6)},0,1))),alpha(X,Y),0)`;
            const wOut = `[v_wipe_${ti}_${ci}]`;
            filterParts.push(
              `${wipeSrc}format=rgba,trim=0:${fmtT(wipeEnd)},setpts=PTS-STARTPTS,` +
                `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${wipeExpr}',` +
                `setpts=PTS+${fmtT(placed)}/TB${wOut}`
            );
            let cur = `[v_comp_${ti}_${ci}a]`;
            filterParts.push(`${currentVideoLabel}${wOut}${overlayOpts(offsetOnOut, offsetOnOut + wipeEnd)}${cur}`);
            if (hasMain) {
              const mOut = `[v_main_${ti}_${ci}]`;
              filterParts.push(
                `[vm_${ti}_${ci}]trim=start=${fmtT(wipeEnd)},setpts=PTS-STARTPTS,` +
                  `setpts=PTS+${fmtT(placed + wipeEnd)}/TB${mOut}`
              );
              const comp2 = `[v_comp_${ti}_${ci}b]`;
              filterParts.push(`${cur}${mOut}${overlayOpts(offsetOnOut + wipeEnd, offsetOnOut + visDur)}${comp2}`);
              cur = comp2;
            }
            currentVideoLabel = cur;
          } else {
            // Shift PTS to clip timeline position
            chain.push(`setpts=PTS+${fmtT(placed)}/TB`);
            const clipLabel = `[vc_${ti}_${ci}]`;
            filterParts.push(`[${srcInputIdx}:v]${chain.join(',')}${clipLabel}`);
            const nextOutLabel = `[v_comp_${ti}_${ci}]`;
            filterParts.push(`${currentVideoLabel}${clipLabel}${overlayOpts(offsetOnOut, offsetOnOut + visDur)}${nextOutLabel}`);
            currentVideoLabel = nextOutLabel;
          }
        }
      }

      // ASS subtitles for Titles & Captions
      const assText = generateAssSubtitles(project, rangeStart, rangeEnd, outW, outH);
      if (assText) {
        const assPath = path.join(tmpDir, 'overlays.ass');
        fs.writeFileSync(assPath, assText, 'utf8');
        const subOut = '[v_sub]';
        let assOpt = `ass='${escapeFFmpegFilterPath(assPath)}'`;
        if (fontsDir && fs.existsSync(fontsDir)) {
          try {
            if (fs.readdirSync(fontsDir).some((f) => /\.(ttf|otf)$/i.test(f))) {
              assOpt += `:fontsdir='${escapeFFmpegFilterPath(fontsDir)}'`;
            }
          } catch {
            /* ignore unreadable font dir */
          }
        }
        filterParts.push(`${currentVideoLabel}${assOpt}${subOut}`);
        currentVideoLabel = subOut;
      }

      // Finalize video format for H.264
      filterParts.push(`${currentVideoLabel}trim=end_frame=${totalFrames},format=yuv420p[vout]`);

      // Audio track mixing
      const anySolo = project.audioTracks.some((t) => t.solo);
      const audioTrackMap = new Map(project.audioTracks.map((t) => [t.id, t]));
      const audioLabels: string[] = [];

      const audioClips = project.clips.filter(
        (c) =>
          c.kind === 'audio' &&
          c.start + c.duration > rangeStart + 1e-4 &&
          c.start < rangeEnd - 1e-4
      );

      for (let ai = 0; ai < audioClips.length; ai++) {
        const clip = audioClips[ai];
        const track = audioTrackMap.get(clip.trackID);
        if (!track || track.muted || (anySolo && !track.solo)) continue;
        const asset = clip.assetID ? assetMap.get(clip.assetID) : undefined;
        if (!asset || !asset.hasAudio || !fs.existsSync(asset.path)) continue;

        const visStart = Math.max(rangeStart, clip.start);
        const visEnd = Math.min(rangeEnd, clip.start + clip.duration);
        const visDur = Math.max(0.03, visEnd - visStart);
        const s0 = Math.max(0, clipSourceTime(clip, visStart));
        const s1 = Math.max(s0 + 0.03, clipSourceTime(clip, visEnd));
        const delayMs = Math.round(Math.max(0, visStart - rangeStart) * 1000);

        inputs.push('-ss', s0.toFixed(4), '-t', ((s1 - s0) + 0.25).toFixed(4), '-i', asset.path);
        const aIdx = inputIdx++;
        const aChain: string[] = [`atrim=0:${(s1 - s0).toFixed(4)}`, 'asetpts=PTS-STARTPTS'];

        if (clip.reversed) aChain.push('areverse', 'asetpts=PTS-STARTPTS');

        const avgSpeed = Math.max(0.05, (s1 - s0) / visDur);
        if (Math.abs(avgSpeed - 1) > 1e-3) {
          // Chain atempo filters to support arbitrary speeds (0.5..2.0 per stage)
          let spd = avgSpeed;
          while (spd > 2.0) {
            aChain.push('atempo=2.0');
            spd /= 2.0;
          }
          while (spd < 0.5) {
            aChain.push('atempo=0.5');
            spd /= 0.5;
          }
          aChain.push(`atempo=${spd.toFixed(4)}`);
        }

        const totalGainLinear = dbToLinear(clip.gainDB + track.gainDB);
        // Per-clip equalizer (same bands as preview: low@110, mid@1k, high@8k)
        const bands = eqBands(clip.eq);
        if (clip.eq && clip.eq.enabled !== false && clip.eq.cutRumble) aChain.push('highpass=f=80:width_type=q:w=0.71');
        if (Math.abs(bands.low) > 0.05) aChain.push(`bass=g=${bands.low.toFixed(2)}:f=110`);
        if (Math.abs(bands.mid) > 0.05) aChain.push(`equalizer=f=1000:t=q:w=1:g=${bands.mid.toFixed(2)}`);
        if (Math.abs(bands.high) > 0.05) aChain.push(`treble=g=${bands.high.toFixed(2)}:f=8000`);
        aChain.push(`volume=${totalGainLinear.toFixed(4)}`);

        if (clip.fadeIn > 0.01) aChain.push(`afade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}`);
        if (clip.fadeOut > 0.01) {
          const fst = Math.max(0, visDur - clip.fadeOut);
          aChain.push(`afade=t=out:st=${fst.toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`);
        }

        aChain.push(`adelay=${delayMs}|${delayMs}`, `apad=whole_dur=${exportDur.toFixed(4)}`);
        const label = `[ac_${ai}]`;
        const streamOrdinal = recordingOrdinal(asset, clip.recording);
        const streamLabel = streamOrdinal > 0 ? `[${aIdx}:a:${streamOrdinal}]` : `[${aIdx}:a]`;
        filterParts.push(`${streamLabel}${aChain.join(',')}${label}`);
        audioLabels.push(label);
      }

      if (audioLabels.length === 0) {
        inputs.push('-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=48000:d=${exportDur.toFixed(4)}`);
        const silentIdx = inputIdx++;
        filterParts.push(`[${silentIdx}:a]anull[a_mixed]`);
      } else if (audioLabels.length === 1) {
        filterParts.push(`${audioLabels[0]}aformat=sample_rates=48000:channel_layouts=stereo[a_mixed]`);
      } else {
        filterParts.push(`${audioLabels.join('')}amix=inputs=${audioLabels.length}:normalize=0:duration=first,aformat=sample_rates=48000:channel_layouts=stereo[a_mixed]`);
      }

      if (options.loudnessTarget !== null && audioLabels.length > 0) {
        filterParts.push(`[a_mixed]loudnorm=I=${options.loudnessTarget}:TP=-1.5:LRA=11[aout]`);
      } else {
        filterParts.push(`[a_mixed]anull[aout]`);
      }

      const encoder = options.encoder === 'auto' ? await detectHardwareEncoder(paths) : options.encoder;
      const crf = options.quality === 'high' ? '16' : options.quality === 'medium' ? '21' : '27';

      const encArgs =
        encoder === 'libx264'
          ? ['-c:v', 'libx264', '-preset', options.quality === 'draft' ? 'veryfast' : 'medium', '-crf', crf]
          : ['-c:v', encoder, '-b:v', options.quality === 'high' ? '20M' : options.quality === 'medium' ? '12M' : '6M'];

      const filterScriptPath = path.join(tmpDir, 'filtergraph.txt');
      fs.writeFileSync(filterScriptPath, filterParts.join(';\n'), 'utf8');

      const ffArgs = [
        '-y',
        ...inputs,
        await filterScriptFlag(paths),
        filterScriptPath,
        '-map', '[vout]',
        '-map', '[aout]',
        ...encArgs,
        '-c:a', 'aac',
        '-b:a', '192k',
        '-t', exportDur.toFixed(4),
        '-movflags', '+faststart',
        '-progress', 'pipe:1',
        options.outputPath,
      ];

      fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
      onProgress(5, `Encoding with ${encoder}...`);

      await new Promise<void>((resolve, reject) => {
        if (cancelled) {
          reject(new Error('Export cancelled'));
          return;
        }
        const proc = spawn(paths.ffmpeg, ffArgs);
        activeProc = proc;
        let stderr = '';
        proc.stderr.on('data', (d: Buffer) => {
          stderr += d.toString();
        });
        proc.stdout.on('data', (d: Buffer) => {
          const text = d.toString();
          const m = /out_time_us=(\d+)/.exec(text);
          if (m) {
            const sec = parseInt(m[1], 10) / 1_000_000;
            const pct = Math.min(98, Math.max(5, Math.round((sec / exportDur) * 95 + 4)));
            onProgress(pct, `Encoding (${Math.min(exportDur, sec).toFixed(1)}s / ${exportDur.toFixed(1)}s)`);
          }
        });
        proc.on('close', (code) => {
          activeProc = null;
          if (cancelled) reject(new Error('Export cancelled'));
          else if (code === 0) resolve();
          else reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-800)}`));
        });
        proc.on('error', (err) => reject(err));
      });

      onProgress(100, 'Done');
      return { outputPath: options.outputPath, duration: exportDur };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  })();

  return {
    cancel: () => {
      cancelled = true;
      if (activeProc) activeProc.kill('SIGTERM');
    },
    promise,
  };
}
