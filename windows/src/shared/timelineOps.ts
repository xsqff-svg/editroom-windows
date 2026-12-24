import {
  CaptionCue,
  CaptionStyle,
  Clip,
  ClipBlend,
  ClipEQ,
  ClipKind,
  ClipTransform,
  ColorGrade,
  FadeCurve,
  FilmGrain,
  Marker,
  MarkerTint,
  MediaAsset,
  Project,
  RGBA,
  TextStyle,
  Track,
  TrackKind,
  Transition,
  createDefaultTextStyle,
  uid,
} from './types';
import {
  buildSpeedRamp,
  clipPlaysSource,
  clipSourceLength,
  clipSourceTime,
  clipTimelineSpan,
} from './speedRamp';

export function snapFrame(t: number, fps: number): number {
  const f = fps > 0 ? fps : 30;
  return Math.max(0, Math.round(t * f) / f);
}

export function minClipDuration(project: Project): number {
  return 1 / (project.fps > 0 ? project.fps : 30);
}

export function projectDuration(project: Project): number {
  let maxEnd = 0;
  for (const c of project.clips) {
    const e = c.start + c.duration;
    if (e > maxEnd) maxEnd = e;
  }
  return maxEnd;
}

export function getTrackByName(project: Project, name: string): Track | undefined {
  const upper = name.trim().toUpperCase();
  const kind: TrackKind = upper.startsWith('A') ? 'audio' : 'video';
  const idx = parseInt(upper.slice(1), 10);
  if (!Number.isFinite(idx) || idx < 1) return undefined;
  const list = kind === 'video' ? project.videoTracks : project.audioTracks;
  return list[idx - 1];
}

export function getTrackLabel(project: Project, trackID: string): string {
  const vi = project.videoTracks.findIndex((t) => t.id === trackID);
  if (vi >= 0) return `V${vi + 1}`;
  const ai = project.audioTracks.findIndex((t) => t.id === trackID);
  if (ai >= 0) return `A${ai + 1}`;
  return '?';
}

export function getTrackKind(project: Project, trackID: string): TrackKind | null {
  if (project.videoTracks.some((t) => t.id === trackID)) return 'video';
  if (project.audioTracks.some((t) => t.id === trackID)) return 'audio';
  return null;
}

export function isTrackLocked(project: Project, trackID: string): boolean {
  const t = [...project.videoTracks, ...project.audioTracks].find((x) => x.id === trackID);
  return t?.locked ?? false;
}

export function getClipName(project: Project, clip: Clip): string {
  if (clip.kind === 'text') return clip.text.string.trim() || 'Title';
  if (clip.kind === 'solid') return 'Solid';
  const asset = project.assets.find((a) => a.id === clip.assetID);
  return asset?.name ?? 'Offline Clip';
}

export function getAsset(project: Project, assetID?: string): MediaAsset | undefined {
  if (!assetID) return undefined;
  return project.assets.find((a) => a.id === assetID);
}

export function sourceLimit(project: Project, clip: Clip): number | null {
  if (!clipPlaysSource(clip)) return null;
  const asset = getAsset(project, clip.assetID);
  return asset ? asset.duration : null;
}

export function linkedClipIds(project: Project, ids: Iterable<string>): Set<string> {
  const input = new Set(ids);
  const links = new Set<string>();
  for (const c of project.clips) {
    if (input.has(c.id) && c.linkID) links.add(c.linkID);
  }
  const out = new Set(input);
  for (const c of project.clips) {
    if (c.linkID && links.has(c.linkID)) out.add(c.id);
  }
  return out;
}

export function unlockedIds(project: Project, ids: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const c of project.clips) {
    if (ids.has(c.id) && !isTrackLocked(project, c.trackID)) out.add(c.id);
  }
  return out;
}

export interface OverwrittenClip {
  id: string;
  name: string;
  kind: Clip['kind'];
  track: string;
  change: 'removed' | 'trimmed' | 'split';
  was: { start: number; end: number };
  now?: Array<{ start: number; end: number }>;
}

/** Clips that sat underneath a place/move/trim/duplicate edit and were removed, trimmed or split by it. */
export function overwrittenClips(before: Project, after: Project, keptIds: Iterable<string>): OverwrittenClip[] {
  const kept = new Set(keptIds);
  const known = new Set(before.clips.map((c) => c.id));
  const eps = 1e-6;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const hit: OverwrittenClip[] = [];
  for (const c of before.clips) {
    if (kept.has(c.id)) continue;
    const left = after.clips
      .filter((n) => {
        if (n.id === c.id) return true;
        return (
          !known.has(n.id) &&
          !kept.has(n.id) &&
          n.trackID === c.trackID &&
          n.kind === c.kind &&
          n.assetID === c.assetID &&
          n.start >= c.start - eps &&
          n.start + n.duration <= c.start + c.duration + eps
        );
      })
      .sort((a, b) => a.start - b.start);
    if (left.length === 1 && Math.abs(left[0].start - c.start) < eps && Math.abs(left[0].start + left[0].duration - (c.start + c.duration)) < eps) {
      continue;
    }
    const out: OverwrittenClip = {
      id: c.id,
      name: getClipName(before, c),
      kind: c.kind,
      track: getTrackLabel(before, c.trackID),
      change: left.length === 0 ? 'removed' : left.length === 1 ? 'trimmed' : 'split',
      was: { start: r3(c.start), end: r3(c.start + c.duration) },
    };
    if (left.length > 0) out.now = left.map((n) => ({ start: r3(n.start), end: r3(n.start + n.duration) }));
    hit.push(out);
  }
  return hit;
}

function clampFades(clip: Clip): Clip {
  const fadeIn = Math.min(Math.max(0, clip.fadeIn), clip.duration);
  const fadeOut = Math.min(Math.max(0, clip.fadeOut), clip.duration - fadeIn);
  return { ...clip, fadeIn, fadeOut };
}

function resolveOverlapsOnTrack(
  clips: Clip[],
  placed: Clip[],
  fps: number
): Clip[] {
  let result = [...clips];
  const minD = 1 / (fps > 0 ? fps : 30);

  for (const p of placed) {
    const pStart = p.start;
    const pEnd = p.start + p.duration;
    const next: Clip[] = [];

    for (const c of result) {
      if (c.id === p.id || c.trackID !== p.trackID) {
        next.push(c);
        continue;
      }
      const cStart = c.start;
      const cEnd = c.start + c.duration;
      if (cEnd <= pStart + 1e-6 || cStart >= pEnd - 1e-6) {
        next.push(c);
        continue;
      }
      // Left survivor
      if (cStart < pStart - minD) {
        const leftDur = snapFrame(pStart - cStart, fps);
        if (leftDur >= minD) {
          next.push(clampFades({ ...c, duration: leftDur }));
        }
      }
      // Right survivor
      if (cEnd > pEnd + minD) {
        const newRightStart = snapFrame(pEnd, fps);
        const rightDur = snapFrame(cEnd - newRightStart, fps);
        if (rightDur >= minD) {
          const newSrc = clipPlaysSource(c) ? clipSourceTime(c, newRightStart) : c.sourceStart;
          next.push(
            clampFades({
              ...c,
              id: cStart < pStart - minD ? uid() : c.id,
              linkID: cStart < pStart - minD ? undefined : c.linkID,
              start: newRightStart,
              duration: rightDur,
              sourceStart: Math.max(0, newSrc),
            })
          );
        }
      }
    }
    result = next;
  }

  return result;
}

