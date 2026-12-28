import React, { useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Bookmark,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  MousePointer2,
  Scissors,
  Square,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEditorStore } from '../store/editorStore';
import { Clip, MarkerTint, MediaAsset, Track } from '../shared/types';
import { canJoin, getClipName, projectDuration, snapFrame } from '../shared/timelineOps';
import { formatTimecode } from '../shared/shortcuts';
import { useI18n } from '../shared/i18n';
import { clipPlaybackSourceTime } from '../shared/speedRamp';
import { clampRecordingIndex } from '../shared/recordings';

const RULER_H = 26;
const TRACK_H = 54;
const HEADER_W = 148;

const MARKER_COLORS: Record<MarkerTint, string> = {
  yellow: '#F2B33D',
  red: '#F0503C',
  blue: '#5B9BF0',
  green: '#6CC08B',
  purple: '#B07CF0',
};

let markerMeasureCtx: CanvasRenderingContext2D | null = null;
function markerTextWidth(text: string): number {
  if (typeof document === 'undefined') return text.length * 6;
  if (!markerMeasureCtx) markerMeasureCtx = document.createElement('canvas').getContext('2d');
  if (!markerMeasureCtx) return text.length * 6;
  markerMeasureCtx.font = '500 10px Consolas, monospace';
  return Math.ceil(markerMeasureCtx.measureText(text).width);
}

const WaveformMini: React.FC<{ peaks: number[]; width: number; height: number }> = ({ peaks, width, height }) => {
  if (!peaks.length || width < 8) return null;
  const bars = Math.max(4, Math.min(180, Math.floor(width / 3)));
  const step = peaks.length / bars;
  return (
    <svg width={width} height={height} style={{ position: 'absolute', inset: 0, opacity: 0.45, pointerEvents: 'none' }}>
      {Array.from({ length: bars }, (_, i) => {
        const p = peaks[Math.min(peaks.length - 1, Math.floor(i * step))] || 0.05;
        const bh = Math.max(2, p * (height - 8));
        const y = (height - bh) / 2;
        return <rect key={i} x={i * (width / bars)} y={y} width={Math.max(1.5, width / bars - 1)} height={bh} rx={1} fill="var(--er-text)" />;
      })}
    </svg>
  );
};

const Filmstrip: React.FC<{ clip: Clip; asset: MediaAsset; width: number; pxPerSec: number }> = ({
  clip,
  asset,
  width,
  pxPerSec,
}) => {
  const url = asset.filmstripDataUrl || asset.thumbnailDataUrl;
  if (!url || width < 12) return null;
  const frames = asset.filmstripDataUrl ? Math.max(1, asset.filmstripFrames || 1) : 1;
  const aspect = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9;
  const tileH = TRACK_H - 10;
  const tileW = Math.max(20, Math.min(140, tileH * aspect));
  const count = Math.max(1, Math.min(90, Math.ceil(width / tileW)));
  const dur = asset.duration > 0 ? asset.duration : Math.max(0.001, clip.duration);
  const tiles: React.ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const rawTl = clip.start + ((i + 0.5) * tileW) / Math.max(1, pxPerSec);
    const tl = Math.min(clip.start + clip.duration - 1e-4, Math.max(clip.start, rawTl));
    let src = clipPlaybackSourceTime(clip, tl, asset.duration > 0 ? asset.duration : undefined);
    if (!Number.isFinite(src)) src = 0;
    src = Math.max(0, Math.min(dur, src));
    const f = frames > 1 ? Math.min(frames - 1, Math.max(0, Math.floor((src / dur) * frames))) : 0;
    tiles.push(
      <div
        key={i}
        style={{
          flex: '0 0 auto',
          width: tileW,
          height: '100%',
          backgroundImage: `url(${url})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${frames * tileW}px 100%`,
          backgroundPosition: `-${f * tileW}px 0`,
        }}
      />
    );
  }
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        overflow: 'hidden',
        pointerEvents: 'none',
        opacity: 0.94,
      }}
    >
      {tiles}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.08) 46%, rgba(0,0,0,0.3) 100%)',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
};

