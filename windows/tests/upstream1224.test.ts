import { describe, expect, it } from 'vitest';
import {
  canJoin,
  insertGap,
  joinClips,
  makeClipBase,
  removeRange,
  rippleDelete,
  rippleTrim,
  splitClip,
} from '../src/shared/timelineOps';
import { Clip, ClipKind, ColorGrade, createDefaultProject, Project } from '../src/shared/types';

function clip(trackID: string, kind: ClipKind, start: number, end: number, linkID?: string): Clip {
  return makeClipBase({ trackID, kind, start, duration: end - start, linkID });
}

function span(q: Project, c: Clip): number[] {
  const x = q.clips.find((v) => v.id === c.id);
  return x ? [Math.round(x.start * 100) / 100, Math.round((x.start + x.duration) * 100) / 100] : [];
}

function clean(q: Project): boolean {
  return q.clips.every(
    (x) =>
      x.duration > 0 &&
      !q.clips.some(
        (o) => o.id !== x.id && o.trackID === x.trackID && o.start < x.start + x.duration - 1e-6 && o.start + o.duration > x.start + 1e-6
      )
  );
}

describe('upstream 1224: ripple across tracks, insert_gap and ripple trims', () => {
  function setup() {
    const p = createDefaultProject('Ripple');
    p.fps = 25;
    const v1 = p.videoTracks[0].id;
    const v2 = p.videoTracks[1].id;
    const a1 = p.audioTracks[0].id;
    const a2 = p.audioTracks[1].id;
    const one = 'link-one';
    const two = 'link-two';
    const a = clip(v1, 'solid', 0, 4, one);
    const aSound = clip(a1, 'audio', 0, 3, one);
    const b = clip(v1, 'solid', 4, 8, two);
    const bSound = clip(a1, 'audio', 3, 8, two);
    const title = clip(v2, 'text', 5, 6);
    const music = clip(a2, 'audio', 0, 10);
    const ids = { v1, v2, a1, a2, one, two, a, aSound, b, bSound, title, music };
    return { p: { ...p, clips: [a, aSound, b, bSound, title, music] }, ...ids, every: ['V1', 'V2', 'A1', 'A2'] };
  }

  it('insert_gap opens room on every track and remove_range closes it again', () => {
    const { p, a, b, title, music, a2, every } = setup();
    let q = insertGap(p, 2, 1.5, every);
    expect(clean(q)).toBe(true);
    expect(span(q, a)).toEqual([0, 2]);
    expect(span(q, b)).toEqual([5.5, 9.5]);
    expect(span(q, title)).toEqual([6.5, 7.5]);
    expect(span(q, music)).toEqual([0, 2]);
    expect(Math.max(...q.clips.filter((c) => c.trackID === a2).map((c) => c.start + c.duration))).toBeCloseTo(11.5, 5);

    q = removeRange(q, 2, 3.5, every);
    expect(clean(q)).toBe(true);
    expect(span(q, b)).toEqual([4, 8]);
    expect(span(q, title)).toEqual([5, 6]);
    // linked sound starting before its picture stays with it
    expect(span(q, p.clips.find((c) => c.linkID === 'link-two' && c.kind === 'audio')!)[0]).toBe(3);
  });

  it('ripple_trim longer pushes later clips and keeps music whole', () => {
    const { p, a, aSound, b, bSound, title, music } = setup();
    const q = rippleTrim(p, a.id, 0, 6);
    expect(clean(q)).toBe(true);
    expect(span(q, a)).toEqual([0, 6]);
    expect(span(q, aSound)).toEqual([0, 5]);
    expect(span(q, b)).toEqual([6, 10]);
    expect(span(q, bSound)).toEqual([5, 10]);
    expect(span(q, title)).toEqual([7, 8]);
    expect(span(q, music)).toEqual([0, 10]);
  });

  it('ripple_trim shorter closes the gap on all tracks; moving either edge works', () => {
    const { p, a, b, bSound, title } = setup();
    let q = rippleTrim(p, b.id, 4, 7);
    expect(span(q, b)).toEqual([4, 7]);
    expect(span(q, bSound)).toEqual([3, 7]);
    expect(span(q, title)).toEqual([5, 6]);
    expect(clean(q)).toBe(true);

    q = rippleTrim(p, title.id, 5.4, 6);
    expect(span(q, title)).toEqual([5, 5.6]);

    q = rippleTrim(p, b.id, 3, 8);
    expect(span(q, b)).toEqual([4, 9]);
    expect(span(q, bSound)).toEqual([3, 9]);
    expect(span(q, title)).toEqual([6, 7]);
    expect(span(q, a)).toEqual([0, 4]);
    expect(clean(q)).toBe(true);
  });

  it('ripple delete keeps later titles/sounds with their shots, leaves busy tracks, and respects locks', () => {
    const { p, a, aSound, b, bSound, title, music, v1, v2, a1, a2, two } = setup();
    const onetwo = { ...p };
    const c = clip(v1, 'solid', 8, 12, 'link-c');
    const cSound = clip(a1, 'audio', 8, 12, 'link-c');
    const late = clip(v2, 'text', 9, 10);
    const a3 = 'audio-3';
    const ding = clip(a3, 'audio', 9, 9.5);
    const d: Project = {
      ...onetwo,
      clips: [a, clip(a1, 'audio', 0, 4, 'link-one'), b, clip(a1, 'audio', 4, 8, two), music, c, cSound, late, ding],
      audioTracks: [...onetwo.audioTracks, { id: a3, kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false }],
    };
    // delete the shot b (and its linked sound)
    let q = rippleDelete(d, [b.id]);
    expect(clean(q)).toBe(true);
    expect(span(q, c)).toEqual([4, 8]);
    expect(span(q, cSound)).toEqual([4, 8]);
    expect(span(q, late)).toEqual([5, 6]);
    expect(span(q, ding)).toEqual([5, 5.5]);
    expect(span(q, music)).toEqual([0, 10]);
    expect(span(q, a)).toEqual([0, 4]);

    // deleting a title only closes the title track
    q = rippleDelete({ ...d, clips: [...d.clips, title] }, [title.id]);
    expect(span(q, late)).toEqual([8, 9]);
    expect(span(q, c)).toEqual([8, 12]);
    expect(span(q, ding)).toEqual([9, 9.5]);
    expect(span(q, b)).toEqual([4, 8]);

    // a title over the shot keeps its place when the shot is deleted
    q = rippleDelete({ ...d, clips: [...d.clips, title] }, [b.id]);
    expect(span(q, title)).toEqual([5, 6]);
    expect(span(q, late)).toEqual([9, 10]);
    expect(span(q, c)).toEqual([4, 8]);
    expect(span(q, ding)).toEqual([5, 5.5]);

    // both picked: they go and everything follows the shot
    q = rippleDelete({ ...d, clips: [...d.clips, title] }, [b.id, title.id]);
    expect(span(q, late)).toEqual([5, 6]);
    expect(span(q, c)).toEqual([4, 8]);

    // two separate shots
    q = rippleDelete(d, [a.id, c.id]);
    expect(span(q, b)).toEqual([0, 4]);
    expect(span(q, ding)).toEqual([5, 5.5]);

    // a video on V2 whose sound shares the music track does not move alone
    const pair = 'link-pair';
    const over = clip(v2, 'solid', 13, 14, pair);
    const overSound = clip(a2, 'audio', 13, 14, pair);
    q = rippleDelete({ ...d, clips: [...d.clips, over, overSound] }, [b.id]);
    expect(span(q, over)).toEqual([13, 14]);
    expect(span(q, overSound)).toEqual([13, 14]);
    expect(span(q, c)).toEqual([4, 8]);

    // a locked track stays put on insert_gap
    const locked = { ...p, audioTracks: p.audioTracks.map((t) => (t.id === a2 ? { ...t, locked: true } : t)) };
    const g = insertGap(locked, 2, 1, ['V1', 'V2', 'A1', 'A2']);
    expect(span(g, music)).toEqual([0, 10]);
    expect(span(g, b)).toEqual([5, 9]);
    expect(span(g, clip(a1, 'audio', 0, 4, 'link-one'))).toEqual([]);
  });
});