export function findFreeTrack(
  project: Project,
  kind: TrackKind,
  start: number,
  duration: number,
  skipFirst = false
): Track | undefined {
  const tracks = (kind === 'video' ? project.videoTracks : project.audioTracks).slice(skipFirst ? 1 : 0);
  const end = start + duration;
  return tracks.find(
    (t) =>
      !t.locked &&
      !project.clips.some((c) => c.trackID === t.id && c.start < end - 1e-6 && c.start + c.duration > start + 1e-6)
  );
}

export function addTrack(project: Project, kind: TrackKind): { project: Project; track: Track } {
  const track: Track = {
    id: uid(),
    kind,
    hidden: false,
    muted: false,
    gainDB: 0,
    solo: false,
    locked: false,
  };
  return {
    track,
    project:
      kind === 'video'
        ? { ...project, videoTracks: [...project.videoTracks, track] }
        : { ...project, audioTracks: [...project.audioTracks, track] },
  };
}

export function updateTrack(
  project: Project,
  trackID: string,
  patch: Partial<Pick<Track, 'hidden' | 'muted' | 'solo' | 'locked' | 'gainDB' | 'name'>>
): Project {
  const apply = (t: Track): Track => (t.id === trackID ? { ...t, ...patch } : t);
  return {
    ...project,
    videoTracks: project.videoTracks.map(apply),
    audioTracks: project.audioTracks.map(apply),
  };
}

export function makeClipBase(partial: Partial<Clip> & Pick<Clip, 'trackID' | 'kind' | 'start' | 'duration'>): Clip {
  return {
    id: uid(),
    sourceStart: 0,
    speed: 1,
    fadeIn: 0,
    fadeOut: 0,
    gainDB: 0,
    color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
    text: createDefaultTextStyle(),
    ...partial,
  };
}

export function addClipFromAsset(
  project: Project,
  asset: MediaAsset,
  opts: {
    start?: number;
    trackID?: string;
    sourceStart?: number;
    duration?: number;
  } = {}
): { project: Project; added: Clip[] } {
  let next = project;
  const isAudioOnly = asset.kind === 'audio';
  const defaultTrack = isAudioOnly ? next.audioTracks[0] : next.videoTracks[0];
  let targetTrackID = opts.trackID ?? defaultTrack?.id;
  if (!targetTrackID) {
    const created = addTrack(next, isAudioOnly ? 'audio' : 'video');
    next = created.project;
    targetTrackID = created.track.id;
  }

  const trackEnd = next.clips
    .filter((c) => c.trackID === targetTrackID)
    .reduce((m, c) => Math.max(m, c.start + c.duration), 0);

  const start = snapFrame(Math.max(0, opts.start ?? trackEnd), next.fps);
  const sourceStart = Math.max(0, opts.sourceStart ?? 0);
  const defaultDur = asset.kind === 'image' ? 5 : Math.max(minClipDuration(next), asset.duration - sourceStart);
  const maxDur = asset.kind === 'image' ? 3600 : Math.max(minClipDuration(next), asset.duration - sourceStart);
  const duration = snapFrame(Math.min(maxDur, Math.max(minClipDuration(next), opts.duration ?? defaultDur)), next.fps);

  const linkID = asset.kind === 'video' && asset.hasAudio ? uid() : undefined;

  const primaryKind: ClipKind = asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'image' : 'video';
  const primary = makeClipBase({
    trackID: targetTrackID,
    kind: primaryKind,
    assetID: asset.id,
    start,
    duration,
    sourceStart: asset.kind === 'image' ? 0 : sourceStart,
    linkID,
  });

  const added: Clip[] = [primary];

  if (asset.kind === 'video' && asset.hasAudio) {
    // Linked sound goes on an audio track that is free there; create a new one if every track is busy.
    let audioTrack = findFreeTrack(next, 'audio', start, duration);
    if (!audioTrack) {
      const created = addTrack(next, 'audio');
      next = created.project;
      audioTrack = created.track;
    }
    const audioClip = makeClipBase({
      trackID: audioTrack.id,
      kind: 'audio',
      assetID: asset.id,
      start,
      duration,
      sourceStart,
      linkID,
    });
    added.push(audioClip);
  }

  const merged = resolveOverlapsOnTrack([...next.clips, ...added], added, next.fps);
  return { project: { ...next, clips: merged }, added };
}

export function addTitleClip(
  project: Project,
  text: string,
  opts: { start?: number; duration?: number; trackID?: string } = {}
): { project: Project; clip: Clip } {
  let next = project;
  const start = snapFrame(Math.max(0, opts.start ?? 0), next.fps);
  const duration = snapFrame(Math.max(0.2, opts.duration ?? 3), next.fps);
  let trackID = opts.trackID;
  if (!trackID) {
    const free = findFreeTrack(next, 'video', start, duration, true);
    if (free) {
      trackID = free.id;
    } else {
      const created = addTrack(next, 'video');
      next = created.project;
      trackID = created.track.id;
    }
  }
  const clip = makeClipBase({
    trackID,
    kind: 'text',
    start,
    duration,
    text: createDefaultTextStyle(text),
  });
  const merged = resolveOverlapsOnTrack([...next.clips, clip], [clip], next.fps);
  return { project: { ...next, clips: merged }, clip };
}

export function addSolidClip(
  project: Project,
  color: RGBA,
  opts: { start?: number; duration?: number; trackID?: string } = {}
): { project: Project; clip: Clip } {
  let next = project;
  const start = snapFrame(Math.max(0, opts.start ?? 0), next.fps);
  const duration = snapFrame(Math.max(minClipDuration(next), opts.duration ?? 3), next.fps);
  let trackID = opts.trackID;
  if (!trackID) {
    const free = findFreeTrack(next, 'video', start, duration);
    if (free) trackID = free.id;
    else {
      const created = addTrack(next, 'video');
      next = created.project;
      trackID = created.track.id;
    }
  }
  const clip = makeClipBase({
    trackID,
    kind: 'solid',
    start,
    duration,
    color,
  });
  const merged = resolveOverlapsOnTrack([...next.clips, clip], [clip], next.fps);
  return { project: { ...next, clips: merged }, clip };
}

