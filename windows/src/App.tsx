import React, { useEffect, useState } from 'react';
import { TitleBar } from './components/TitleBar';
import { LibraryView } from './components/LibraryView';
import { PreviewView, renderFrameSnapshotDataUrl } from './components/PreviewView';
import { InspectorView } from './components/InspectorView';
import { TimelinePanel } from './components/TimelinePanel';
import { ExportModal } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';
import { handleMcpCommandFromMain, useEditorStore } from './store/editorStore';
import { DEFAULT_SHORTCUTS, eventToCombo } from './shared/shortcuts';
import { projectDuration } from './shared/timelineOps';

export const App: React.FC = () => {
  const [libraryWidth, setLibraryWidth] = useState(260);
  const [timelineHeight, setTimelineHeight] = useState(260);

  const applySettings = useEditorStore((s) => s.applySettings);
  const setMcpStatus = useEditorStore((s) => s.setMcpStatus);
  const setAgentActivity = useEditorStore((s) => s.setAgentActivity);
  const setExportProgress = useEditorStore((s) => s.setExportProgress);

  useEffect(() => {
    const api = window.editroom;
    if (!api) return;

    api.getSettings().then(applySettings).catch(() => undefined);
    api.getMcpStatus().then(setMcpStatus).catch(() => undefined);

    const unsubs = [
      api.onMcpStatus(setMcpStatus),
      api.onMcpActivity(setAgentActivity),
      api.onExportProgress((p) => setExportProgress(p)),
      api.onMcpCommand(async ({ reqId, tool, args }) => {
        try {
          const data = await handleMcpCommandFromMain(tool, args, renderFrameSnapshotDataUrl);
          api.replyMcpCommand(reqId, { ok: true, data });
        } catch (err: any) {
          api.replyMcpCommand(reqId, { ok: false, error: err?.message || String(err) });
        }
      }),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [applySettings, setAgentActivity, setExportProgress, setMcpStatus]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = async (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      const combo = eventToCombo(e);
      if (!combo) return;

      const state = useEditorStore.getState();
      const custom = state.settings.shortcuts || {};
      const matched = DEFAULT_SHORTCUTS.find((sc) => (custom[sc.id] || sc.defaultKey) === combo);
      if (!matched) return;

      e.preventDefault();
      const proj = state.activeProject();
      const step = 1 / (proj.fps || 30);

      switch (matched.id) {
        case 'playPause':
          state.setPlaying(!state.playing);
          break;
        case 'shuttleBack':
          state.setPlaybackRate(-2);
          state.setPlaying(true);
          break;
        case 'shuttleStop':
          state.setPlaying(false);
          state.setPlaybackRate(1);
          break;
        case 'shuttleForward':
          state.setPlaybackRate(state.playing && state.playbackRate >= 1 ? Math.min(8, state.playbackRate * 2) : 2);
          state.setPlaying(true);
          break;
        case 'stepBack':
          state.setPlaying(false);
          state.setPlayhead(Math.max(0, state.playhead - step));
          break;
        case 'stepForward':
          state.setPlaying(false);
          state.setPlayhead(state.playhead + step);
          break;
        case 'jumpBack':
          state.setPlayhead(Math.max(0, state.playhead - 1));
          break;
        case 'jumpForward':
          state.setPlayhead(state.playhead + 1);
          break;
        case 'loop':
          state.toggleLoop();
          break;
        case 'goToStart':
          state.setPlayhead(proj.inPoint ?? 0);
          break;
        case 'goToEnd':
          state.setPlayhead(proj.outPoint ?? projectDuration(proj));
          break;
        case 'selectTool':
          state.setActiveTool('select');
          break;
        case 'bladeTool':
          state.setActiveTool('blade');
          break;
        case 'split':
          state.splitAtPlayhead();
          break;
        case 'addDissolve': {
          const id = state.selectedClipIds[0];
          if (id) state.setTransition(id, { kind: 'dissolve', duration: 0.5 });
          break;
        }
        case 'detachAudio': {
          const id = state.selectedClipIds[0];
          if (id) state.detachAudio(id);
          break;
        }
        case 'duplicate':
          state.duplicateSelected();
          break;
        case 'freezeFrame': {
          const id = state.selectedClipIds[0];
          if (id) state.toggleFreeze(id);
          break;
        }
        case 'reverse': {
          const id = state.selectedClipIds[0];
          if (id) state.toggleReverse(id);
          break;
        }
        case 'copyGrade':
          state.copyGrade();
          break;
        case 'pasteGrade':
          state.pasteGrade();
          break;
        case 'delete':
          state.deleteSelected(false);
          break;
        case 'rippleDelete':
          state.deleteSelected(true);
          break;
        case 'addText':
          state.addTitle(state.settings.uiLanguage === 'en' ? 'Title' : '标题');
          break;
        case 'addMarker':
          state.addMarkerAtPlayhead();
          break;
        case 'setIn':
          state.setInOut(state.playhead, proj.outPoint);
          break;
        case 'setOut':
          state.setInOut(proj.inPoint, state.playhead);
          break;
        case 'clearInOut':
          state.setInOut(null, null);
          break;
        case 'snapping':
          state.toggleSnapping();
          break;
        case 'zoomIn':
          state.setPxPerSec(state.pxPerSec * 1.25);
          break;
        case 'zoomOut':
          state.setPxPerSec(state.pxPerSec / 1.25);
          break;
        case 'zoomToFit': {
          const dur = Math.max(5, projectDuration(proj));
          state.setPxPerSec(Math.max(16, Math.min(200, 900 / dur)));
          break;
        }
        case 'undo':
          state.undo();
          break;
        case 'redo':
          state.redo();
          break;
        case 'save': {
          const tab = state.activeTab();
          const p = await window.editroom?.saveProjectDialog(tab.project, tab.filePath);
          if (p) state.markSaved(p);
          break;
        }
        case 'export':
          state.setShowExport(true);
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--er-bg)' }}>
      <TitleBar />

      {/* Top row: Library | Splitter | Preview | Inspector */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <LibraryView width={libraryWidth} />
        <div
          onPointerDown={(e) => {
            const startX = e.clientX;
            const origW = libraryWidth;
            const onMove = (ev: PointerEvent) => {
              setLibraryWidth(Math.min(440, Math.max(190, origW + ev.clientX - startX)));
            };
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
          }}
          style={{ width: 4, cursor: 'col-resize', background: 'transparent', flexShrink: 0 }}
        />
        <PreviewView />
        <InspectorView />
      </div>

      {/* Horizontal Splitter */}
      <div
        onPointerDown={(e) => {
          const startY = e.clientY;
          const origH = timelineHeight;
          const onMove = (ev: PointerEvent) => {
            setTimelineHeight(Math.min(520, Math.max(170, origH - (ev.clientY - startY))));
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }}
        style={{ height: 4, cursor: 'row-resize', background: 'transparent', flexShrink: 0 }}
      />

      <TimelinePanel height={timelineHeight} />
      <ExportModal />
      <SettingsModal />
    </div>
  );
};

export default App;
