import { Clip, SpeedRamp } from './types';

function blendLogSpeed(a: number, b: number, u: number): number {
  const e = u * u * (3 - 2 * u);
  return Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * e);
}

export function rampSpeedAt(ramp: SpeedRamp, s: number, mid: number): number {
  if (s < ramp.inTo) {
    if (s <= ramp.inFrom) return ramp.startSpeed;
    return blendLogSpeed(ramp.startSpeed, mid, (s - ramp.inFrom) / Math.max(1e-9, ramp.inTo - ramp.inFrom));
  }
  if (s > ramp.outFrom) {
    if (s >= ramp.outTo) return ramp.endSpeed;
    return blendLogSpeed(mid, ramp.endSpeed, (s - ramp.outFrom) / Math.max(1e-9, ramp.outTo - ramp.outFrom));
  }
  return mid;
}

function rampPiece(ramp: SpeedRamp, a: number, b: number, mid: number): number {
  if (b <= a) return 0;
  const va = rampSpeedAt(ramp, a, mid);
  const vb = rampSpeedAt(ramp, b, mid);
  const vm = rampSpeedAt(ramp, (a + b) / 2, mid);
  if (Math.abs(va - vb) < 1e-12 && Math.abs(va - vm) < 1e-12) {
    return (b - a) / va;
  }
  const n = 24;
  const h = (b - a) / n;
  let sum = 1 / va + 1 / vb;
  for (let i = 1; i < n; i++) {
    sum += (i % 2 === 0 ? 2 : 4) / rampSpeedAt(ramp, a + i * h, mid);
  }
  return (sum * h) / 3;
}

export function rampSpan(ramp: SpeedRamp, s0: number, s1: number, mid: number): number {
  if (s1 < s0) return -rampSpan(ramp, s1, s0, mid);
  const marks = [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo, s1];
  let total = 0;
  let a = s0;
  for (const m of marks) {
    if (m <= a) continue;
    const b = Math.min(m, s1);
    total += rampPiece(ramp, a, b, mid);
    a = b;
    if (a >= s1) break;
  }
  return total;
}

function rampSolve(ramp: SpeedRamp, a: number, b: number, time: number, mid: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (Math.abs(rampSpan(ramp, a, a + (b - a) * m, mid)) < time) lo = m;
    else hi = m;
  }
  return a + (b - a) * ((lo + hi) / 2);
}

export function rampSourceFrom(ramp: SpeedRamp, s0: number, dt: number, mid: number): number {
  if (Math.abs(dt) < 1e-12) return s0;
  const forward = dt > 0;
  let left = Math.abs(dt);
  let a = s0;
  const marks = [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo];
  const stops = forward
    ? marks.filter((m) => m > s0).sort((x, y) => x - y)
    : marks.filter((m) => m < s0).sort((x, y) => y - x);

  for (const m of stops) {
    const t = Math.abs(rampSpan(ramp, a, m, mid));
    if (t >= left) return rampSolve(ramp, a, m, left, mid);
    left -= t;
    a = m;
  }
  const v = rampSpeedAt(ramp, forward ? a + 1e-9 : a - 1e-9, mid);
  return a + (forward ? 1 : -1) * left * v;
}

export function clipPlaysSource(clip: Clip): boolean {
  return (clip.kind === 'video' || clip.kind === 'audio') && !clip.freeze;
}

export function clipSourceTime(clip: Clip, timelineTime: number): number {
  if (!clipPlaysSource(clip)) return clip.sourceStart;
  if (!clip.ramp) {
    return clip.sourceStart + (timelineTime - clip.start) * clip.speed;
  }
  return rampSourceFrom(clip.ramp, clip.sourceStart, timelineTime - clip.start, clip.speed);
}

/** Source time to display at a timeline time, honouring the clip's reversed playback flag.
 *  clipSourceTime stays monotonic (source window used by trim/split/export); preview needs to
 *  walk the source backwards when the clip is reversed. Mirrors the macOS original: the reverse
 *  pass moves sourceStart to the end of the range, and playback measures back from the asset end. */
export function clipPlaybackSourceTime(clip: Clip, timelineTime: number, assetDuration?: number): number {
  const normal = clipSourceTime(clip, timelineTime);
  if (!clip.reversed) return normal;
  const limit = assetDuration ?? normal + 1e-3;
  const source = limit - normal;
  return Math.max(0, Math.min(limit, source));
}

export function clipSourceLength(clip: Clip): number {
  if (!clipPlaysSource(clip)) return 0;
  if (!clip.ramp) return clip.duration * clip.speed;
  return clipSourceTime(clip, clip.start + clip.duration) - clip.sourceStart;
}

export function clipTimelineSpan(clip: Clip, s0: number, s1: number): number {
  if (!clipPlaysSource(clip)) return clip.duration;
  if (!clip.ramp) return (s1 - s0) / clip.speed;
  return rampSpan(clip.ramp, s0, s1, clip.speed);
}

export function buildSpeedRamp(
  s0: number,
  s1: number,
  opts: { speed: number; around?: number; from?: number; to?: number; ease?: number }
): { speed: number; ramp: SpeedRamp | undefined } {
  const mid = Math.min(100, Math.max(0.05, opts.speed));
  const around = Math.min(100, Math.max(0.05, opts.around ?? 1));
  if (Math.abs(mid - around) < 1e-4) {
    return { speed: mid, ramp: undefined };
  }
  const ease = Math.max(0.05, opts.ease ?? 0.4);
  const inTo = Math.min(s1, Math.max(s0, opts.from ?? s0));
  const outFrom = Math.max(inTo, Math.min(s1, opts.to ?? s1));
  const inFrom = Math.max(s0, inTo - ease);
  const outTo = Math.min(s1, outFrom + ease);
  return {
    speed: mid,
    ramp: {
      inFrom,
      inTo,
      outFrom,
      outTo,
      startSpeed: around,
      endSpeed: around,
    },
  };
}