export function moveClips(
  project: Project,
  ids: Iterable<string>,
  deltaStart: number,
  trackOverrides?: Record<string, string>
): Project {
  const moveSet = unlockedIds(project, linkedClipIds(project, ids));
  if (moveSet.size === 0) return project;

  const moving = project.clips.filter((c) => moveSet.has(c.id));
  const minStart = Math.min(...moving.map((c) => c.start));
  const clampedDelta = Math.max(-minStart, deltaStart);

  const moved: Clip[] = moving.map((c) => {
    const nextTrack = trackOverrides?.[c.id];
    const validTrack =
      nextTrack && getTrackKind(project, nextTrack) === getTrackKind(project, c.trackID) && !isTrackLocked(project, nextTrack)
        ? nextTrack
        : c.trackID;
    return {
      ...c,
      start: snapFrame(Math.max(0, c.start + clampedDelta), project.fps),
      trackID: validTrack,
    };
  });

  const movedMap = new Map(moved.map((c) => [c.id, c]));
  const updatedAll = project.clips.map((c) => movedMap.get(c.id) ?? c);
  return {
    ...project,
    clips: resolveOverlapsOnTrack(updatedAll, moved, project.fps),
  };
}

export function trimClipHead(project: Project, clipID: string, newStartRaw: number): Project {
  const target = project.clips.find((c) => c.id === clipID);
  if (!target) return project;
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  const minD = minClipDuration(project);
  let newStart = snapFrame(Math.max(0, newStartRaw), project.fps);
  newStart = Math.min(newStart, target.start + target.duration - minD);

  for (const id of ids) {
    const c = project.clips.find((x) => x.id === id);
    if (c && clipPlaysSource(c)) {
      const earliest = Math.max(0, c.start - clipTimelineSpan(c, 0, c.sourceStart));
      newStart = Math.max(newStart, earliest);
    }
  }
  const delta = newStart - target.start;
  if (Math.abs(delta) < 1e-6) return project;

  const trimmed: Clip[] = [];
  const nextClips = project.clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const cNewStart = snapFrame(Math.max(0, c.start + delta), project.fps);
    const actualDelta = cNewStart - c.start;
    const dur = Math.max(minD, snapFrame(c.duration - actualDelta, project.fps));
    const src = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, cNewStart)) : c.sourceStart;
    const updated = clampFades({ ...c, start: cNewStart, duration: dur, sourceStart: src });
    trimmed.push(updated);
    return updated;
  });

  return {
    ...project,
    clips: resolveOverlapsOnTrack(nextClips, trimmed, project.fps),
  };
}

export function trimClipTail(project: Project, clipID: string, newEndRaw: number): Project {
  const target = project.clips.find((c) => c.id === clipID);
  if (!target) return project;
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  const minD = minClipDuration(project);
  let newEnd = snapFrame(newEndRaw, project.fps);
  newEnd = Math.max(newEnd, target.start + minD);

  for (const id of ids) {
    const c = project.clips.find((x) => x.id === id);
    if (!c) continue;
    const limit = sourceLimit(project, c);
    if (limit !== null) {
      const latest = c.start + clipTimelineSpan(c, c.sourceStart, limit);
      newEnd = Math.min(newEnd, latest);
    }
  }
  const delta = newEnd - (target.start + target.duration);
  if (Math.abs(delta) < 1e-6) return project;

  const trimmed: Clip[] = [];
  const nextClips = project.clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const dur = Math.max(minD, snapFrame(c.duration + delta, project.fps));
    const updated = clampFades({ ...c, duration: dur });
    trimmed.push(updated);
    return updated;
  });

  return {
    ...project,
    clips: resolveOverlapsOnTrack(nextClips, trimmed, project.fps),
  };
}

export function splitClip(
  project: Project,
  clipID: string,
  atTimeRaw: number
): { project: Project; rightIds: string[] } {
  const atTime = snapFrame(atTimeRaw, project.fps);
  const minD = minClipDuration(project);
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  const rightIds: string[] = [];
  const newLinkID = ids.size > 1 ? uid() : undefined;
  const nextClips: Clip[] = [];

  for (const c of project.clips) {
    if (!ids.has(c.id) || atTime <= c.start + minD || atTime >= c.start + c.duration - minD) {
      nextClips.push(c);
      continue;
    }
    const leftDur = snapFrame(atTime - c.start, project.fps);
    const rightDur = snapFrame(c.start + c.duration - atTime, project.fps);
    const rightSrc = clipPlaysSource(c) ? clipSourceTime(c, atTime) : c.sourceStart;

    const left = clampFades({
      ...c,
      duration: leftDur,
      fadeOut: 0,
    });
    const right = clampFades({
      ...c,
      id: uid(),
      linkID: newLinkID ?? (c.linkID ? uid() : undefined),
      start: atTime,
      duration: rightDur,
      sourceStart: Math.max(0, rightSrc),
      fadeIn: 0,
      transitionIn: undefined,
    });
    rightIds.push(right.id);
    nextClips.push(left, right);
  }

  return { project: { ...project, clips: nextClips }, rightIds };
}


/** Deep equality for normalized clips (ignores missing vs undefined keys). */
function sameValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameValue(v, b[i]));
  }
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}

/** The clip with the fields a cut is allowed to change normalized away. */
function joinRest(c: Clip, eps: number): any {
  const r: any = { ...c };
  r.id = '_';
  r.linkID = undefined;
  r.start = 0;
  r.duration = 1;
  r.sourceStart = 0;
  r.fadeIn = 0;
  r.fadeOut = 0;
  if (c.fadeIn < eps) delete r.fadeInCurve;
  if (c.fadeOut < eps) delete r.fadeOutCurve;
  return r;
}

function sameAfterJoin(x: Clip, y: Clip, fps: number): boolean {
  const frame = 0.5 / fps;
  const eps = 1e-3;
  if (Math.abs(x.sourceStart - y.sourceStart) >= frame * Math.max(1, y.speed)) return false;
  if (Math.abs(x.fadeIn - y.fadeIn) >= frame || Math.abs(x.fadeOut - y.fadeOut) >= frame) return false;
  return sameValue(joinRest(x, eps), joinRest(y, eps));
}

/**
 * `a` and `b` as the one clip they were cut from, if the cut is the only difference:
 * the footage runs on across it and everything else about either side still matches, so
 * splitting the joined clip there again gives the same two pieces.
 */
