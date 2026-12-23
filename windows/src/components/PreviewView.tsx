import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { WebGLCompositor } from '../engine/WebGLCompositor';
import { VideoScopesPanel } from './VideoScopesPanel';
import { ScopeTraces, readScopes } from '../shared/videoScopes';
import { useEditorStore } from '../store/editorStore';
import { projectDuration } from '../shared/timelineOps';
import { formatTimecode, parseTimecode } from '../shared/shortcuts';
import { useI18n } from '../shared/i18n';
import { loadAllCustomFonts } from '../shared/fonts';

export const compositorSingleton = new WebGLCompositor();

const ScopesIcon: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.2"
    strokeLinecap="round"
  >
    <path d="M1.5 13.5h13" />
    <circle cx="3" cy="9.2" r="0.7" fill="currentColor" stroke="none" />
    <circle cx="6.4" cy="5" r="0.7" fill="currentColor" stroke="none" />
    <circle cx="9.6" cy="8" r="0.7" fill="currentColor" stroke="none" />
    <circle cx="13" cy="3.6" r="0.7" fill="currentColor" stroke="none" />
  </svg>
);

export const PreviewView: React.FC = () => {
  const { t } = useI18n();
  const project = useEditorStore((s) => s.activeProject());
  const playhead = useEditorStore((s) => s.playhead);
  const playing = useEditorStore((s) => s.playing);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const loop = useEditorStore((s) => s.loop);
  const showScopes = useEditorStore((s) => s.showScopes);
  const timeStyle = useEditorStore((s) => s.timeStyle);
  const meters = useEditorStore((s) => s.meters);

  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const toggleLoop = useEditorStore((s) => s.toggleLoop);
  const toggleScopes = useEditorStore((s) => s.toggleScopes);
  const setMeters = useEditorStore((s) => s.setMeters);

  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const scopeSampleRef = useRef<HTMLCanvasElement | null>(null);
  const lastScopeAtRef = useRef(0);
  const [scopeTraces, setScopeTraces] = useState<ScopeTraces | null>(null);

  const [editingTc, setEditingTc] = useState(false);
  const [tcDraft, setTcDraft] = useState('');
  const [stageBox, setStageBox] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (glCanvasRef.current) {
      compositorSingleton.init(glCanvasRef.current);
    }
  }, []);

  useEffect(() => {
    if (!showScopes) {
      setScopeTraces(null);
      lastScopeAtRef.current = 0;
    }
  }, [showScopes]);

  // Load imported custom fonts into the document once so 2D-canvas title rendering can use them.
  useEffect(() => {
    loadAllCustomFonts().catch(() => undefined);
  }, []);

  // Fit the preview stage while preserving the project aspect ratio. Using a single
  // aspect-ratio box with width:100%/maxHeight:100% breaks the ratio when the window is
  // resized tall/narrow (height gets clamped while width stays 100%), stretching the video.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const recompute = () => {
      const r = stage.getBoundingClientRect();
      const availW = Math.max(1, r.width - 32);
      const availH = Math.max(1, r.height - 32);
      const pw = Math.max(1, project.width);
      const ph = Math.max(1, project.height);
      const s = Math.min(availW / pw, availH / ph);
      setStageBox({ w: Math.max(1, Math.floor(pw * s)), h: Math.max(1, Math.floor(ph * s)) });
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  useEffect(() => {
    const pending = new Set<string>();
    compositorSingleton.onSlotError = (asset) => {
      if (pending.has(asset.id)) return;
      const api = window.editroom;
      if (!api?.ensureProxy) return;
      pending.add(asset.id);
      api
        .ensureProxy(asset.playablePath ?? asset.path)
        .then((proxyPath) => {
          if (proxyPath) {
            useEditorStore.getState().setAssetPlayablePath(asset.id, proxyPath);
          } else {
            pending.delete(asset.id);
          }
        })
        .catch(() => pending.delete(asset.id));
    };
    return () => {
      compositorSingleton.onSlotError = null;
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const state = useEditorStore.getState();
      const proj = state.activeProject();
      const totalDur = Math.max(0.1, projectDuration(proj));
      const rangeStart = proj.inPoint ?? 0;
      const rangeEnd = proj.outPoint ?? totalDur;

      let nextT = state.playhead;
      if (state.playing) {
        nextT += dt * (state.playbackRate || 1);
        if (nextT >= rangeEnd) {
          if (state.loop) {
            nextT = rangeStart;
          } else {
            nextT = rangeEnd;
            state.setPlaying(false);
          }
        } else if (nextT < 0) {
          nextT = 0;
          state.setPlaying(false);
        }
        state.setPlayhead(nextT);
      }

      compositorSingleton.renderFrame(
        proj,
        nextT,
        state.playing,
        state.playbackRate,
        overlayCanvasRef.current
      );

      if (state.showScopes) {
        const nowMs = performance.now();
        if (nowMs - lastScopeAtRef.current >= 1000 / 15) {
          lastScopeAtRef.current = nowMs;
          const source = glCanvasRef.current;
          if (source) {
            let sample = scopeSampleRef.current;
            if (!sample) {
              sample = document.createElement('canvas');
              sample.width = 256;
              sample.height = 144;
              scopeSampleRef.current = sample;
            }
            const sctx = sample.getContext('2d', { willReadFrequently: true });
            if (sctx) {
              try {
                sctx.drawImage(source, 0, 0, 256, 144);
                const image = sctx.getImageData(0, 0, 256, 144);
                setScopeTraces(readScopes(image.data, 256, 144));
              } catch {
                // Canvas is not readable yet; try again on the next sample tick.
              }
            }
          }
        }
      }

      if (state.playing) {
        const m = compositorSingleton.sampleMeters();
        setMeters(m.left, m.right);
      } else if (state.meters.left > 0 || state.meters.right > 0) {
        setMeters(0, 0);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [setMeters]);

  const totalDur = projectDuration(project);
  const frameStep = 1 / (project.fps || 30);

  const commitTimecode = () => {
    setEditingTc(false);
    const parsed = parseTimecode(tcDraft, project.fps);
    if (parsed !== null) setPlayhead(parsed);
  };

  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        background: 'var(--er-bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '0 16px', background: '#050505' }}>
      <div
        ref={stageRef}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          background: '#050505',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'relative',
            aspectRatio: `${project.width} / ${project.height}`,
            width: stageBox ? `${stageBox.w}px` : undefined,
            height: stageBox ? `${stageBox.h}px` : undefined,
            background: '#000',
            boxShadow: '0 8px 32px rgba(0,0,0,0.65)',
            border: '1px solid var(--er-stroke)',
            flexShrink: 0,
          }}
        >
          <canvas
            ref={glCanvasRef}
            width={Math.min(1280, project.width)}
            height={Math.min(1280, Math.round((Math.min(1280, project.width) * project.height) / project.width))}
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
          <canvas
            ref={overlayCanvasRef}
            width={Math.min(1280, project.width)}
            height={Math.min(1280, Math.round((Math.min(1280, project.width) * project.height) / project.width))}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
          />
        </div>

        {/* Stereo VU Meter */}
        <div
          style={{
            position: 'absolute',
            right: 12,
            top: 16,
            bottom: 16,
            width: 12,
            display: 'flex',
            gap: 2,
          }}
          title={t('prev.vuTitle')}
        >
          {[meters.left, meters.right].map((lvl, idx) => (
            <div
              key={idx}
              style={{
                flex: 1,
                background: 'var(--er-well)',
                borderRadius: 2,
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
              }}
            >
              <div
                style={{
                  height: `${Math.min(100, Math.round(lvl * 100))}%`,
                  background: lvl > 0.85 ? 'var(--er-accent)' : 'var(--er-meter-low)',
                  transition: 'height 60ms linear',
                }}
              />
            </div>
          ))}
        </div>
      </div>
      {showScopes && <VideoScopesPanel traces={scopeTraces} />}
      </div>

      {/* Transport Bar */}
      <div
        style={{
          height: 40,
          background: 'var(--er-transport)',
          borderTop: '1px solid var(--er-stroke)',
          borderBottom: '1px solid var(--er-stroke)',
          padding: '0 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 160 }}>
          {editingTc ? (
            <input
              autoFocus
              value={tcDraft}
              onChange={(e) => setTcDraft(e.target.value)}
              onBlur={commitTimecode}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTimecode();
                if (e.key === 'Escape') setEditingTc(false);
              }}
              style={{
                width: 96,
                background: 'var(--er-field)',
                border: '1px solid var(--er-accent)',
                borderRadius: 4,
                padding: '2px 6px',
                fontFamily: 'Consolas, monospace',
                fontSize: 12,
              }}
            />
          ) : (
            <button
              onClick={() => {
                setTcDraft(formatTimecode(playhead, project.fps, timeStyle));
                setEditingTc(true);
              }}
              title={t('prev.tcTip')}
              style={{
                fontFamily: 'Consolas, monospace',
                fontSize: 12.5,
                fontWeight: 600,
                color: 'var(--er-text)',
              }}
            >
              {formatTimecode(playhead, project.fps, timeStyle)}
            </button>
          )}
          <span style={{ color: 'var(--er-text-faint)', fontFamily: 'Consolas, monospace', fontSize: 11.5 }}>
            / {formatTimecode(totalDur, project.fps, timeStyle)}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            onClick={() => setPlayhead(project.inPoint ?? 0)}
            title={t('prev.goStart')}
            style={{ padding: 5, color: 'var(--er-text-dim)' }}
          >
            <SkipBack size={14} />
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              setPlayhead(Math.max(0, playhead - frameStep));
            }}
            title={t('prev.prevFrame')}
            style={{ padding: 5, color: 'var(--er-text-dim)' }}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            onClick={() => setPlaying(!playing)}
            title={t('prev.playPause')}
            style={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              background: 'var(--er-text)',
              color: 'var(--er-on-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />}
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              setPlayhead(playhead + frameStep);
            }}
            title={t('prev.nextFrame')}
            style={{ padding: 5, color: 'var(--er-text-dim)' }}
          >
            <ChevronRight size={15} />
          </button>
          <button
            onClick={() => setPlayhead(project.outPoint ?? totalDur)}
            title={t('prev.goEnd')}
            style={{ padding: 5, color: 'var(--er-text-dim)' }}
          >
            <SkipForward size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 160, justifyContent: 'flex-end' }}>
          {playing && playbackRate !== 1 && (
            <span style={{ fontSize: 11, color: 'var(--er-accent)', fontWeight: 600 }}>{playbackRate}×</span>
          )}
          <span style={{ fontSize: 11, color: 'var(--er-text-faint)' }}>
            {project.width}×{project.height} · {project.fps}fps
          </span>
          <button
            onClick={toggleScopes}
            title={t('prev.scopes')}
            style={{ padding: 4, color: showScopes ? 'var(--er-accent)' : 'var(--er-text-dim)' }}
          >
            <ScopesIcon />
          </button>
          <button
            onClick={toggleLoop}
            title={t('prev.loop')}
            style={{ padding: 4, color: loop ? 'var(--er-accent)' : 'var(--er-text-dim)' }}
          >
            <Repeat size={14} />
          </button>
          <button
            onClick={() => stageRef.current?.requestFullscreen?.()}
            title={t('prev.fullscreen')}
            style={{ padding: 4, color: 'var(--er-text-dim)' }}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};

export async function renderFrameSnapshotDataUrl(time?: number): Promise<string | null> {
  const state = useEditorStore.getState();
  const project = state.activeProject();
  const t = time ?? state.playhead;
  const w = Math.min(640, project.width);
  const h = Math.round((w * project.height) / Math.max(1, project.width));

  const domCanvases = document.querySelectorAll('canvas');
  const mainGl = domCanvases[0] as HTMLCanvasElement | undefined;
  const mainOv = domCanvases[1] as HTMLCanvasElement | undefined;
  if (mainGl) {
    compositorSingleton.renderFrame(project, t, false, 1, mainOv ?? null);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(mainGl, 0, 0, w, h);
    if (mainOv) ctx.drawImage(mainOv, 0, 0, w, h);
    return out.toDataURL('image/png');
  }
  return null;
}
