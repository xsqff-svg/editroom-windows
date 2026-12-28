/** Viewer playback speeds (View > Playback Speed on macOS). */
export const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

export function isPlaybackSpeed(v: number): boolean {
  return PLAYBACK_SPEEDS.some((s) => Math.abs(s - v) < 1e-9);
}

export function speedLabel(s: number): string {
  return `${Number.isInteger(s) ? s : s.toString()}×`;
}