function joinedClip(a: Clip, b: Clip, fps: number): Clip | null {
  const frame = 0.5 / fps;
  const eps = 1e-3;
  if (a.trackID !== b.trackID) return null;
  if (Math.abs(a.start + a.duration - b.start) >= frame) return null;
  if (b.transitionIn) return null;
  if (a.fadeOut >= eps || b.fadeIn >= eps) return null;
  const c: Clip = {
    ...a,
    duration: b.start + b.duration - a.start,
    fadeOut: b.fadeOut,
    fadeOutCurve: b.fadeOutCurve,
  };
  const left: Clip = { ...c, duration: a.duration, fadeOut: 0 };
  const rightDur = b.duration;
  const rightSrc = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, b.start)) : c.sourceStart;
  const right: Clip = {
    ...c,
    id: b.id,
    linkID: b.linkID,
    start: b.start,
    duration: rightDur,
    sourceStart: rightSrc,
    fadeIn: 0,
    fadeOut: Math.min(c.fadeOut, rightDur),
    transitionIn: undefined,
  };
  return sameAfterJoin(left, a, fps) && sameAfterJoin(right, b, fps) ? c : null;
}

function nextJoin(
  project: Project,
  ids: Iterable<string>,
  nearT: number
): { joined: Clip[]; gone: Set<string> } | null {
  const picked = linkedClipIds(project, ids);
  if (picked.size === 0) return null;
  const unlocked = unlockedIds(project, picked);
  if (unlocked.size !== picked.size) return null;
  const groups = new Map<string, Clip[]>();
  for (const c of project.clips) {
    const key = c.linkID ?? c.id;
    const arr = groups.get(key) ?? [];
    arr.push(c);
    groups.set(key, arr);
  }
  const groupOf = (c: Clip): Clip[] => groups.get(c.linkID ?? c.id) ?? [];
  const pickedGroups = new Set(project.clips.filter((c) => picked.has(c.id)).map((c) => c.linkID ?? c.id));
  const one = pickedGroups.size === 1;
  const cuts: Array<{ a: Clip; b: Clip }> = [];
  const tracks = new Set(project.clips.filter((c) => picked.has(c.id)).map((c) => c.trackID));
  for (const track of tracks) {
    const order = project.clips.filter((c) => c.trackID === track).sort((x, y) => x.start - y.start);
    for (let i = 0; i + 1 < order.length; i++) {
      const a = order[i];
      const b = order[i + 1];
      const inA = picked.has(a.id);
      const inB = picked.has(b.id);
      if (one ? inA !== inB : inA && inB) cuts.push({ a, b });
    }
  }
  cuts.sort((x, y) => (one ? Math.abs(x.a.start + x.a.duration - nearT) - Math.abs(y.a.start + y.a.duration - nearT) : x.a.start - y.a.start));
  const fps = project.fps > 0 ? project.fps : 30;
  for (const { a, b } of cuts) {
    const ga = groupOf(a);
    const gb = groupOf(b);
    if (ga.length !== gb.length) continue;
    if ((a.linkID === undefined) !== (b.linkID === undefined)) continue;
    if (a.linkID !== undefined && a.linkID === b.linkID) continue;
    const whole: Clip[] = [];
    for (const x of ga) {
      const y = gb.find((v) => v.trackID === x.trackID);
      if (!y) continue;
      const merged = joinedClip(x, y, fps);
      if (merged) whole.push(merged);
    }
    if (whole.length === ga.length && new Set(ga.map((x) => x.trackID)).size === ga.length) {
      return { joined: whole, gone: new Set(gb.map((x) => x.id)) };
    }
  }
  return null;
}

export function canJoin(project: Project, ids: Iterable<string>, nearT: number): boolean {
  const arr = [...ids];
  return arr.length > 0 && nextJoin(project, arr, nearT) !== null;
}

/** Join Clips: takes out cuts where a clip was split and both sides are still as they were. */
export function joinClips(
  project: Project,
  ids: Iterable<string>,
  nearT: number
): { project: Project; selection: Set<string> } {
  let left = linkedClipIds(project, ids);
  let clips = project.clips.map((c) => ({ ...c }));
  const fps = project.fps > 0 ? project.fps : 30;
  const one = new Set(clips.filter((c) => left.has(c.id)).map((c) => c.linkID ?? c.id)).size === 1;
  let working: Project = { ...project, clips };
  while (true) {
    const next = nextJoin(working, left, nearT);
    if (!next) break;
    const { joined, gone } = next;
    for (const c of joined) {
      const i = clips.findIndex((x) => x.id === c.id);
      if (i >= 0) clips[i] = c;
    }
    clips = clips.filter((c) => !gone.has(c.id));
    working = { ...working, clips };
    const nextLeft = new Set([...left].filter((id) => !gone.has(id)));
    for (const c of joined) nextLeft.add(c.id);
    left = nextLeft;
    if (one || new Set(clips.filter((c) => left.has(c.id)).map((c) => c.linkID ?? c.id)).size === 1) break;
  }
  return { project: { ...project, clips }, selection: left };
}

/** Opens `gap` seconds of empty time at `at` on the chosen unlocked tracks (or all unlocked tracks). */
export function insertGap(project: Project, atRaw: number, durationRaw: number, trackNames?: string[]): Project {
  const fps = project.fps > 0 ? project.fps : 30;
  const at = Math.max(0, atRaw);
  const gap = Math.max(0, durationRaw);
  if (!(gap > 1e-9)) return project;
  const chosen = new Set<string>();
  if (trackNames && trackNames.length > 0) {
    for (const name of trackNames) {
      const tr = getTrackByName(project, name);
      if (tr && !tr.locked) chosen.add(tr.id);
    }
  } else {
    for (const tr of [...project.videoTracks, ...project.audioTracks]) {
      if (!tr.locked) chosen.add(tr.id);
    }
  }
  if (chosen.size === 0) return project;
  let next = project;
  const crossing = next.clips.filter(
    (c) => chosen.has(c.trackID) && c.start < at - 1e-9 && c.start + c.duration > at + 1e-9
  );
  for (const c of crossing) {
    if (next.clips.some((x) => x.id === c.id && x.start < at - 1e-9 && x.start + x.duration > at + 1e-9)) {
      next = splitClip(next, c.id, at).project;
    }
  }
  const eps = 0.5 / fps;
  return {
    ...next,
    clips: next.clips.map((c) => (chosen.has(c.trackID) && c.start >= at - eps ? { ...c, start: c.start + gap } : c)),
  };
}

/**
 * Ripple Delete: deletes clips and closes the gap on their tracks and on every other
 * unlocked track that is empty over the removed range (so later titles/sounds stay with
 * their shots). Tracks with something else playing there stay put.
 */
