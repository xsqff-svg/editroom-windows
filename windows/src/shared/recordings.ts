import { Clip, MediaAsset } from './types';

/** Valid index into asset.audioRecordings; falls back to the first recording. */
export function clampRecordingIndex(asset: MediaAsset | undefined, value: number | undefined): number {
  const n = asset?.audioRecordings?.length ?? 0;
  if (n <= 1) return 0;
  const i = Number.isFinite(value) ? Math.trunc(value as number) : 0;
  return i >= 0 && i < n ? i : 0;
}

export function recordingIndexForClip(asset: MediaAsset | undefined, clip: Pick<Clip, 'recording'>): number {
  return clampRecordingIndex(asset, clip.recording);
}

/** Ordinal among the file's audio streams for ffmpeg's 0:a:N selector. */
export function recordingOrdinal(asset: MediaAsset | undefined, value: number | undefined): number {
  const idx = clampRecordingIndex(asset, value);
  return asset?.audioRecordings?.[idx]?.index ?? idx;
}