describe('upstream 1224: Join Clips', () => {
  function makePair() {
    const p = createDefaultProject('Join');
    p.fps = 25;
    const v = p.videoTracks[0].id;
    const s = p.audioTracks[0].id;
    const file = 'asset-1';
    const link = 'link-ab';
    const a = makeClipBase({
      trackID: v,
      kind: 'video',
      assetID: file,
      start: 1,
      duration: 9,
      sourceStart: 2,
      speed: 1.5,
      linkID: link,
      fadeIn: 0.5,
      fadeOut: 1,
      transitionIn: { kind: 'dissolve', duration: 0.5 },
      transform: { scale: 1.2, x: 0.1, y: -0.05 },
    });
    const b = makeClipBase({
      trackID: s,
      kind: 'audio',
      assetID: file,
      start: 1,
      duration: 9,
      sourceStart: 2,
      speed: 1.5,
      linkID: link,
      gainDB: -3,
    });
    const proj: Project = { ...p, assets: [{ id: file, path: 'C:/a.mp4', name: 'a.mp4', kind: 'video', duration: 30, width: 320, height: 180, fps: 25, hasAudio: true }], clips: [a, b] };
    return { proj, a, b, v, s };
  }

  const grade: ColorGrade = {
    look: null, lookIntensity: 1, exposure: 1, contrast: 0, saturation: 0, temperature: 0, tint: 0,
    shadows: { x: 0, y: 0 }, midtones: { x: 0, y: 0 }, highlights: { x: 0, y: 0 },
    shadowsLevel: 0, midtonesLevel: 0, highlightsLevel: 0, off: false,
  };

  it('joins split pieces all the way back, and one cut at a time', () => {
    const { proj, a, b } = makePair();
    let cut = splitClip(proj, a.id, 4).project;
    const toSplit = cut.clips.filter((c) => c.start + c.duration > 7).map((c) => c.id);
    for (const id of toSplit) cut = splitClip(cut, id, 7).project;
    expect(cut.clips.length).toBe(6);
    // splitting clears the copied transition on the new right piece
    expect(cut.clips.filter((c) => Math.abs(c.start - 4) < 0.01).every((c) => c.transitionIn === undefined)).toBe(true);

    const all = cut.clips.map((c) => c.id);
    const back = joinClips(cut, all, 0);
    expect(back.project.clips.length).toBe(2);
    const av = back.project.clips.find((c) => c.id === a.id)!;
    const bs = back.project.clips.find((c) => c.id === b.id)!;
    expect(av).toBeDefined();
    expect(bs).toBeDefined();
    expect(av.start).toBeCloseTo(1, 6);
    expect(av.duration).toBeCloseTo(9, 6);
    expect(av.transitionIn).toEqual(a.transitionIn);
    expect(av.transform).toEqual(a.transform);
    expect(bs.start).toBeCloseTo(1, 6);
    expect(bs.duration).toBeCloseTo(9, 6);
    expect(bs.gainDB).toBe(-3);

    const one = joinClips(cut, [a.id], 4);
    expect(one.project.clips.length).toBe(4);
    expect(one.project.clips.find((c) => c.id === a.id)!.start + one.project.clips.find((c) => c.id === a.id)!.duration).toBeCloseTo(7, 6);
  });

  it('refuses to join when either side has been changed or is locked', () => {
    const { proj, a, v } = makePair();
    let cut = splitClip(proj, a.id, 4).project;
    const toSplit = cut.clips.filter((c) => c.start + c.duration > 7).map((c) => c.id);
    for (const id of toSplit) cut = splitClip(cut, id, 7).project;

    const refuses = (change: (q: Project, i: number) => void) => {
      const q: Project = JSON.parse(JSON.stringify(cut));
      const i = q.clips.findIndex((c) => c.trackID === v && Math.abs(c.start - 4) < 0.01);
      expect(i).toBeGreaterThanOrEqual(0);
      change(q, i);
      expect(canJoin(q, [a.id], 4)).toBe(false);
    };
    refuses((q, i) => { q.clips[i].sourceStart += 0.5; });
    refuses((q, i) => { q.clips[i].grade = { ...grade }; });
    refuses((q, i) => { q.clips[i].start += 1; });
    refuses((q, i) => { q.clips[i].transitionIn = { kind: 'dissolve', duration: 0.5 }; });
    refuses((q, i) => { q.clips[i].speed = 2; });
    refuses((q, i) => { q.clips[i].linkID = undefined; });
    refuses((q, i) => {
      const li = q.clips.findIndex((c) => c.linkID === q.clips[i].linkID && c.kind === 'audio');
      q.clips[li].gainDB = 0;
    });
    refuses((q) => { q.audioTracks[0].locked = true; });
  });
});