export function rippleDelete(project: Project, idsInput: Iterable<string>): Project {
  const ids = unlockedIds(project, linkedClipIds(project, idsInput));
  if (ids.size === 0) return project;
  const fps = project.fps > 0 ? project.fps : 30;
  const eps = 0.5 / fps;
  const allTracks = [...project.videoTracks, ...project.audioTracks];
  const depth = new Map<string, number>();
  allTracks.forEach((tr, i) => depth.set(tr.id, i));
  const groups = new Map<string, Clip[]>();
  for (const c of project.clips) {
    if (!ids.has(c.id)) continue;
    const key = c.linkID ?? c.id;
    const arr = groups.get(key) ?? [];
    arr.push(c);
    groups.set(key, arr);
  }
  const sortedGroups = [...groups.values()]
    .map((g) => [...g].sort((x, y) => (depth.get(x.trackID) ?? 0) - (depth.get(y.trackID) ?? 0) || x.start - y.start))
    .sort((ga, gb) => (depth.get(ga[0].trackID) ?? 0) - (depth.get(gb[0].trackID) ?? 0) || ga[0].start - gb[0].start);
  const cuts: Array<{ lead: Clip; removed: Clip[] }> = [];
  for (const g of sortedGroups) {
    const i = cuts.findIndex(
      (cut) =>
        cut.lead.start < g[0].start + g[0].duration - eps &&
        cut.lead.start + cut.lead.duration > g[0].start + eps
    );
    if (i >= 0) cuts[i].removed.push(...g);
    else cuts.push({ lead: g[0], removed: [...g] });
  }
  let clips = project.clips.filter((c) => !ids.has(c.id)).map((c) => ({ ...c }));
  for (const cut of [...cuts].sort((x, y) => y.lead.start - x.lead.start)) {
    const own = new Set(cut.removed.map((r) => r.trackID));
    const leadEnd = cut.lead.start + cut.lead.duration;
    const busy = new Set(
      clips.filter((c) => c.start < leadEnd - eps && c.start + c.duration > cut.lead.start + eps).map((c) => c.trackID)
    );
    const overPicture = project.videoTracks.some(
      (tr) => busy.has(tr.id) && (depth.get(tr.id) ?? 0) < (depth.get(cut.lead.trackID) ?? 0)
    );
    const moving = new Set(allTracks.filter((tr) => !tr.locked && !busy.has(tr.id)).map((tr) => tr.id));
    if (overPicture) {
      for (const trackID of [...moving]) if (!own.has(trackID)) moving.delete(trackID);
    }
    // A video and its linked sound stay together: neither moves if the other's track can't.
    const later = clips.filter((c) => c.linkID !== undefined && c.start >= leadEnd - eps);
    while (true) {
      const stuck = later.find(
        (c) =>
          moving.has(c.trackID) &&
          !own.has(c.trackID) &&
          clips.some((other) => other.linkID === c.linkID && other.id !== c.id && !moving.has(other.trackID))
      );
      if (!stuck) break;
      moving.delete(stuck.trackID);
    }
    for (const c of clips) {
      if (moving.has(c.trackID) && c.start >= leadEnd - eps) c.start = Math.max(0, c.start - cut.lead.duration);
    }
    for (const r of [...cut.removed].sort((a, b) => b.start - a.start)) {
      if (!moving.has(r.trackID)) {
        for (const c of clips) {
          if (c.trackID === r.trackID && c.start >= r.start + r.duration - 1e-6) {
            c.start = Math.max(0, c.start - r.duration);
          }
        }
      }
    }
  }
  return { ...project, clips };
}

/** Moves what starts at/after the boundary by `gap` on unlocked tracks (ids when moving=true). */
function makeRoom(project: Project, after: number, gap: number, ids: Set<string>, moving: boolean): Project {
  const fps = project.fps > 0 ? project.fps : 30;
  const eps = 0.5 / fps;
  const from = new Map<string, number>();
  for (const c of project.clips) {
    if (ids.has(c.id)) from.set(c.trackID, moving ? c.start : c.start + c.duration);
  }
  let later = new Set(
    project.clips
      .filter((c) => !ids.has(c.id) && c.start >= (from.get(c.trackID) ?? after) - eps)
      .map((c) => c.id)
  );
  later = new Set([...linkedClipIds(project, later)].filter((id) => !ids.has(id)));
  const first = new Map<string, number>();
  for (const c of project.clips) {
    if (!later.has(c.id)) continue;
    const cur = first.get(c.trackID);
    first.set(c.trackID, cur === undefined ? c.start : Math.min(cur, c.start));
  }
  const locked = new Set([...project.videoTracks, ...project.audioTracks].filter((tr) => tr.locked).map((tr) => tr.id));
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (locked.has(c.trackID)) return c;
      if (ids.has(c.id)) return moving ? { ...c, start: c.start + gap } : c;
      const f = first.get(c.trackID);
      if (f !== undefined && c.start >= f - eps) return { ...c, start: c.start + gap };
      return c;
    }),
  };
}

/** Ripple Trim (the edit behind trim_clip's ripple flag). */
export function rippleTrim(project: Project, clipID: string, startRaw: number, endRaw: number): Project {
  const original = project.clips.find((c) => c.id === clipID);
  if (!original) return project;
  const fps = project.fps > 0 ? project.fps : 30;
  const eps = 0.5 / fps;
  const minD = 1 / fps;
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  if (!ids.has(original.id)) return project;
  const start = snapFrame(startRaw, fps);
  const end = snapFrame(endRaw, fps);
  const oldStart = original.start;
  const oldEnd = original.start + original.duration;
  let next = project;
  if (end < oldEnd - 1e-9) {
    next = removeRange(next, end, oldEnd);
  }
  if (end > oldEnd + 1e-9) {
    const delta = end - oldEnd;
    next = makeRoom(next, oldEnd, delta, ids, false);
    next = {
      ...next,
      clips: next.clips.map((c) => (ids.has(c.id) ? { ...c, duration: c.duration + delta } : c)),
    };
  }
  if (start > oldStart + 1e-9) {
    const delta = start - oldStart;
    next = {
      ...next,
      clips: next.clips.map((c) => {
        if (!ids.has(c.id) || Math.abs(c.start - oldStart) >= eps) return c;
        const newStart = c.start + delta;
        const newDur = Math.max(minD, c.duration - delta);
        const newSrc = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, newStart)) : c.sourceStart;
        return { ...c, start: newStart, duration: newDur, sourceStart: newSrc, fadeIn: Math.min(c.fadeIn, newDur) };
      }),
    };
    next = removeRange(next, oldStart, start);
  }
  if (start < oldStart - 1e-9) {
    const by = oldStart - start;
    next = makeRoom(next, oldStart, by, ids, true);
    next = {
      ...next,
      clips: next.clips.map((c) => {
        if (!ids.has(c.id)) return c;
        const newStart = Math.max(0, c.start - by);
        const newDur = c.duration + by;
        const newSrc = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, newStart)) : c.sourceStart;
        return { ...c, start: newStart, duration: newDur, sourceStart: newSrc, fadeOut: Math.min(c.fadeOut, newDur) };
      }),
    };
  }
  return next;
}