export const TimelinePanel: React.FC<{ height: number }> = ({ height }) => {
  const { t } = useI18n();
  const project = useEditorStore((s) => s.activeProject());
  const selectedIds = useEditorStore((s) => s.selectedClipIds);
  const playhead = useEditorStore((s) => s.playhead);
  const activeTool = useEditorStore((s) => s.activeTool);
  const snapping = useEditorStore((s) => s.snapping);
  const beatSnap = useEditorStore((s) => s.beatSnap);
  const pxPerSec = useEditorStore((s) => s.pxPerSec);

  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const toggleSnapping = useEditorStore((s) => s.toggleSnapping);
  const toggleBeatSnap = useEditorStore((s) => s.toggleBeatSnap);
  const setPxPerSec = useEditorStore((s) => s.setPxPerSec);
  const setSelectedClipIds = useEditorStore((s) => s.setSelectedClipIds);
  const addClip = useEditorStore((s) => s.addClip);
  const addTitle = useEditorStore((s) => s.addTitle);
  const addSolid = useEditorStore((s) => s.addSolid);
  const addTrack = useEditorStore((s) => s.addTrack);
  const updateTrack = useEditorStore((s) => s.updateTrack);
  const moveClips = useEditorStore((s) => s.moveClips);
  const trimHead = useEditorStore((s) => s.trimHead);
  const trimTail = useEditorStore((s) => s.trimTail);
  const splitAt = useEditorStore((s) => s.splitAt);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const deleteSelected = useEditorStore((s) => s.deleteSelected);
  const addMarkerAtPlayhead = useEditorStore((s) => s.addMarkerAtPlayhead);
  const deleteMarker = useEditorStore((s) => s.deleteMarker);
  const moveMarker = useEditorStore((s) => s.moveMarker);
  const joinSelectedClips = useEditorStore((s) => s.joinSelectedClips);
  const setInOut = useEditorStore((s) => s.setInOut);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{
    mode: 'move' | 'trimL' | 'trimR' | 'scrub' | 'marker';
    clipId?: string;
    markerId?: string;
    startX: number;
    origStart: number;
    origEnd: number;
  } | null>(null);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [trimHover, setTrimHover] = useState<{ id: string; edge: 'L' | 'R' } | null>(null);
  const [editingTrack, setEditingTrack] = useState<string | null>(null);
  const [trackNameDraft, setTrackNameDraft] = useState('');

  const totalDur = Math.max(20, projectDuration(project) + 10);
  const timelineWidth = Math.max(900, Math.ceil(totalDur * pxPerSec));
  const assetMap = useMemo(() => new Map<string, MediaAsset>(project.assets.map((a) => [a.id, a])), [project.assets]);

  const beatTimes = useMemo(() => {
    const out: Array<{ time: number; isBar: boolean }> = [];
    for (const c of project.clips) {
      if (c.kind !== 'audio' || !c.assetID) continue;
      const asset = assetMap.get(c.assetID);
      if (!asset?.beats) continue;
      const b = asset.beats;
      b.beats.forEach((bt, idx) => {
        if (bt >= c.sourceStart && bt <= c.sourceStart + c.duration * c.speed) {
          const tlT = c.start + (bt - c.sourceStart) / c.speed;
          out.push({ time: tlT, isBar: (idx - b.barPhase) % 4 === 0 });
        }
      });
    }
    return out;
  }, [project.clips, assetMap]);

  const snapTime = (raw: number, ignoreClipId?: string): number => {
    if (!snapping) return Math.max(0, raw);
    const thresholdSec = 10 / pxPerSec;
    const candidates = [0, playhead];
    if (project.inPoint !== null) candidates.push(project.inPoint);
    if (project.outPoint !== null) candidates.push(project.outPoint);
    for (const c of project.clips) {
      if (c.id === ignoreClipId) continue;
      candidates.push(c.start, c.start + c.duration);
    }
    if (beatSnap) {
      for (const b of beatTimes) candidates.push(b.time);
    }

    let best = raw;
    let bestDist = thresholdSec;
    for (const cand of candidates) {
      const d = Math.abs(raw - cand);
      if (d < bestDist) {
        bestDist = d;
        best = cand;
      }
    }
    setSnapGuide(best !== raw ? best : null);
    return Math.max(0, best);
  };

  const orderedVideoTracks = [...project.videoTracks].reverse();
  const tracks: Array<{ track: Track; label: string }> = [
    ...orderedVideoTracks.map((t, i) => ({ track: t, label: `V${project.videoTracks.length - i}` })),
    ...project.audioTracks.map((t, i) => ({ track: t, label: `A${i + 1}` })),
  ];

  const tickStep = pxPerSec > 120 ? 1 : pxPerSec > 50 ? 2 : pxPerSec > 25 ? 5 : 10;
  const ticks: number[] = [];
  for (let t0 = 0; t0 <= totalDur; t0 += tickStep) ticks.push(t0);

  const clientXToTime = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + el.scrollLeft) / pxPerSec);
  };

  const handleGlobalMouseMove = (e: React.PointerEvent) => {
    if (!dragState) return;
    const dt = (e.clientX - dragState.startX) / pxPerSec;
    if (dragState.mode === 'marker' && dragState.markerId) {
      moveMarker(dragState.markerId, snapFrame(Math.max(0, dragState.origStart + dt), project.fps));
      return;
    }
    if (dragState.mode === 'scrub') {
      setPlayhead(clientXToTime(e.clientX));
      return;
    }
    if (!dragState.clipId) return;
    if (dragState.mode === 'move') {
      const snappedStart = snapTime(Math.max(0, dragState.origStart + dt), dragState.clipId);
      const cur = useEditorStore.getState().activeProject().clips.find((c) => c.id === dragState.clipId);
      if (cur && Math.abs(snappedStart - cur.start) > 1e-4) {
        moveClips([dragState.clipId], snappedStart - cur.start);
      }
    } else if (dragState.mode === 'trimL') {
      const snapped = snapTime(Math.max(0, dragState.origStart + dt), dragState.clipId);
      trimHead(dragState.clipId, snapped);
    } else if (dragState.mode === 'trimR') {
      const snapped = snapTime(Math.max(0.05, dragState.origEnd + dt), dragState.clipId);
      trimTail(dragState.clipId, snapped);
    }
  };

  const handleGlobalMouseUp = () => {
    setDragState(null);
    setSnapGuide(null);
  };

  return (
    <div
      style={{
        height,
        background: 'var(--er-panel)',
        borderTop: '1px solid var(--er-stroke)',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        cursor: dragState && (dragState.mode === 'trimL' || dragState.mode === 'trimR') ? 'ew-resize' : undefined,
      }}
      onPointerMove={handleGlobalMouseMove}
      onPointerUp={handleGlobalMouseUp}
    >
      {/* Timeline Toolbar */}
      <div
        style={{
          height: 34,
          padding: '0 10px',
          borderBottom: '1px solid var(--er-stroke)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            onClick={() => setActiveTool('select')}
            title={t('tl.selectTip')}
            className="er-pill"
            style={{
              height: 22,
              padding: '0 8px',
              borderColor: activeTool === 'select' ? 'var(--er-accent)' : 'var(--er-stroke)',
            }}
          >
            <MousePointer2 size={12} />
          </button>
          <button
            onClick={() => setActiveTool('blade')}
            title={t('tl.bladeTip')}
            className="er-pill"
            style={{
              height: 22,
              padding: '0 8px',
              borderColor: activeTool === 'blade' ? 'var(--er-accent)' : 'var(--er-stroke)',
            }}
          >
            <Scissors size={12} />
          </button>
          <div style={{ width: 1, height: 14, background: 'var(--er-stroke)', margin: '0 4px' }} />
          <button onClick={splitAtPlayhead} className="er-pill" style={{ height: 22, padding: '0 8px', fontSize: 11 }} title={t('tl.splitTip')}>
            {t('tl.split')}
          </button>
          <button
            data-join-clips
            onClick={joinSelectedClips}
            disabled={!canJoin(project, selectedIds, playhead)}
            className="er-pill"
            style={{
              height: 22,
              padding: '0 8px',
              fontSize: 11,
              opacity: canJoin(project, selectedIds, playhead) ? 1 : 0.42,
            }}
            title={t('tl.joinTip')}
          >
            {t('tl.join')}
          </button>
          <button onClick={() => deleteSelected(true)} className="er-pill" style={{ height: 22, padding: '0 8px', fontSize: 11 }} title={t('tl.rippleTip')}>
            <Trash2 size={11} />
            {t('tl.ripple')}
          </button>
          <button onClick={() => addTitle(t('tl.title'))} className="er-pill" style={{ height: 22, padding: '0 8px', fontSize: 11 }} title={t('tl.titleTip')}>
            <Type size={11} />
            {t('tl.title')}
          </button>
          <button onClick={() => addSolid()} className="er-pill" style={{ height: 22, padding: '0 8px', fontSize: 11 }} title={t('tl.solidTip')}>
            <Square size={11} />
            {t('tl.solid')}
          </button>
          <button onClick={() => addMarkerAtPlayhead()} className="er-pill" style={{ height: 22, padding: '0 8px', fontSize: 11 }} title={t('tl.markerTip')}>
            <Bookmark size={11} />
            {t('tl.marker')}
          </button>
          <button onClick={() => setInOut(playhead, project.outPoint)} className="er-pill" style={{ height: 22, padding: '0 6px', fontSize: 10.5 }} title={t('tl.setInTip')}>
            {t('tl.setIn')}
          </button>
          <button onClick={() => setInOut(project.inPoint, playhead)} className="er-pill" style={{ height: 22, padding: '0 6px', fontSize: 10.5 }} title={t('tl.setOutTip')}>
            {t('tl.setOut')}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={toggleSnapping}
            className="er-pill"
            style={{
              height: 22,
              padding: '0 8px',
              fontSize: 11,
              borderColor: snapping ? 'var(--er-accent)' : 'var(--er-stroke)',
            }}
            title={t('tl.snapTip')}
          >
            <Magnet size={11} />
            {t('tl.snap')}
          </button>
          <button
            onClick={toggleBeatSnap}
            className="er-pill"
            style={{
              height: 22,
              padding: '0 8px',
              fontSize: 11,
              borderColor: beatSnap ? 'var(--er-accent)' : 'var(--er-stroke)',
            }}
            title={t('tl.beatsTip')}
          >
            <AudioLines size={11} />
            {t('tl.beats')}
          </button>
          <button onClick={() => setPxPerSec(pxPerSec / 1.25)} title={t('tl.zoomOut')}>
            <ZoomOut size={13} color="var(--er-text-dim)" />
          </button>
          <input
            type="range"
            min={12}
            max={260}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="er-range"
            style={{ width: 88 }}
          />
          <button onClick={() => setPxPerSec(pxPerSec * 1.25)} title={t('tl.zoomIn')}>
            <ZoomIn size={13} color="var(--er-text-dim)" />
          </button>
        </div>
      </div>

      {/* Tracks + Ruler body */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        <div
          style={{
            width: HEADER_W,
            flexShrink: 0,
            background: 'var(--er-panel)',
            borderRight: '1px solid var(--er-stroke)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            style={{
              height: RULER_H,
              borderBottom: '1px solid var(--er-stroke)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px',
              fontSize: 10.5,
              color: 'var(--er-text-faint)',
            }}
          >
            <span>{t('tl.tracks')}</span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button onClick={() => addTrack('video')} title={t('tl.addV')} style={{ color: 'var(--er-text-dim)', fontSize: 10.5 }}>
                +V
              </button>
              <button onClick={() => addTrack('audio')} title={t('tl.addA')} style={{ color: 'var(--er-text-dim)', fontSize: 10.5 }}>
                +A
              </button>
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {project.captionStyle.enabled && (
              <div
                style={{
                  height: 28,
                  padding: '0 8px',
                  borderBottom: '1px solid var(--er-stroke)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  color: 'var(--er-accent)',
                }}
              >
                <span>{t('tl.ccTrack')}</span>
                <span>{project.captions.length}</span>
              </div>
            )}
            {tracks.map(({ track, label }) => (
              <div
                key={track.id}
                style={{
                  height: TRACK_H,
                  padding: '0 8px',
                  borderBottom: '1px solid var(--er-stroke)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                {editingTrack === track.id ? (
                  <input
                    autoFocus
                    onFocus={(e) => e.currentTarget.select()}
                    value={trackNameDraft}
                    onChange={(e) => setTrackNameDraft(e.target.value)}
                    onBlur={() => {
                      updateTrack(track.id, { name: trackNameDraft.trim() });
                      setEditingTrack(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setEditingTrack(null);
                    }}
                    style={{ width: 58, height: 20, fontSize: 11, background: 'var(--er-field)', border: '1px solid var(--er-stroke)', borderRadius: 4, padding: '0 4px' }}
                  />
                ) : (
                  <span
                    title="双击重命名轨道"
                    onDoubleClick={() => {
                      setTrackNameDraft(track.name ?? label);
                      setEditingTrack(track.id);
                    }}
                    style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--er-text-dim)', maxWidth: 70, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'text' }}
                  >
                    {track.name || label}
                  </span>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {track.kind === 'video' ? (
                    <button
                      onClick={() => updateTrack(track.id, { hidden: !track.hidden })}
                      title={track.hidden ? t('tl.showTrack') : t('tl.hideTrack')}
                      style={{ color: track.hidden ? 'var(--er-accent)' : 'var(--er-text-dim)', padding: 2 }}
                    >
                      {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={() => updateTrack(track.id, { muted: !track.muted })}
                        title={track.muted ? t('tl.unmute') : t('tl.mute')}
                        style={{ color: track.muted ? 'var(--er-accent)' : 'var(--er-text-dim)', padding: 2 }}
                      >
                        {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                      </button>
                      <button
                        onClick={() => updateTrack(track.id, { solo: !track.solo })}
                        title={t('tl.solo')}
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '1px 4px',
                          borderRadius: 3,
                          background: track.solo ? 'var(--er-accent)' : 'transparent',
                          color: track.solo ? '#fff' : 'var(--er-text-dim)',
                        }}
                      >
                        S
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => updateTrack(track.id, { locked: !track.locked })}
                    title={track.locked ? t('tl.unlock') : t('tl.lock')}
                    style={{ color: track.locked ? 'var(--er-accent)' : 'var(--er-text-faint)', padding: 2 }}
                  >
                    {track.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Scrollable Timeline Canvas */}
        <div
          ref={scrollRef}
          onWheel={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              setPxPerSec(e.deltaY < 0 ? pxPerSec * 1.15 : pxPerSec / 1.15);
            }
          }}
          style={{
            flex: 1,
            overflow: 'auto',
            position: 'relative',
            background: 'var(--er-bg)',
          }}
        >
          <div style={{ width: timelineWidth, minHeight: '100%', position: 'relative' }}>
            <div
              onPointerDown={(e) => {
                setPlayhead(clientXToTime(e.clientX));
                setDragState({ mode: 'scrub', startX: e.clientX, origStart: 0, origEnd: 0 });
              }}
              style={{
                height: RULER_H,
                background: 'var(--er-panel)',
                borderBottom: '1px solid var(--er-stroke)',
                position: 'sticky',
                top: 0,
                zIndex: 20,
                cursor: 'ew-resize',
              }}
            >
              {(project.inPoint !== null || project.outPoint !== null) && (
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: (project.inPoint ?? 0) * pxPerSec,
                    width: Math.max(4, ((project.outPoint ?? totalDur) - (project.inPoint ?? 0)) * pxPerSec),
                    background: 'rgba(255, 74, 28, 0.18)',
                    borderLeft: project.inPoint !== null ? '2px solid var(--er-accent)' : undefined,
                    borderRight: project.outPoint !== null ? '2px solid var(--er-accent)' : undefined,
                  }}
                />
              )}

              {ticks.map((tk) => (
                <div
                  key={tk}
                  style={{
                    position: 'absolute',
                    left: tk * pxPerSec,
                    top: 0,
                    bottom: 0,
                    borderLeft: '1px solid var(--er-stroke)',
                    paddingLeft: 4,
                    fontSize: 10,
                    lineHeight: `${RULER_H}px`,
                    color: 'var(--er-text-faint)',
                    fontFamily: 'Consolas, monospace',
                  }}
                >
                  {tk}s
                </div>
              ))}

              {[...project.markers]
                .sort((a, b) => a.time - b.time)
                .map((m, i, list) => {
                  const mx = m.time * pxPerSec;
                  const nextX = i + 1 < list.length ? list[i + 1].time * pxPerSec : Infinity;
                  const room = Math.min(150, nextX - mx - 18);
                  const full = markerTextWidth(m.name);
                  const width = full <= room ? full : room >= 30 ? Math.floor(room) : 0;
                  const color = MARKER_COLORS[m.tint] ?? MARKER_COLORS.yellow;
                  return (
                    <React.Fragment key={m.id}>
                      {width > 0 && (
                        <div
                          data-marker-label={m.id}
                          title={m.name}
                          style={{
                            position: 'absolute',
                            left: mx + 1,
                            top: 3,
                            height: RULER_H - 5,
                            width: width + 14,
                            paddingLeft: 10,
                            boxSizing: 'border-box',
                            display: 'flex',
                            alignItems: 'center',
                            background: 'var(--er-panel)',
                            color: 'var(--er-text)',
                            fontSize: 10,
                            fontWeight: 500,
                            fontFamily: 'Consolas, monospace',
                            cursor: 'ew-resize',
                            zIndex: 1,
                          }}
                        >
                          <span
                            style={{
                              display: 'block',
                              width,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {m.name}
                          </span>
                        </div>
                      )}
                      <div
                        data-marker-flag={m.id}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          setDragState({
                            mode: 'marker',
                            markerId: m.id,
                            startX: e.clientX,
                            origStart: m.time,
                            origEnd: m.time,
                          });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          deleteMarker(m.id);
                        }}
                        title={`${m.name} (${t('tl.markerRemoveTip')})`}
                        style={{
                          position: 'absolute',
                          left: mx - 5,
                          top: 2,
                          width: 10,
                          height: 12,
                          background: color,
                          clipPath: 'polygon(0 0, 100% 0, 100% 65%, 50% 100%, 0 65%)',
                          cursor: 'grab',
                          zIndex: 2,
                        }}
                      />
                    </React.Fragment>
                  );
                })}
              {dragState?.mode === 'marker' && (() => {
                const dragged = project.markers.find((m) => m.id === dragState.markerId);
                if (!dragged) return null;
                const color = MARKER_COLORS[dragged.tint] ?? MARKER_COLORS.yellow;
                const left = Math.min(Math.max(0, dragged.time * pxPerSec + 10), Math.max(0, timelineWidth - 110));
                return (
                  <div
                    data-marker-drag-readout={dragged.id}
                    style={{
                      position: 'absolute',
                      left,
                      top: 4,
                      padding: '1px 6px',
                      borderRadius: 4,
                      background: color,
                      color: '#141414',
                      fontSize: 10,
                      fontWeight: 600,
                      fontFamily: 'Consolas, monospace',
                      whiteSpace: 'nowrap',
                      pointerEvents: 'none',
                      zIndex: 25,
                    }}
                  >
                    {formatTimecode(dragged.time, project.fps)}
                  </div>
                );
              })()}
            </div>

            {project.captionStyle.enabled && (
              <div
                style={{
                  height: 28,
                  position: 'relative',
                  background: 'var(--er-lane)',
                  borderBottom: '1px solid var(--er-stroke)',
                }}
              >
                {project.captions.map((cue) => (
                  <div
                    key={cue.id}
                    onClick={() => setPlayhead(cue.start)}
                    style={{
                      position: 'absolute',
                      left: cue.start * pxPerSec,
                      width: Math.max(12, (cue.end - cue.start) * pxPerSec),
                      top: 3,
                      bottom: 3,
                      borderRadius: 4,
                      background: 'rgba(255, 74, 28, 0.25)',
                      border: '1px solid rgba(255, 74, 28, 0.5)',
                      padding: '0 4px',
                      fontSize: 10,
                      lineHeight: '20px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                      textOverflow: 'ellipsis',
                      cursor: 'pointer',
                    }}
                  >
                    {cue.text}
                  </div>
                ))}
              </div>
            )}

            {tracks.map(({ track }, idx) => {
              const clips = project.clips.filter((c) => c.trackID === track.id);
              return (
                <div
                  key={track.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const assetId = e.dataTransfer.getData('application/x-editroom-asset');
                    if (assetId) {
                      const tAt = snapTime(clientXToTime(e.clientX));
                      addClip(assetId, { start: tAt, trackID: track.id });
                    }
                  }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setSelectedClipIds([]);
                  }}
                  style={{
                    height: TRACK_H,
                    position: 'relative',
                    background: idx % 2 === 0 ? 'var(--er-lane)' : 'var(--er-lane-alt)',
                    borderBottom: '1px solid var(--er-stroke)',
                  }}
                >
                  {clips.map((clip) => {
                    const left = clip.start * pxPerSec;
                    const width = Math.max(8, clip.duration * pxPerSec);
                    const selected = selectedIds.includes(clip.id);
                    const asset = clip.assetID ? assetMap.get(clip.assetID) : undefined;
                    const bg =
                      clip.kind === 'audio'
                        ? 'var(--er-audio)'
                        : clip.kind === 'text' || clip.kind === 'solid'
                          ? 'var(--er-text-clip)'
                          : 'var(--er-video)';

                    const trimHovered = trimHover?.id === clip.id ? trimHover.edge : null;
                    const draggingTrim =
                      dragState?.clipId === clip.id && (dragState.mode === 'trimL' || dragState.mode === 'trimR');
                    return (
                      <div
                        key={clip.id}
                        data-clip-id={clip.id}
                        onPointerMove={(e) => {
                          if (activeTool === 'blade') return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const lx = e.clientX - rect.left;
                          const edge: 'L' | 'R' | null = lx < 7 ? 'L' : lx > rect.width - 7 ? 'R' : null;
                          if (!edge) {
                            if (trimHover?.id === clip.id) setTrimHover(null);
                          } else if (trimHover?.id !== clip.id || trimHover.edge !== edge) {
                            setTrimHover({ id: clip.id, edge });
                          }
                        }}
                        onPointerLeave={() => {
                          if (dragState?.clipId !== clip.id) {
                            setTrimHover((h) => (h?.id === clip.id ? null : h));
                          }
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (activeTool === 'blade') {
                            const tCut = clientXToTime(e.clientX);
                            splitAt(clip.id, tCut);
                            return;
                          }
                          if (e.ctrlKey || e.metaKey || e.shiftKey) {
                            setSelectedClipIds(
                              selectedIds.includes(clip.id)
                                ? selectedIds.filter((id) => id !== clip.id)
                                : [...selectedIds, clip.id]
                            );
                            return;
                          }
                          setSelectedClipIds([clip.id]);
                          const rect = e.currentTarget.getBoundingClientRect();
                          const localX = e.clientX - rect.left;
                          if (localX < 7) {
                            setDragState({ mode: 'trimL', clipId: clip.id, startX: e.clientX, origStart: clip.start, origEnd: clip.start + clip.duration });
                          } else if (localX > rect.width - 7) {
                            setDragState({ mode: 'trimR', clipId: clip.id, startX: e.clientX, origStart: clip.start, origEnd: clip.start + clip.duration });
                          } else {
                            setDragState({ mode: 'move', clipId: clip.id, startX: e.clientX, origStart: clip.start, origEnd: clip.start + clip.duration });
                          }
                        }}
                        style={{
                          position: 'absolute',
                          left,
                          width,
                          top: 4,
                          bottom: 4,
                          borderRadius: 6,
                          background: bg,
                          border: selected ? '1.5px solid var(--er-selection)' : '1px solid var(--er-clip-stroke)',
                          overflow: 'hidden',
                          cursor: activeTool === 'blade' ? 'crosshair' : draggingTrim || trimHovered ? 'ew-resize' : 'grab',
                          display: 'flex',
                          alignItems: 'flex-start',
                          padding: '4px 7px',
                        }}
                      >
                        {clip.kind === 'audio' && (() => {
                          const peaks =
                            asset?.audioRecordings?.[clampRecordingIndex(asset, clip.recording)]?.waveform ??
                            asset?.waveform;
                          return peaks ? <WaveformMini peaks={peaks} width={width} height={TRACK_H - 8} /> : null;
                        })()}
                        {(clip.kind === 'video' || clip.kind === 'image') && asset && (
                          <Filmstrip clip={clip} asset={asset} width={width} pxPerSec={pxPerSec} />
                        )}
                        <span
                          style={{
                            position: 'relative',
                            zIndex: 1,
                            fontSize: 11,
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            color: 'var(--er-text)',
                            textShadow: '0 1px 3px rgba(0,0,0,0.95)',
                          }}
                        >
                          {getClipName(project, clip)}
                          {clip.speed !== 1 ? ` · ${clip.speed}×` : ''}
                          {clip.reversed ? ' ◀' : ''}
                          {clip.freeze ? ' ❄' : ''}
                        </span>
                        {clip.grade && !clip.grade.off && (
                          <span
                            title="Graded"
                            style={{
                              position: 'relative',
                              zIndex: 1,
                              marginLeft: 5,
                              width: 9,
                              height: 9,
                              borderRadius: '50%',
                              flexShrink: 0,
                              background: 'conic-gradient(#ff5b4a, #ffd24a, #5be38a, #4ab8ff, #b76bff, #ff5b4a)',
                              boxShadow: '0 0 0 1px rgba(0,0,0,0.45)',
                            }}
                          />
                        )}
                        {clip.grain?.on && (
                          <span title="Film grain" style={{ position: 'relative', zIndex: 1, marginLeft: 4, fontSize: 9, opacity: 0.8 }}>▦</span>
                        )}
                        {clip.blend?.on && (
                          <span title={`Blend: ${clip.blend.mode}`} style={{ position: 'relative', zIndex: 1, marginLeft: 4, fontSize: 9, opacity: 0.8 }}>◐</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {beatTimes.map((b, i) => (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: b.time * pxPerSec,
                  top: RULER_H,
                  bottom: 0,
                  width: 1,
                  background: b.isBar ? 'rgba(255, 74, 28, 0.25)' : 'rgba(255, 255, 255, 0.06)',
                  pointerEvents: 'none',
                }}
              />
            ))}

            {snapGuide !== null && (
              <div
                style={{
                  position: 'absolute',
                  left: snapGuide * pxPerSec,
                  top: 0,
                  bottom: 0,
                  width: 1,
                  background: '#F2C14E',
                  pointerEvents: 'none',
                  zIndex: 25,
                }}
              />
            )}

            <div
              style={{
                position: 'absolute',
                left: playhead * pxPerSec,
                top: 0,
                bottom: 0,
                width: 1.5,
                background: 'var(--er-accent)',
                pointerEvents: 'none',
                zIndex: 30,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: -5,
                  width: 11,
                  height: 11,
                  background: 'var(--er-accent)',
                  clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)',
                }}
              />
            </div>

            {project.clips.length === 0 && (
              <div
                style={{
                  position: 'absolute',
                  inset: `${RULER_H}px 0 0 0`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--er-hint)',
                  fontSize: 13,
                  pointerEvents: 'none',
                }}
              >
                {t('tl.emptyHint')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