export function deleteClips(project: Project, ids: Iterable<string>, ripple = false): Project {
  const delSet = unlockedIds(project, linkedClipIds(project, ids));
  if (delSet.size === 0) return project;

  const removed = project.clips.filter((c) => delSet.has(c.id));
  let remaining = project.clips.filter((c) => !delSet.has(c.id));

  if (ripple) {
    // Pull subsequent clips on affected tracks left by removed clip widths (in descending start order)
    const byTrack = new Map<string, Clip[]>();
    for (const r of removed) {
      const arr = byTrack.get(r.trackID) ?? [];
      arr.push(r);
      byTrack.set(r.trackID, arr);
    }
    for (const [trackID, list] of byTrack.entries()) {
      const sorted = [...list].sort((a, b) => b.start - a.start);
      for (const r of sorted) {
        remaining = remaining.map((c) =>
          c.trackID === trackID && c.start >= r.start + r.duration - 1e-6
            ? { ...c, start: snapFrame(Math.max(0, c.start - r.duration), project.fps) }
            : c
        );
      }
    }
  }

  return { ...project, clips: remaining };
}

export function closeGapsOnTrack(project: Project, trackID: string): Project {
  if (isTrackLocked(project, trackID)) return project;
  const onTrack = project.clips.filter((c) => c.trackID === trackID).sort((a, b) => a.start - b.start);
  let cursor = 0;
  const updatedMap = new Map<string, Clip>();
  for (const c of onTrack) {
    const start = snapFrame(cursor, project.fps);
    updatedMap.set(c.id, { ...c, start });
    cursor = start + c.duration;
  }
  return {
    ...project,
    clips: project.clips.map((c) => updatedMap.get(c.id) ?? c),
  };
}

export function detachAudio(project: Project, clipID: string): Project {
  const ids = linkedClipIds(project, [clipID]);
  return {
    ...project,
    clips: project.clips.map((c) => (ids.has(c.id) ? { ...c, linkID: undefined } : c)),
  };
}

export function duplicateClip(
  project: Project,
  clipID: string,
  atTime?: number
): { project: Project; copies: Clip[] } {
  const target = project.clips.find((c) => c.id === clipID);
  if (!target) return { project, copies: [] };
  const ids = linkedClipIds(project, [clipID]);
  const group = project.clips.filter((c) => ids.has(c.id));
  const t0 = Math.min(...group.map((c) => c.start));
  const maxEnd = Math.max(...group.map((c) => c.start + c.duration));
  const at = snapFrame(Math.max(0, atTime ?? maxEnd), project.fps);
  const newLink = group.some((c) => c.linkID) ? uid() : undefined;

  const copies = group.map((c) => ({
    ...c,
    id: uid(),
    linkID: c.linkID ? newLink : undefined,
    start: snapFrame(at + (c.start - t0), project.fps),
  }));
  const merged = resolveOverlapsOnTrack([...project.clips, ...copies], copies, project.fps);
  return { project: { ...project, clips: merged }, copies };
}

export function toggleFreezeFrame(project: Project, clipID: string): Project {
  const target = project.clips.find((c) => c.id === clipID);
  if (!target || target.kind !== 'video') return project;
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  const freeze = !target.freeze;
  return {
    ...project,
    clips: project.clips.map((c) => (ids.has(c.id) && c.kind === 'video' ? { ...c, freeze } : c)),
  };
}

export function toggleReverseClip(project: Project, clipID: string): Project {
  const target = project.clips.find((c) => c.id === clipID);
  if (!target || !clipPlaysSource(target)) return project;
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  const reversed = !target.reversed;
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (!ids.has(c.id)) return c;
      const limit = sourceLimit(project, c);
      if (limit === null) return { ...c, reversed };
      const len = clipSourceLength(c);
      const newSrc = Math.max(0, limit - (c.sourceStart + len));
      return { ...c, reversed, sourceStart: newSrc };
    }),
  };
}

function retimeClips(
  project: Project,
  ids: Set<string>,
  mutator: (c: Clip) => Clip
): Project {
  const minD = minClipDuration(project);
  const deltaByTrack = new Map<string, { afterTime: number; delta: number }[]>();

  let nextClips = project.clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const s0 = c.sourceStart;
    const len = clipSourceLength(c);
    const updated = mutator(c);
    if (!clipPlaysSource(updated)) return updated;
    const newDur = Math.max(minD, snapFrame(clipTimelineSpan(updated, s0, s0 + len), project.fps));
    const delta = newDur - c.duration;
    if (Math.abs(delta) > 1e-6) {
      const list = deltaByTrack.get(c.trackID) ?? [];
      list.push({ afterTime: c.start + c.duration, delta });
      deltaByTrack.set(c.trackID, list);
    }
    return clampFades({ ...updated, duration: newDur });
  });

  // Shift following clips on same track so they stay butted up
  if (deltaByTrack.size > 0) {
    nextClips = nextClips.map((c) => {
      if (ids.has(c.id)) return c;
      const shifts = deltaByTrack.get(c.trackID);
      if (!shifts) return c;
      let totalDelta = 0;
      for (const s of shifts) {
        if (c.start >= s.afterTime - 1e-6) totalDelta += s.delta;
      }
      if (Math.abs(totalDelta) < 1e-6) return c;
      return { ...c, start: snapFrame(Math.max(0, c.start + totalDelta), project.fps) };
    });
  }

  return { ...project, clips: nextClips };
}

export function setClipSpeed(project: Project, clipID: string, speedRaw: number): Project {
  const speed = Math.min(100, Math.max(0.05, speedRaw));
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  return retimeClips(project, ids, (c) => ({ ...c, speed }));
}

export function setClipSpeedRamp(
  project: Project,
  clipID: string,
  opts: { speed?: number; around?: number; from?: number; to?: number; ease?: number; remove?: boolean }
): Project {
  const ids = unlockedIds(project, linkedClipIds(project, [clipID]));
  if (opts.remove) {
    return retimeClips(project, ids, (c) => ({ ...c, ramp: undefined }));
  }
  return retimeClips(project, ids, (c) => {
    const s0 = c.sourceStart;
    const s1 = s0 + Math.max(0.05, clipSourceLength(c));
    const { speed, ramp } = buildSpeedRamp(s0, s1, {
      speed: opts.speed ?? c.speed,
      around: opts.around ?? 1,
      from: opts.from,
      to: opts.to,
      ease: opts.ease,
    });
    return { ...c, speed, ramp };
  });
}

export function setClipsGrade(project: Project, clipIDs: Iterable<string>, grade: ColorGrade | undefined): Project {
  const set = new Set(clipIDs);
  return {
    ...project,
    clips: project.clips.map((c) => (set.has(c.id) ? { ...c, grade } : c)),
  };
}

export function setClipTransform(project: Project, clipID: string, transform: ClipTransform | undefined): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipID ? { ...c, transform } : c)),
  };
}

export function setClipAudio(
  project: Project,
  clipID: string,
  patch: { gainDB?: number; fadeIn?: number; fadeOut?: number; fadeInCurve?: FadeCurve; fadeOutCurve?: FadeCurve }
): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipID ? clampFades({ ...c, ...patch }) : c)),
  };
}

export function setClipEQ(project: Project, clipID: string, patch: Partial<ClipEQ>): Project {
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (c.id !== clipID) return c;
      const base: ClipEQ = c.eq ?? { low: 0, mid: 0, high: 0, enabled: true };
      return { ...c, eq: { ...base, ...patch } };
    }),
  };
}

export function setClipTransition(project: Project, clipID: string, transition: Transition | undefined): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipID ? { ...c, transitionIn: transition } : c)),
  };
}

export function setClipTitleStyle(project: Project, clipID: string, patch: Partial<TextStyle>): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipID && c.kind === 'text' ? { ...c, text: { ...c.text, ...patch } } : c)),
  };
}

export function setClipSolidColor(project: Project, clipID: string, color: RGBA): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipID && c.kind === 'solid' ? { ...c, color } : c)),
  };
}

export function upsertMarker(
  project: Project,
  marker: { id?: string; time?: number; name?: string; tint?: MarkerTint }
): { project: Project; marker: Marker } {
  if (marker.id) {
    const existing = project.markers.find((m) => m.id === marker.id);
    if (existing) {
      const updated: Marker = {
        ...existing,
        time: marker.time !== undefined ? snapFrame(Math.max(0, marker.time), project.fps) : existing.time,
        name: marker.name ?? existing.name,
        tint: marker.tint ?? existing.tint,
      };
      return {
        marker: updated,
        project: {
          ...project,
          markers: project.markers.map((m) => (m.id === marker.id ? updated : m)),
        },
      };
    }
  }
  const created: Marker = {
    id: uid(),
    time: snapFrame(Math.max(0, marker.time ?? 0), project.fps),
    name: marker.name ?? `Marker ${project.markers.length + 1}`,
    tint: marker.tint ?? 'yellow',
  };
  return {
    marker: created,
    project: { ...project, markers: [...project.markers, created] },
  };
}

export function deleteMarkers(project: Project, ids?: Iterable<string>, all = false): Project {
  if (all) return { ...project, markers: [] };
  const set = new Set(ids ?? []);
  return { ...project, markers: project.markers.filter((m) => !set.has(m.id)) };
}

export function setInOutPoints(project: Project, inPoint: number | null, outPoint: number | null): Project {
  const i = inPoint !== null ? snapFrame(Math.max(0, inPoint), project.fps) : null;
  const o = outPoint !== null ? snapFrame(Math.max(0, outPoint), project.fps) : null;
  if (i !== null && o !== null && o <= i) {
    return project;
  }
  return { ...project, inPoint: i, outPoint: o };
}

export function generateCaptionsFromClips(project: Project, targetClipIDs?: string[]): Project {
  const chosen = new Set(targetClipIDs && targetClipIDs.length > 0 ? targetClipIDs : []);
  const audioClips = project.clips.filter(
    (c) =>
      c.kind === 'audio' &&
      (chosen.size === 0 || chosen.has(c.id) || (c.linkID && project.clips.some((v) => chosen.has(v.id) && v.linkID === c.linkID)))
  );

  const cues: CaptionCue[] = [];
  const nextClips = project.clips.map((c) => {
    const isTarget = audioClips.some((a) => a.id === c.id);
    return isTarget ? { ...c, captioned: true } : c;
  });

  for (const clip of audioClips) {
    const asset = getAsset(project, clip.assetID);
    if (!asset?.transcript) continue;
    const clipSrcStart = clip.sourceStart;
    const clipSrcEnd = clip.sourceStart + clipSourceLength(clip);

    for (const seg of asset.transcript.segments) {
      if (seg.end <= clipSrcStart || seg.start >= clipSrcEnd) continue;
      const words = seg.words.length > 0
        ? seg.words
        : seg.text
            .trim()
            .split(/\s+/)
            .map((w, idx, arr) => {
              const dur = (seg.end - seg.start) / Math.max(1, arr.length);
              return { word: w, start: seg.start + idx * dur, end: seg.start + (idx + 1) * dur };
            });

      // Group words into short phrases (up to 6 words or 2.5s)
      let bucket: typeof words = [];
      const flush = () => {
        if (bucket.length === 0) return;
        const s0 = Math.max(clipSrcStart, bucket[0].start);
        const s1 = Math.min(clipSrcEnd, bucket[bucket.length - 1].end);
        if (s1 > s0 + 0.05) {
          const tlStart = clip.start + clipTimelineSpan(clip, clipSrcStart, s0);
          const tlEnd = clip.start + clipTimelineSpan(clip, clipSrcStart, s1);
          cues.push({
            id: uid(),
            start: tlStart,
            end: tlEnd,
            text: bucket.map((b) => b.word).join(' ').trim(),
            words: bucket.map((b) => ({
              word: b.word,
              start: clip.start + clipTimelineSpan(clip, clipSrcStart, Math.max(clipSrcStart, b.start)),
              end: clip.start + clipTimelineSpan(clip, clipSrcStart, Math.min(clipSrcEnd, b.end)),
            })),
          });
        }
        bucket = [];
      };

      for (const w of words) {
        if (w.end <= clipSrcStart || w.start >= clipSrcEnd) continue;
        bucket.push(w);
        if (bucket.length >= 6 || w.end - bucket[0].start >= 2.5) {
          flush();
        }
      }
      flush();
    }
  }

  cues.sort((a, b) => a.start - b.start);
  return {
    ...project,
    clips: nextClips,
    captions: cues,
    captionStyle: { ...project.captionStyle, enabled: cues.length > 0, hidden: false },
  };
}

export function updateCaptionStyle(project: Project, patch: Partial<CaptionStyle>): Project {
  return {
    ...project,
    captionStyle: { ...project.captionStyle, ...patch },
  };
}

export function patchClips(project: Project, ids: Iterable<string>, mutator: (clip: Clip) => Clip): Project {
  const set = new Set(ids);
  let changed = false;
  const clips = project.clips.map((c) => {
    if (!set.has(c.id)) return c;
    const next = mutator(c);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...project, clips } : project;
}

export function setClipsGrain(project: Project, ids: Iterable<string>, grain: FilmGrain | undefined): Project {
  return patchClips(project, ids, (c) => (c.kind === 'text' || c.kind === 'audio' ? c : { ...c, grain }));
}

export function setClipsBlend(project: Project, ids: Iterable<string>, blend: ClipBlend | undefined): Project {
  return patchClips(project, ids, (c) => (c.kind === 'text' || c.kind === 'audio' ? c : { ...c, blend }));
}

/**
 * Reverse playback for every selected clip (and its linked partner when unlocked).
 * With asGroup, the selection is also reflected in time: first..last is mirrored, keeping
 * track assignments and offsets, so the whole group plays backwards in reverse order.
 */
export function reverseClips(project: Project, clipIDs: Iterable<string>, asGroup = false): Project {
  const baseIds = unlockedIds(project, linkedClipIds(project, [...clipIDs]));
  const targets = project.clips.filter((c) => baseIds.has(c.id) && clipPlaysSource(c));
  if (targets.length === 0) return project;
  const newReversed = !targets.every((c) => Boolean(c.reversed));

  const placement = new Map<string, { start: number; sourceStart?: number; transitionIn?: Clip['transitionIn'] }>();

  if (asGroup) {
    const groupIds = baseIds;
    const group = project.clips.filter((c) => groupIds.has(c.id));
    if (group.length > 1) {
      const first = Math.min(...group.map((c) => c.start));
      const last = Math.max(...group.map((c) => c.start + c.duration));
      const proposed: Clip[] = group.map((c) => ({ ...c, start: first + (last - (c.start + c.duration)) }));
      // Refuse if mirroring makes clips overlap on any track.
      let fits = true;
      for (const trackId of new Set(proposed.map((c) => c.trackID))) {
        const list = proposed.filter((c) => c.trackID === trackId).sort((a, b) => a.start - b.start);
        for (let i = 1; i < list.length; i++) {
          if (list[i].start < list[i - 1].start + list[i - 1].duration - 1e-6) {
            fits = false;
            break;
          }
        }
        if (!fits) break;
      }
      if (fits) {
        for (const c of proposed) {
          placement.set(c.id, { start: c.start });
        }
      }
    }
  }

  return {
    ...project,
    clips: project.clips.map((c) => {
      if (!baseIds.has(c.id)) return c;
      let next: Clip = { ...c };
      const moved = placement.get(c.id);
      if (moved) {
        next.start = moved.start;
        if (asGroup) next.transitionIn = undefined;
      }
      if (clipPlaysSource(c) && Boolean(c.reversed) !== newReversed) {
        const limit = sourceLimit(project, c);
        if (limit !== null) {
          const len = clipSourceLength(c);
          next.sourceStart = Math.max(0, limit - (c.sourceStart + len));
        }
        next.reversed = newReversed;
      }
      return next;
    }),
  };
}

/**
 * Take [start, end) out of the sequence on every unlocked track (or the named tracks) and
 * close the gap on those tracks. Clips crossing a boundary are trimmed; clips spanning the
 * whole range are split into a left and right piece; everything after `end` moves left by
 * (end - start). Locked tracks are left untouched.
 */
export function removeRange(project: Project, startRaw: number, endRaw: number, trackNames?: string[]): Project {
  // Ripple math is done on the given times as-is; the MCP handler snaps its
  // arguments to frames before calling this (matching upstream Project.rippleRemove).
  const a = Math.max(0, startRaw);
  const b = endRaw;
  if (!(b > a)) return project;
  const dur = b - a;
  const minD = minClipDuration(project) * 0.5;

  const chosenTracks = new Set<string>();
  if (trackNames && trackNames.length > 0) {
    for (const name of trackNames) {
      const tr = getTrackByName(project, name);
      if (tr && !tr.locked) chosenTracks.add(tr.id);
    }
  } else {
    for (const tr of [...project.videoTracks, ...project.audioTracks]) {
      if (!tr.locked) chosenTracks.add(tr.id);
    }
  }
  if (chosenTracks.size === 0) return project;

  const newLinkForRight = new Map<string, string>();
  const nextClips: Clip[] = [];

  for (const c of project.clips) {
    if (!chosenTracks.has(c.trackID)) {
      nextClips.push(c);
      continue;
    }
    const cs = c.start;
    const ce = c.start + c.duration;
    if (ce <= a) {
      nextClips.push(c);
    } else if (cs >= b) {
      nextClips.push({ ...c, start: Math.max(0, cs - dur) });
    } else if (cs >= a && ce <= b) {
      // completely inside removed range: drop
    } else if (cs < a && ce > b) {
      // spans the whole range: keep left piece and a shifted right piece
      const leftDur = a - cs;
      const rightDur = ce - b;
      if (leftDur > minD) {
        nextClips.push({
          ...c,
          duration: leftDur,
          fadeOut: Math.min(c.fadeOut, leftDur),
        });
      }
      if (rightDur > minD) {
        let rightLink = c.linkID;
        if (c.linkID) {
          if (!newLinkForRight.has(c.linkID)) newLinkForRight.set(c.linkID, uid());
          rightLink = newLinkForRight.get(c.linkID);
        }
        const rightSrc = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, b)) : c.sourceStart;
        nextClips.push({
          ...c,
          id: uid(),
          linkID: rightLink,
          start: a,
          duration: rightDur,
          sourceStart: rightSrc,
          fadeIn: Math.min(c.fadeIn, rightDur),
          transitionIn: undefined,
        });
      }
    } else if (cs < a && ce <= b) {
      // crosses start only: trim tail
      const durLeft = a - cs;
      if (durLeft > minD) {
        nextClips.push({ ...c, duration: durLeft, fadeOut: Math.min(c.fadeOut, durLeft) });
      }
    } else if (cs < b && ce > b) {
      // crosses end only: trim head, remaining piece moves to a
      const durRight = ce - b;
      if (durRight > minD) {
        const newSrc = clipPlaysSource(c) ? Math.max(0, clipSourceTime(c, b)) : c.sourceStart;
        nextClips.push({
          ...c,
          start: a,
          duration: durRight,
          sourceStart: newSrc,
          fadeIn: Math.min(c.fadeIn, durRight),
          transitionIn: undefined,
        });
      }
    } else {
      nextClips.push({ ...c, start: Math.max(0, cs - dur) });
    }
  }

  return {
    ...project,
    clips: nextClips,
    markers: project.markers
      .filter((m) => m.time < a || m.time > b)
      .map((m) => ({ ...m, time: m.time >= b ? Math.max(0, m.time - dur) : m.time })),
    captions: project.captions
      .filter((cue) => cue.end > a && cue.start < b ? false : true)
      .map((cue) => ({ ...cue, start: cue.start >= b ? cue.start - dur : cue.start, end: cue.end >= b ? cue.end - dur : cue.end })),
  };
}

