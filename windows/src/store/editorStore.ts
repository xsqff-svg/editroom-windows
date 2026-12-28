import { create } from 'zustand';
import { isPlaybackSpeed } from '../shared/playbackSpeed';
import {
  AppSettings,
  BeatAnalysis,
  CaptionStyle,
  Clip,
  ClipBlend,
  ClipEQ,
  FilmGrain,
  ClipTransform,
  ColorGrade,
  EQ_PRESETS,
  ExportOptions,
  FadeCurve,
  MarkerTint,
  MediaAsset,
  Project,
  RGBA,
  TextStyle,
  ThemeName,
  TimeStyle,
  Track,
  TrackKind,
  Transcript,
  Transition,
  createDefaultProject,
  uid,
} from '../shared/types';
import { applyThemeToDocument } from '../shared/themes';
import { BUILT_IN_LOOKS } from '../shared/colorMath';
import { ensureFontFamilyLoaded } from '../shared/fonts';
import * as ops from '../shared/timelineOps';
import { clipPlaysSource, clipTimelineSpan } from '../shared/speedRamp';

function mcpHexToRgba(hex: string): RGBA {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return {
    r: parseInt(full.slice(0, 2) || '00', 16) / 255,
    g: parseInt(full.slice(2, 4) || '00', 16) / 255,
    b: parseInt(full.slice(4, 6) || '00', 16) / 255,
    a: 1,
  };
}

export type InspectorSectionName =
  | 'grade'
  | 'transform'
  | 'grain'
  | 'blend'
  | 'speed'
  | 'fades'
  | 'eq'
  | 'titleStyle';

export interface WorkspaceTab {
  id: string;
  /** Unique per loaded project instance; used by MCP to notice tab/project switches. */
  instanceId: string;
  filePath: string | null;
  dirty: boolean;
  project: Project;
  past: Project[];
  future: Project[];
  /** Viewer playback speed owned by this tab (defaults to 1). */
  playbackSpeed?: number;
}

export type ActiveTool = 'select' | 'blade';

export interface EditorState {
  tabs: WorkspaceTab[];
  activeTabId: string;
  selectedClipIds: string[];
  playhead: number;
  playing: boolean;
  playbackRate: number;
  playbackSpeed: number;
  loop: boolean;
  showScopes: boolean;
  activeTool: ActiveTool;
  snapping: boolean;
  beatSnap: boolean;
  pxPerSec: number;
  copiedGrade: ColorGrade | null;
  copiedSection: { section: InspectorSectionName; clip: Clip } | null;
  theme: ThemeName;
  timeStyle: TimeStyle;
  settings: AppSettings;
  showExport: boolean;
  showSettings: boolean;
  settingsTab: 'general' | 'shortcuts' | 'mcp' | 'captions';
  mcpStatus: { running: boolean; port: number | null; clients: Array<{ id: string; name: string; lastSeen: number }> };
  agentActivity: { tool: string; client: string; active: boolean } | null;
  exportProgress: { active: boolean; percent: number; stage: string; error?: string; outputPath?: string };
  meters: { left: number; right: number };

  activeTab: () => WorkspaceTab;
  activeProject: () => Project;

  // Workspace tabs
  newTab: () => void;
  closeTab: (tabId: string) => void;
  switchTab: (tabId: string) => void;
  reorderTabs: (sourceId: string, targetId: string) => void;
  loadProjectInTab: (project: Project, filePath: string | null) => void;
  markSaved: (filePath: string) => void;

  // Core mutation helper (records undo history)
  commit: (mutator: (p: Project) => Project) => void;
  undo: () => void;
  redo: () => void;

  // Playback & UI
  setPlayhead: (t: number) => void;
  setPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setPlaybackSpeed: (speed: number) => void;
  toggleLoop: () => void;
  toggleScopes: () => void;
  setActiveTool: (tool: ActiveTool) => void;
  toggleSnapping: () => void;
  toggleBeatSnap: () => void;
  setPxPerSec: (px: number) => void;
  setSelectedClipIds: (ids: string[]) => void;
  setMeters: (left: number, right: number) => void;

  // Modals & settings
  setShowExport: (v: boolean) => void;
  openSettings: (tab?: 'general' | 'shortcuts' | 'mcp' | 'captions') => void;
  closeSettings: () => void;
  applySettings: (s: AppSettings) => void;
  setMcpStatus: (s: EditorState['mcpStatus']) => void;
  setAgentActivity: (a: EditorState['agentActivity']) => void;
  setExportProgress: (p: Partial<EditorState['exportProgress']>) => void;

  // Assets & Editing actions
  registerAssets: (assets: MediaAsset[]) => void;
  relinkAsset: (assetId: string, incoming: MediaAsset) => void;
  attachBeats: (assetID: string, beats: BeatAnalysis) => void;
  attachTranscript: (assetID: string, transcript: Transcript) => void;
  setAssetNotes: (assetID: string, notes: string) => void;
  setAssetContentTags: (assetID: string, tags: string[]) => void;
  setAssetPlayablePath: (assetID: string, playablePath: string) => void;
  removeAsset: (assetID: string) => void;

  addClip: (assetID: string, opts?: { start?: number; trackID?: string; sourceStart?: number; duration?: number }) => Clip[];
  addTitle: (text?: string, opts?: { start?: number; duration?: number; trackID?: string }) => Clip;
  addSolid: (color?: RGBA, opts?: { start?: number; duration?: number; trackID?: string }) => Clip;
  moveClips: (ids: string[], deltaStart: number, trackOverrides?: Record<string, string>) => void;
  trimHead: (clipID: string, newStart: number) => void;
  trimTail: (clipID: string, newEnd: number) => void;
  splitAt: (clipID: string, atTime: number) => string[];
  splitAtPlayhead: () => void;
  deleteSelected: (ripple?: boolean) => void;
  closeGaps: (trackID: string) => void;
  detachAudio: (clipID: string) => void;
  duplicateSelected: (atTime?: number) => Clip[];
  toggleFreeze: (clipID: string) => void;
  toggleReverse: (clipID: string) => void;
  reverseSelected: (asGroup?: boolean) => void;
  removeRange: (start: number, end: number, tracks?: string[]) => void;
  joinSelectedClips: () => void;
  setSpeed: (clipID: string, speed: number) => void;
  setSpeedRamp: (clipID: string, opts: { speed?: number; around?: number; from?: number; to?: number; ease?: number; remove?: boolean }) => void;
  setGrade: (clipIDs: string[], grade: ColorGrade | undefined) => void;
  setGrain: (clipIDs: string[], grain: FilmGrain | undefined) => void;
  setBlend: (clipIDs: string[], blend: ClipBlend | undefined) => void;
  previewBlend: (clipID: string, blend: ClipBlend | undefined) => void;
  copySection: (section: InspectorSectionName) => void;
  pasteSection: () => void;
  removeSection: (clipIDs: string[], section: InspectorSectionName) => void;
  copyGrade: () => void;
  pasteGrade: () => void;
  setTransform: (clipID: string, transform: ClipTransform | undefined) => void;
  setAudio: (clipID: string, patch: { gainDB?: number; fadeIn?: number; fadeOut?: number; fadeInCurve?: FadeCurve; fadeOutCurve?: FadeCurve }) => void;
  setClipsRecording: (clipIDs: string[], recording: number) => void;
  setEq: (clipID: string, patch: Partial<ClipEQ>) => void;
  setTransition: (clipID: string, transition: Transition | undefined) => void;
  setTitleStyle: (clipID: string, patch: Partial<TextStyle>) => void;
  setSolidColor: (clipID: string, color: RGBA) => void;
  addTrack: (kind: TrackKind) => void;
  updateTrack: (trackID: string, patch: Partial<{ hidden: boolean; muted: boolean; solo: boolean; locked: boolean; gainDB: number; name: string }>) => void;
  setSequence: (patch: Partial<Pick<Project, 'width' | 'height' | 'fps' | 'name'>>) => void;
  addMarkerAtPlayhead: (name?: string, tint?: MarkerTint) => void;
  deleteMarker: (id: string) => void;
  moveMarker: (id: string, time: number) => void;
  setInOut: (inPoint: number | null, outPoint: number | null) => void;
  generateCaptions: (clipIDs?: string[]) => void;
  updateCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  clearCaptions: () => void;
  importTranscriptCues: (transcript: Transcript) => void;
}

const initialTab: WorkspaceTab = {
  id: uid(),
  instanceId: uid(),
  filePath: null,
  dirty: false,
  project: createDefaultProject('Untitled'),
  past: [],
  future: [],
};

const defaultSettings: AppSettings = {
  uiLanguage: 'zh-CN',
  theme: 'dark',
  timeStyle: 'timecode',
  ffmpegPath: '',
  ffprobePath: '',
  mcpEnabled: true,
  mcpPort: 47920,
  whisperPath: '',
  whisperModel: 'base',
  whisperLanguage: 'auto',
  shortcuts: {},
};

export const useEditorStore = create<EditorState>((set, get) => ({
  tabs: [initialTab],
  activeTabId: initialTab.id,
  selectedClipIds: [],
  playhead: 0,
  playing: false,
  playbackRate: 1,
  playbackSpeed: 1,
  loop: false,
  showScopes: false,
  activeTool: 'select',
  snapping: true,
  beatSnap: true,
  pxPerSec: 64,
  copiedGrade: null,
  copiedSection: null,
  theme: 'dark',
  timeStyle: 'timecode',
  settings: defaultSettings,
  showExport: false,
  showSettings: false,
  settingsTab: 'general',
  mcpStatus: { running: false, port: null, clients: [] },
  agentActivity: null,
  exportProgress: { active: false, percent: 0, stage: '' },
  meters: { left: 0, right: 0 },

  activeTab: () => {
    const s = get();
    return s.tabs.find((t) => t.id === s.activeTabId) ?? s.tabs[0];
  },
  activeProject: () => get().activeTab().project,

  newTab: () => {
    const lang = get().settings.uiLanguage;
    const baseName = lang === 'en' ? 'Untitled' : '未命名';
    const tab: WorkspaceTab = {
      id: uid(),
      instanceId: uid(),
      filePath: null,
      dirty: false,
      project: createDefaultProject(`${baseName} ${get().tabs.length + 1}`),
      past: [],
      future: [],
    };
    set((s) => ({
      tabs: [...s.tabs, tab],
      activeTabId: tab.id,
      selectedClipIds: [],
      playhead: 0,
      playing: false,
      playbackRate: 1,
      playbackSpeed: 1,
    }));
  },

  closeTab: (tabId) => {
    set((s) => {
      if (s.tabs.length <= 1) return s;
      const idx = s.tabs.findIndex((t) => t.id === tabId);
      const nextTabs = s.tabs.filter((t) => t.id !== tabId);
      const nextActive =
        s.activeTabId === tabId ? nextTabs[Math.max(0, idx - 1)].id : s.activeTabId;
      const nextTab = nextTabs.find((t) => t.id === nextActive);
      return {
        tabs: nextTabs,
        activeTabId: nextActive,
        selectedClipIds: [],
        playing: false,
        playbackRate: 1,
        playbackSpeed: s.activeTabId === tabId ? nextTab?.playbackSpeed ?? 1 : s.playbackSpeed,
      };
    });
  },

  switchTab: (tabId) =>
    set((s) => {
      const next = s.tabs.find((t) => t.id === tabId);
      return {
        activeTabId: tabId,
        selectedClipIds: [],
        playing: false,
        playhead: 0,
        playbackRate: 1,
        playbackSpeed: next?.playbackSpeed ?? 1,
      };
    }),

  reorderTabs: (sourceId, targetId) => {
    if (sourceId === targetId) return;
    set((s) => {
      const from = s.tabs.findIndex((t) => t.id === sourceId);
      const to = s.tabs.findIndex((t) => t.id === targetId);
      if (from < 0 || to < 0) return s;
      const tabs = [...s.tabs];
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved);
      return { tabs };
    });
  },

  loadProjectInTab: (project, filePath) => {
    const name = filePath ? filePath.split(/[\\/]/).pop()?.replace(/\.editroom\.json$|\.json$/i, '') || project.name : project.name;
    const tab: WorkspaceTab = {
      id: uid(),
      instanceId: uid(),
      filePath,
      dirty: false,
      project: { ...project, name },
      past: [],
      future: [],
    };
    set((s) => ({
      tabs: [...s.tabs, tab],
      activeTabId: tab.id,
      selectedClipIds: [],
      playhead: 0,
      playing: false,
      playbackRate: 1,
      playbackSpeed: 1,
    }));
  },

  markSaved: (filePath) => {
    const name = filePath.split(/[\\/]/).pop()?.replace(/\.editroom\.json$|\.json$/i, '');
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === s.activeTabId
          ? { ...t, filePath, dirty: false, project: name ? { ...t.project, name } : t.project }
          : t
      ),
    }));
  },

  commit: (mutator) => {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== s.activeTabId) return t;
        const nextProject = mutator(t.project);
        if (nextProject === t.project) return t;
        return {
          ...t,
          dirty: true,
          past: [...t.past.slice(-79), t.project],
          future: [],
          project: nextProject,
        };
      }),
    }));
  },

  undo: () => {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== s.activeTabId || t.past.length === 0) return t;
        const prev = t.past[t.past.length - 1];
        return {
          ...t,
          dirty: true,
          past: t.past.slice(0, -1),
          future: [t.project, ...t.future],
          project: prev,
        };
      }),
    }));
  },

  redo: () => {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== s.activeTabId || t.future.length === 0) return t;
        const next = t.future[0];
        return {
          ...t,
          dirty: true,
          past: [...t.past, t.project],
          future: t.future.slice(1),
          project: next,
        };
      }),
    }));
  },

  setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
  setPlaying: (playing) => set({ playing, playbackRate: playing ? get().playbackRate || 1 : 1 }),
  setPlaybackRate: (rate) => set({ playbackRate: rate }),
  setPlaybackSpeed: (speed) => {
    if (!isPlaybackSpeed(speed)) return;
    set((s) => ({
      playbackSpeed: speed,
      tabs: s.tabs.map((t) => (t.id === s.activeTabId ? { ...t, playbackSpeed: speed } : t)),
    }));
  },
  toggleLoop: () => set((s) => ({ loop: !s.loop })),
  toggleScopes: () => set((s) => ({ showScopes: !s.showScopes })),
  setActiveTool: (activeTool) => set({ activeTool }),
  toggleSnapping: () => set((s) => ({ snapping: !s.snapping })),
  toggleBeatSnap: () => set((s) => ({ beatSnap: !s.beatSnap })),
  setPxPerSec: (px) => set({ pxPerSec: Math.min(400, Math.max(8, px)) }),
  setSelectedClipIds: (selectedClipIds) => set({ selectedClipIds }),
  setMeters: (left, right) => set({ meters: { left, right } }),

  setShowExport: (showExport) => set({ showExport }),
  openSettings: (tab = 'general') => set({ showSettings: true, settingsTab: tab }),
  closeSettings: () => set({ showSettings: false }),
  applySettings: (settings) => {
    applyThemeToDocument(settings.theme);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = settings.uiLanguage || 'zh-CN';
    }
    set({ settings, theme: settings.theme, timeStyle: settings.timeStyle });
  },
  setMcpStatus: (mcpStatus) => set({ mcpStatus }),
  setAgentActivity: (agentActivity) => set({ agentActivity }),
  setExportProgress: (p) => set((s) => ({ exportProgress: { ...s.exportProgress, ...p } })),

  relinkAsset: (assetId, incoming) => {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== s.activeTabId) return t;
        const idx = t.project.assets.findIndex((a) => a.id === assetId);
        if (idx < 0) return t;
        const prev = t.project.assets[idx];
        if (prev.kind !== incoming.kind) return t;
        const nextAssets = [...t.project.assets];
        nextAssets[idx] = {
          ...incoming,
          id: prev.id,
          notes: prev.notes ?? incoming.notes,
          contentTags: prev.contentTags ?? incoming.contentTags,
          transcript: prev.transcript ?? incoming.transcript,
          beats: prev.beats ?? incoming.beats,
        };
        return { ...t, dirty: true, project: { ...t.project, assets: nextAssets } };
      }),
    }));
  },

  registerAssets: (assets) => {
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== s.activeTabId) return t;
        // Re-importing a file at an existing path refreshes that asset in place (brings back a
        // missing/offline file, picks up a replaced file, updates metadata) instead of duplicating it.
        const byPath = new Map(t.project.assets.map((a) => [a.path, a]));
        const nextAssets = [...t.project.assets];
        for (const incoming of assets) {
          const idx = nextAssets.findIndex((a) => a.path === incoming.path);
          if (idx >= 0) {
            const prev = nextAssets[idx];
            nextAssets[idx] = {
              ...incoming,
              id: prev.id,
              notes: prev.notes ?? incoming.notes,
              contentTags: prev.contentTags ?? incoming.contentTags,
              transcript: prev.transcript ?? incoming.transcript,
              beats: prev.beats ?? incoming.beats,
            };
          } else {
            nextAssets.push(incoming);
          }
        }
        return { ...t, project: { ...t.project, assets: nextAssets } };
      }),
    }));
  },

  attachBeats: (assetID, beats) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              project: {
                ...t.project,
                assets: t.project.assets.map((a) => (a.id === assetID ? { ...a, beats } : a)),
              },
            }
      ),
    }));
  },

  attachTranscript: (assetID, transcript) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              project: {
                ...t.project,
                assets: t.project.assets.map((a) => (a.id === assetID ? { ...a, transcript } : a)),
              },
            }
      ),
    }));
  },

  setAssetNotes: (assetID, notes) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              project: {
                ...t.project,
                assets: t.project.assets.map((a) => (a.id === assetID ? { ...a, notes } : a)),
              },
            }
      ),
    }));
  },

  setAssetContentTags: (assetID, tags) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              project: {
                ...t.project,
                assets: t.project.assets.map((a) => (a.id === assetID ? { ...a, contentTags: tags } : a)),
              },
            }
      ),
    }));
  },

  setAssetPlayablePath: (assetID, playablePath) => {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              dirty: true,
              project: {
                ...t.project,
                assets: t.project.assets.map((a) => (a.id === assetID ? { ...a, playablePath } : a)),
              },
            }
      ),
    }));
  },

  removeAsset: (assetID) => {
    get().commit((p) => ({
      ...p,
      assets: p.assets.filter((a) => a.id !== assetID),
      clips: p.clips.filter((c) => c.assetID !== assetID),
    }));
  },

  addClip: (assetID, opts) => {
    let addedClips: Clip[] = [];
    get().commit((p) => {
      const asset = p.assets.find((a) => a.id === assetID);
      if (!asset) return p;
      const res = ops.addClipFromAsset(p, asset, opts);
      addedClips = res.added;
      return res.project;
    });
    if (addedClips[0]) set({ selectedClipIds: [addedClips[0].id] });
    return addedClips;
  },

  addTitle: (text = 'Title', opts) => {
    let created!: Clip;
    get().commit((p) => {
      const res = ops.addTitleClip(p, text, { start: opts?.start ?? get().playhead, ...opts });
      created = res.clip;
      return res.project;
    });
    if (created) set({ selectedClipIds: [created.id] });
    return created;
  },

  addSolid: (color = { r: 0, g: 0, b: 0, a: 1 }, opts) => {
    let created!: Clip;
    get().commit((p) => {
      const res = ops.addSolidClip(p, color, { start: opts?.start ?? get().playhead, ...opts });
      created = res.clip;
      return res.project;
    });
    if (created) set({ selectedClipIds: [created.id] });
    return created;
  },

  moveClips: (ids, deltaStart, trackOverrides) =>
    get().commit((p) => ops.moveClips(p, ids, deltaStart, trackOverrides)),

  trimHead: (clipID, newStart) => get().commit((p) => ops.trimClipHead(p, clipID, newStart)),
  trimTail: (clipID, newEnd) => get().commit((p) => ops.trimClipTail(p, clipID, newEnd)),

  splitAt: (clipID, atTime) => {
    let rightIds: string[] = [];
    get().commit((p) => {
      const res = ops.splitClip(p, clipID, atTime);
      rightIds = res.rightIds;
      return res.project;
    });
    return rightIds;
  },

  splitAtPlayhead: () => {
    const t = get().playhead;
    const p = get().activeProject();
    const sel = new Set(get().selectedClipIds);
    const targets = p.clips.filter(
      (c) => t > c.start + 0.02 && t < c.start + c.duration - 0.02 && (sel.size === 0 || sel.has(c.id))
    );
    if (targets.length === 0) return;
    get().commit((proj) => {
      let cur = proj;
      for (const c of targets) {
        cur = ops.splitClip(cur, c.id, t).project;
      }
      return cur;
    });
  },

  joinSelectedClips: () => {
    const p = get().activeProject();
    const sel = get().selectedClipIds;
    const t = get().playhead;
    if (!ops.canJoin(p, sel, t)) return;
    let selection: Set<string> = new Set();
    get().commit((proj) => {
      const res = ops.joinClips(proj, sel, t);
      selection = res.selection;
      return res.project;
    });
    set({ selectedClipIds: Array.from(selection) });
  },

  deleteSelected: (ripple = false) => {
    const sel = get().selectedClipIds;
    if (sel.length === 0) return;
    get().commit((p) => (ripple ? ops.rippleDelete(p, sel) : ops.deleteClips(p, sel, false)));
    set({ selectedClipIds: [] });
  },

  closeGaps: (trackID) => get().commit((p) => ops.closeGapsOnTrack(p, trackID)),
  detachAudio: (clipID) => get().commit((p) => ops.detachAudio(p, clipID)),

  duplicateSelected: (atTime) => {
    const id = get().selectedClipIds[0];
    if (!id) return [];
    let copies: Clip[] = [];
    get().commit((p) => {
      const res = ops.duplicateClip(p, id, atTime);
      copies = res.copies;
      return res.project;
    });
    if (copies[0]) set({ selectedClipIds: [copies[0].id] });
    return copies;
  },

  toggleFreeze: (clipID) => get().commit((p) => ops.toggleFreezeFrame(p, clipID)),
  toggleReverse: (clipID) => get().commit((p) => ops.toggleReverseClip(p, clipID)),

  reverseSelected: (asGroup = false) => {
    const ids = get().selectedClipIds;
    if (ids.length === 0) return;
    get().commit((p) => ops.reverseClips(p, ids, asGroup));
  },

  removeRange: (start, end, tracks) => {
    get().commit((p) => ops.removeRange(p, start, end, tracks));
  },
  setSpeed: (clipID, speed) => get().commit((p) => ops.setClipSpeed(p, clipID, speed)),
  setSpeedRamp: (clipID, opts) => get().commit((p) => ops.setClipSpeedRamp(p, clipID, opts)),
  setGrade: (clipIDs, grade) => get().commit((p) => ops.setClipsGrade(p, clipIDs, grade)),
  setGrain: (clipIDs, grain) => get().commit((p) => ops.setClipsGrain(p, clipIDs, grain)),
  setBlend: (clipIDs, blend) => get().commit((p) => ops.setClipsBlend(p, clipIDs, blend)),
  previewBlend: (clipID, blend) => {
    // Hover preview: swap the blend for one clip in place, without touching undo history.
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id !== s.activeTabId
          ? t
          : {
              ...t,
              dirty: t.dirty,
              project: {
                ...t.project,
                clips: t.project.clips.map((c) => (c.id === clipID ? { ...c, blend } : c)),
              },
            }
      ),
    }));
  },

  copySection: (section) => {
    const p = get().activeProject();
    const clip = p.clips.find((c) => c.id === get().selectedClipIds[0]);
    if (!clip) return;
    const snapshot = JSON.parse(JSON.stringify(clip)) as Clip;
    set({
      copiedSection: { section, clip: snapshot },
      ...(section === 'grade' && clip.grade ? { copiedGrade: JSON.parse(JSON.stringify(clip.grade)) } : {}),
    });
  },

  pasteSection: () => {
    const copied = get().copiedSection;
    const ids = get().selectedClipIds;
    if (!copied || ids.length === 0) return;
    const p = get().activeProject();
    const targets = new Set(ops.unlockedIds(p, ops.linkedClipIds(p, ids)));
    const source = copied.clip;
    const section = copied.section;
    const visual = (k: Clip['kind']) => k === 'video' || k === 'image' || k === 'solid';
    const acceptable = (c: Clip): boolean => {
      switch (section) {
        case 'grade':
        case 'transform':
        case 'grain':
        case 'blend':
          return visual(c.kind);
        case 'eq':
          return c.kind === 'audio';
        case 'speed':
          return c.kind === 'video' || c.kind === 'audio';
        case 'fades':
          return true;
        case 'titleStyle':
          return c.kind === 'text';
      }
    };
    get().commit((proj) =>
      ops.patchClips(proj, targets, (c) => {
        if (!acceptable(c)) return c;
        switch (section) {
          case 'grade':
            return { ...c, grade: source.grade ? (JSON.parse(JSON.stringify(source.grade)) as ColorGrade) : undefined };
          case 'transform':
            return { ...c, transform: source.transform ? { ...source.transform } : undefined };
          case 'grain':
            return { ...c, grain: source.grain ? { ...source.grain } : undefined };
          case 'blend':
            return { ...c, blend: source.blend ? { ...source.blend } : undefined };
          case 'eq':
            return { ...c, eq: source.eq ? { ...source.eq } : undefined };
          case 'speed':
            return { ...c, speed: source.speed, ramp: undefined };
          case 'fades':
            return {
              ...c,
              fadeIn: Math.min(source.fadeIn, c.duration),
              fadeOut: Math.min(source.fadeOut, c.duration),
              fadeInCurve: source.fadeInCurve,
              fadeOutCurve: source.fadeOutCurve,
            };
          case 'titleStyle': {
            const text: TextStyle = { ...c.text };
            const st = JSON.parse(JSON.stringify(source.text)) as TextStyle;
            const keep = c.text.string;
            Object.assign(text, st, { string: keep });
            return { ...c, text };
          }
        }
      })
    );
  },

  removeSection: (clipIDs, section) => {
    const p = get().activeProject();
    const targets = new Set(ops.unlockedIds(p, ops.linkedClipIds(p, clipIDs)));
    get().commit((proj) =>
      ops.patchClips(proj, targets, (c) => {
        switch (section) {
          case 'grade':
            return { ...c, grade: undefined };
          case 'transform':
            return { ...c, transform: undefined };
          case 'grain':
            return { ...c, grain: undefined };
          case 'blend':
            return { ...c, blend: undefined };
          case 'eq':
            return { ...c, eq: undefined };
          case 'speed':
            return { ...c, speed: 1, ramp: undefined };
          case 'fades':
            return { ...c, fadeIn: 0, fadeOut: 0, fadeInCurve: 'linear', fadeOutCurve: 'linear' };
          case 'titleStyle':
            return c.kind === 'text' ? { ...c, text: { ...c.text, bold: true, italic: false, color: { r: 1, g: 1, b: 1, a: 1 }, outline: undefined, shadow: undefined, tracking: undefined } } : c;
        }
      })
    );
  },

  copyGrade: () => {
    const p = get().activeProject();
    const id = get().selectedClipIds[0];
    const clip = p.clips.find((c) => c.id === id);
    if (clip?.grade) set({ copiedGrade: JSON.parse(JSON.stringify(clip.grade)) });
  },

  pasteGrade: () => {
    const g = get().copiedGrade;
    const ids = get().selectedClipIds;
    if (!g || ids.length === 0) return;
    get().commit((p) => ops.setClipsGrade(p, ids, JSON.parse(JSON.stringify(g))));
  },

  setTransform: (clipID, transform) => get().commit((p) => ops.setClipTransform(p, clipID, transform)),
  setAudio: (clipID, patch) => get().commit((p) => ops.setClipAudio(p, clipID, patch)),
  setClipsRecording: (clipIDs, recording) => {
    const ids = new Set(clipIDs);
    const value = recording > 0 ? recording : undefined;
    get().commit((p) => {
      let changed = false;
      const clips = p.clips.map((c) => {
        if (!ids.has(c.id) || c.kind !== 'audio' || c.recording === value) return c;
        changed = true;
        const next = { ...c };
        if (value === undefined) delete next.recording;
        else next.recording = value;
        return next;
      });
      return changed ? { ...p, clips } : p;
    });
  },
  setEq: (clipID, patch) => get().commit((p) => ops.setClipEQ(p, clipID, patch)),
  setTransition: (clipID, transition) => get().commit((p) => ops.setClipTransition(p, clipID, transition)),
  setTitleStyle: (clipID, patch) => get().commit((p) => ops.setClipTitleStyle(p, clipID, patch)),
  setSolidColor: (clipID, color) => get().commit((p) => ops.setClipSolidColor(p, clipID, color)),
  addTrack: (kind) => get().commit((p) => ops.addTrack(p, kind).project),
  updateTrack: (trackID, patch) => get().commit((p) => ops.updateTrack(p, trackID, patch)),
  setSequence: (patch) => get().commit((p) => ({ ...p, ...patch })),

  addMarkerAtPlayhead: (name, tint = 'yellow') => {
    const t = get().playhead;
    get().commit((p) => ops.upsertMarker(p, { time: t, name, tint }).project);
  },
  deleteMarker: (id) => get().commit((p) => ops.deleteMarkers(p, [id])),
  moveMarker: (id, time) => {
    const m = get().activeProject().markers.find((x) => x.id === id);
    if (!m) return;
    const t = ops.snapFrame(Math.max(0, time), get().activeProject().fps);
    if (Math.abs(t - m.time) < 1e-6) return;
    get().commit((p) => ops.upsertMarker(p, { id, time: t }).project);
  },
  setInOut: (inPoint, outPoint) => get().commit((p) => ops.setInOutPoints(p, inPoint, outPoint)),

  generateCaptions: (clipIDs) => get().commit((p) => ops.generateCaptionsFromClips(p, clipIDs)),
  updateCaptionStyle: (patch) => get().commit((p) => ops.updateCaptionStyle(p, patch)),
  clearCaptions: () =>
    get().commit((p) => ({
      ...p,
      captions: [],
      captionStyle: { ...p.captionStyle, enabled: false },
    })),

  importTranscriptCues: (transcript) => {
    get().commit((p) => ({
      ...p,
      captions: transcript.segments.map((seg) => ({
        id: uid(),
        start: seg.start,
        end: seg.end,
        text: seg.text,
        words: seg.words,
      })),
      captionStyle: { ...p.captionStyle, enabled: true, hidden: false },
    }));
  },
}));

/**
 * Handles live MCP tool commands dispatched from Electron main process against the active editor store.
 */
export async function handleMcpCommandFromMain(
  tool: string,
  args: Record<string, any>,
  renderSnapshotFn: (time?: number) => Promise<string | null>
): Promise<any> {
  const store = useEditorStore.getState();
  const project = store.activeProject();
  const snapshot = () => useEditorStore.getState().activeProject();
  const overwriteFields = (before: Project, kept: Iterable<string>, payload: Record<string, any>) => {
    const hits = ops.overwrittenClips(before, snapshot(), kept);
    if (hits.length === 0) return payload;
    const note =
      "These clips were underneath and were overwritten. If that wasn't intended, undo with history; moving the clip away again doesn't bring them back.";
    return { ...payload, overwrote: hits, note: payload.note ? `${payload.note} ${note}` : note };
  };
  const summarizeTab = () => {
    const tab = useEditorStore.getState().activeTab();
    const p = tab.project;
    return {
      tabId: tab.id,
      name: p.name,
      path: tab.filePath,
      clips: p.clips.length,
      media: p.assets.length,
      sequence: {
        width: p.width,
        height: p.height,
        fps: p.fps,
        duration: Number(ops.projectDuration(p).toFixed(3)),
      },
      assets: p.assets.map((a) => ({ name: a.name, path: a.path })),
    };
  };

  switch (tool) {
    case '__register_assets': {
      store.registerAssets(args.assets || []);
      return { total: useEditorStore.getState().activeProject().assets.length };
    }
    case '__get_asset': {
      const asset = project.assets.find((a) => a.id === args.asset_id);
      if (!asset) throw new Error(`Asset ${args.asset_id} not found.`);
      return asset;
    }
    case '__list_asset_brief': {
      return project.assets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        contentTags: a.contentTags ?? [],
      }));
    }
    case '__set_content_tags': {
      const asset = project.assets.find((a) => a.id === args.asset_id);
      if (!asset) throw new Error(`Asset ${args.asset_id} not found.`);
      store.setAssetContentTags(asset.id, Array.isArray(args.tags) ? args.tags.map(String) : []);
      return { ok: true };
    }
    case '__list_audio_brief': {
      return project.clips
        .filter((c) => c.kind === 'audio')
        .map((c) => {
          const a = project.assets.find((x) => x.id === c.assetID);
          return {
            clip_id: c.id,
            name: a?.name ?? '',
            asset_id: c.assetID,
            asset_path: a?.path ?? '',
            source_start: c.sourceStart,
            duration: c.duration,
            speed: c.speed,
            gain_db: c.gainDB,
            track: ops.getTrackLabel(project, c.trackID),
            has_eq: Boolean(c.eq),
          };
        });
    }
    case '__attach_beats': {
      store.attachBeats(args.asset_id, args.beats);
      return { ok: true };
    }
    case '__attach_transcript': {
      store.attachTranscript(args.asset_id, args.transcript);
      return { ok: true };
    }
    case '__get_project_raw': {
      const tab = useEditorStore.getState().activeTab();
      return { project: tab.project, filePath: tab.filePath, tabId: tab.id };
    }
    case '__mcp_list_tabs': {
      const st = useEditorStore.getState();
      return st.tabs.map((tb) => ({
        id: tb.id,
        filePath: tb.filePath,
        instanceId: tb.instanceId,
        active: tb.id === st.activeTabId,
        name: tb.project.name,
      }));
    }
    case '__mcp_select_tab': {
      const tabId = String(args.tab_id || '');
      if (!useEditorStore.getState().tabs.some((tb) => tb.id === tabId)) throw new Error('No such tab.');
      useEditorStore.getState().switchTab(tabId);
      return summarizeTab();
    }
    case '__mcp_load_project': {
      if (!args.project || typeof args.project !== 'object') throw new Error('Project data is missing.');
      useEditorStore.getState().loadProjectInTab(args.project as Project, String(args.filePath));
      return summarizeTab();
    }
    case '__mcp_new_project': {
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Untitled';
      const newProject = createDefaultProject(name);
      const st = useEditorStore.getState();
      const cur = st.activeTab();
      const blank = cur.project.assets.length === 0 && cur.project.clips.length === 0 && !cur.filePath && !cur.dirty;
      if (blank) {
        const resetTab: WorkspaceTab = {
          ...cur,
          instanceId: uid(),
          filePath: null,
          dirty: false,
          project: newProject,
          past: [],
          future: [],
        };
        useEditorStore.setState((s) => ({
          tabs: s.tabs.map((tb) => (tb.id === cur.id ? resetTab : tb)),
          activeTabId: cur.id,
          selectedClipIds: [],
          playhead: 0,
          playing: false,
          playbackRate: 1,
          playbackSpeed: 1,
        }));
        return { ...summarizeTab(), project: newProject };
      }
      const tab: WorkspaceTab = {
        id: uid(),
        instanceId: uid(),
        filePath: null,
        dirty: false,
        project: newProject,
        past: [],
        future: [],
      };
      useEditorStore.setState((s) => ({
        tabs: [...s.tabs, tab],
        activeTabId: tab.id,
        selectedClipIds: [],
        playhead: 0,
        playing: false,
        playbackRate: 1,
        playbackSpeed: 1,
      }));
      return { ...summarizeTab(), project: newProject };
    }
    case '__mcp_active_place': {
      const tab = useEditorStore.getState().activeTab();
      return { instanceId: tab.instanceId, title: tab.project.name, path: tab.filePath };
    }
    case '__mark_project_saved': {
      const filePath = String(args.filePath || '');
      const tabId = typeof args.tab_id === 'string' ? args.tab_id : useEditorStore.getState().activeTabId;
      if (!filePath) throw new Error('filePath is required.');
      const name = filePath.split(/[\\/]/).pop()?.replace(/\.editroom\.json$|\.editroom$|\.json$/i, '') || 'Untitled';
      useEditorStore.setState((s) => ({
        tabs: s.tabs.map((tb) =>
          tb.id === tabId
            ? { ...tb, filePath, dirty: false, project: { ...tb.project, name } }
            : tb
        ),
      }));
      return { ok: true };
    }
    case '__project_summary': {
      return summarizeTab();
    }
    case 'get_project': {
      return {
        name: project.name,
        path: store.activeTab().filePath ?? null,
        width: project.width,
        height: project.height,
        fps: project.fps,
        duration: ops.projectDuration(project),
        playhead: store.playhead,
        in_point: project.inPoint,
        out_point: project.outPoint,
        video_tracks: project.videoTracks.map((t, i) => ({ name: `V${i + 1}`, id: t.id, hidden: t.hidden, locked: t.locked })),
        audio_tracks: project.audioTracks.map((t, i) => ({ name: `A${i + 1}`, id: t.id, muted: t.muted, solo: t.solo, locked: t.locked, gain_db: t.gainDB })),
        clips: project.clips.map((c) => ({
          id: c.id,
          name: ops.getClipName(project, c),
          kind: c.kind,
          track: ops.getTrackLabel(project, c.trackID),
          asset_id: c.assetID,
          link_id: c.linkID,
          start: Number(c.start.toFixed(3)),
          end: Number((c.start + c.duration).toFixed(3)),
          duration: Number(c.duration.toFixed(3)),
          source_start: Number(c.sourceStart.toFixed(3)),
          speed: c.speed,
          grade: c.grade,
          gain_db: c.gainDB,
          eq: c.eq,
          grain: c.grain,
          blend: c.blend,
          transition_in: c.transitionIn,
        })),
        markers: project.markers,
        captions_count: project.captions.length,
      };
    }
    case 'list_media': {
      return project.assets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        duration: Number(a.duration.toFixed(3)),
        width: a.width,
        height: a.height,
        fps: a.fps,
        has_audio: a.hasAudio,
        bpm: a.beats?.bpm ?? null,
        has_transcript: Boolean(a.transcript),
        notes: a.notes ?? null,
        content_tags: a.contentTags ?? [],
      }));
    }
    case 'list_looks':
      return BUILT_IN_LOOKS.map((l) => l.name);
    case 'list_fonts': {
      const api = (window as any).editroom;
      if (api?.listFonts) {
        return await api.listFonts();
      }
      return { system: ['Segoe UI', 'Microsoft YaHei', 'SimSun', 'KaiTi', 'Arial'], custom: [] };
    }
    case 'note_media': {
      const asset = project.assets.find((a) => a.id === args.asset_id);
      if (!asset) throw new Error('Asset not found.');
      store.setAssetNotes(asset.id, String(args.notes || '').trim());
      return `Saved notes on ${asset.name}.`;
    }
    case 'search_media': {
      const shows = String(args.shows || '').toLowerCase().trim();
      const said = String(args.said || '').toLowerCase().trim();
      const found: any[] = [];
      for (const a of project.assets) {
        const hit: any = { id: a.id, name: a.name, kind: a.kind };
        let matched = !shows && !said;
        if (shows) {
          const tags = (a.contentTags || []).join(' ');
          const hay = `${a.name} ${a.notes || ''} ${tags}`.toLowerCase();
          if (hay.includes(shows)) {
            matched = true;
            hit.notes = a.notes;
            hit.content_tags = a.contentTags ?? [];
          }
        }
        if (said && a.transcript) {
          const segs = a.transcript.segments.filter((s) => s.text.toLowerCase().includes(said));
          if (segs.length > 0) {
            matched = true;
            hit.said = segs.slice(0, 10).map((s) => ({ start: s.start, end: s.end, text: s.text }));
          }
        }
        if (matched) found.push(hit);
      }
      return { found };
    }
    case 'get_frame': {
      const t = typeof args.time === 'number' ? args.time : store.playhead;
      const dataUrl = await renderSnapshotFn(t);
      return { time: t, dataUrl };
    }
    case 'add_clip': {
      const before = snapshot();
      const asset = project.assets.find((a) => a.id === args.asset_id);
      if (!asset) throw new Error(`Asset ${args.asset_id} not found.`);
      const track = args.track ? ops.getTrackByName(project, String(args.track)) : undefined;
      const added = store.addClip(asset.id, {
        start: typeof args.start === 'number' ? args.start : undefined,
        trackID: track?.id,
        sourceStart: typeof args.source_start === 'number' ? args.source_start : undefined,
        duration: typeof args.duration === 'number' ? args.duration : undefined,
      });
      const after = snapshot();
      const payload: Record<string, any> = {
        added: added.map((c) => ({
          id: c.id,
          track: ops.getTrackLabel(after, c.trackID),
          start: c.start,
          end: c.start + c.duration,
        })),
      };
      if (asset.kind === 'video' && !asset.hasAudio) {
        payload.note = `${asset.name} has no sound, so no audio clip was added.`;
      }
      return overwriteFields(before, added.map((c) => c.id), payload);
    }
    case 'add_title': {
      const before = snapshot();
      const track = args.track ? ops.getTrackByName(project, String(args.track)) : undefined;
      const clip = store.addTitle(String(args.text || 'Title'), {
        start: typeof args.start === 'number' ? args.start : 0,
        duration: typeof args.duration === 'number' ? args.duration : 3,
        trackID: track?.id,
      });
      const initial: Partial<TextStyle> = {};
      if (typeof args.font === 'string' && args.font.trim()) {
        initial.fontName = args.font.trim();
        await ensureFontFamilyLoaded(initial.fontName);
      }
      if (typeof args.italic === 'boolean') initial.italic = args.italic;
      if (Object.keys(initial).length > 0) store.setTitleStyle(clip.id, initial);
      const fresh = useEditorStore.getState().activeProject().clips.find((c) => c.id === clip.id);
      return overwriteFields(before, [clip.id], {
        added: {
          id: clip.id,
          start: clip.start,
          end: clip.start + clip.duration,
          font: fresh?.kind === 'text' ? fresh.text.fontName : clip.text.fontName,
        },
      });
    }
    case 'add_solid': {
      const before = snapshot();
      const hex = String(args.color || '#000000').replace('#', '');
      const r = parseInt(hex.slice(0, 2) || '00', 16) / 255;
      const g = parseInt(hex.slice(2, 4) || '00', 16) / 255;
      const b = parseInt(hex.slice(4, 6) || '00', 16) / 255;
      const track = args.track ? ops.getTrackByName(project, String(args.track)) : undefined;
      const clip = store.addSolid({ r, g, b, a: 1 }, {
        start: typeof args.start === 'number' ? args.start : 0,
        duration: typeof args.duration === 'number' ? args.duration : 3,
        trackID: track?.id,
      });
      return overwriteFields(before, [clip.id], {
        added: { id: clip.id, start: clip.start, end: clip.start + clip.duration },
      });
    }
    case 'move_clip': {
      const before = snapshot();
      const clip = project.clips.find((c) => c.id === args.clip_id);
      if (!clip) throw new Error('Clip not found.');
      const track = args.track ? ops.getTrackByName(project, String(args.track)) : undefined;
      // Move in place when `start` is omitted (prevents NaN poisoning the clip's start time).
      const targetStart = typeof args.start === 'number' && Number.isFinite(args.start) ? args.start : clip.start;
      const kept = ops.unlockedIds(before, ops.linkedClipIds(before, [clip.id]));
      store.moveClips([clip.id], targetStart - clip.start, track ? { [clip.id]: track.id } : undefined);
      return overwriteFields(before, kept, { ok: true });
    }
    case 'trim_clip': {
      const before = snapshot();
      const target = before.clips.find((c) => c.id === args.clip_id);
      if (!target) throw new Error('Clip not found.');
      const fps = before.fps > 0 ? before.fps : 30;
      const kept = ops.unlockedIds(before, ops.linkedClipIds(before, [args.clip_id]));
      let newStart = target.start;
      let newEnd = target.start + target.duration;
      if (typeof args.start === 'number') {
        const earliest = clipPlaysSource(target) ? target.start - clipTimelineSpan(target, 0, target.sourceStart) : 0;
        newStart = ops.snapFrame(Math.max(0, earliest, args.start), fps);
      }
      if (typeof args.end === 'number') {
        let latest = Infinity;
        const limit = ops.sourceLimit(before, target);
        if (clipPlaysSource(target) && limit !== null) {
          latest = target.start + clipTimelineSpan(target, target.sourceStart, limit);
        }
        newEnd = ops.snapFrame(Math.min(latest, args.end), fps);
      }
      if (newEnd - newStart < 1 / fps) throw new Error('That would leave the clip with no length.');
      const startChanged = Math.abs(newStart - target.start) > 1e-9;
      const endChanged = Math.abs(newEnd - (target.start + target.duration)) > 1e-9;
      if (args.ripple === true) {
        if (startChanged || endChanged) {
          if (!kept.has(target.id)) throw new Error("That clip's track is locked.");
          store.commit((p) => ops.rippleTrim(p, target.id, newStart, newEnd));
        }
        return { ok: true, start: newStart, end: newEnd };
      }
      if (startChanged) store.trimHead(args.clip_id, newStart);
      if (endChanged) store.trimTail(args.clip_id, newEnd);
      return overwriteFields(before, kept, { ok: true });
    }
    case 'split_clip': {
      const rightIds = store.splitAt(args.clip_id, Number(args.at));
      return { right_ids: rightIds };
    }
    case 'delete_clips': {
      store.setSelectedClipIds(Array.isArray(args.clip_ids) ? args.clip_ids : []);
      store.deleteSelected(Boolean(args.ripple));
      return { ok: true };
    }
    case 'duplicate_clip': {
      const before = snapshot();
      if (!before.clips.some((c) => c.id === args.clip_id)) throw new Error('Clip not found.');
      store.setSelectedClipIds([args.clip_id]);
      const copies = store.duplicateSelected(typeof args.start === 'number' ? args.start : undefined);
      const after = snapshot();
      return overwriteFields(before, copies.map((c) => c.id), {
        ok: true,
        copies: copies.map((c) => ({
          id: c.id,
          track: ops.getTrackLabel(after, c.trackID),
          start: c.start,
          end: c.start + c.duration,
        })),
      });
    }
    case 'detach_audio': {
      store.detachAudio(args.clip_id);
      return { ok: true };
    }
    case 'freeze_frame': {
      store.toggleFreeze(args.clip_id);
      return { ok: true };
    }
    case 'reverse_clip': {
      const ids: string[] = Array.isArray(args.clip_ids) && args.clip_ids.length > 0
        ? args.clip_ids.map(String)
        : args.clip_id ? [String(args.clip_id)] : [];
      if (ids.length === 0) throw new Error('clip_id or clip_ids is required.');
      for (const id of ids) {
        const clip = useEditorStore.getState().activeProject().clips.find((c) => c.id === id);
        if (!clip) throw new Error(`No clip with id ${id}.`);
      }
      const asGroup = Boolean(args.as_group);
      store.commit((p) => ops.reverseClips(p, ids, asGroup));
      return { ok: true, count: ids.length, as_group: asGroup };
    }
    case 'insert_gap': {
      const fps = project.fps > 0 ? project.fps : 30;
      const at = ops.snapFrame(Number(args.at), fps);
      const gap = ops.snapFrame(Number(args.duration), fps);
      if (!Number.isFinite(at) || !Number.isFinite(gap) || at < 0 || gap <= 0.5 / fps) {
        throw new Error('at has to be 0 or more, and duration at least a frame.');
      }
      const trackNames: string[] | undefined = Array.isArray(args.tracks) && args.tracks.length > 0
        ? args.tracks.map(String)
        : undefined;
      let chosenIds: Set<string>;
      if (trackNames) {
        const resolved = trackNames.map((n) => ops.getTrackByName(project, n)).filter(Boolean) as Track[];
        if (resolved.length === 0) throw new Error('No matching tracks.');
        chosenIds = new Set(resolved.filter((t) => !t.locked).map((t) => t.id));
        if (chosenIds.size === 0) throw new Error('Those tracks are locked.');
      } else {
        chosenIds = new Set(
          [...project.videoTracks, ...project.audioTracks].filter((t) => !t.locked).map((t) => t.id)
        );
        if (chosenIds.size === 0) throw new Error('Every track is locked.');
      }
      const cut = project.clips.filter(
        (c) => chosenIds.has(c.trackID) && c.start < at - 0.5 / fps && c.start + c.duration > at + 0.5 / fps
      );
      const cutInfo = cut.map((c) => ({
        id: c.id,
        name: ops.getClipName(project, c),
        track: ops.getTrackLabel(project, c.trackID),
      }));
      store.commit((p) => ops.insertGap(p, at, gap, trackNames));
      return {
        gap: { start: Math.round(at * 1000) / 1000, end: Math.round((at + gap) * 1000) / 1000 },
        tracks: chosenIds.size,
        cut: cutInfo,
      };
    }
    case 'remove_range': {
      const fps = project.fps > 0 ? project.fps : 30;
      const rawStart = Number(args.start);
      const rawEnd = Number(args.end);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawStart < 0 || rawEnd <= rawStart + 1 / fps) {
        throw new Error('end has to be after start (and start 0 or more).');
      }
      const start = ops.snapFrame(rawStart, fps);
      const end = ops.snapFrame(rawEnd, fps);
      const tracks: string[] | undefined = Array.isArray(args.tracks) && args.tracks.length > 0
        ? args.tracks.map(String)
        : undefined;
      const unlocked = new Set(
        [...project.videoTracks, ...project.audioTracks].filter((t) => !t.locked).map((t) => t.id)
      );
      if (tracks) {
        const resolved = tracks.map((n) => ops.getTrackByName(project, n)).filter(Boolean) as Array<{ id: string; locked?: boolean }>;
        if (resolved.length === 0) throw new Error('No matching tracks.');
        if (resolved.every((t) => t.locked)) throw new Error('Every chosen track is locked.');
      } else if (unlocked.size === 0) {
        throw new Error('Every track is locked.');
      }
      store.removeRange(start, end, tracks);
      return { ok: true, removed: Number((Math.round(end * 1000) / 1000 - Math.round(start * 1000) / 1000).toFixed(3)) };
    }
    case 'set_effects': {
      const ids: string[] = Array.isArray(args.clip_ids) && args.clip_ids.length > 0
        ? args.clip_ids.map(String)
        : args.clip_id ? [String(args.clip_id)] : [];
      if (ids.length === 0) throw new Error('clip_id or clip_ids is required.');
      const curProj = useEditorStore.getState().activeProject();
      for (const id of ids) {
        if (!curProj.clips.some((c) => c.id === id)) throw new Error(`No clip with id ${id}.`);
      }
      const applied: string[] = [];
      if (args.grain && typeof args.grain === 'object') {
        const g = args.grain as Record<string, any>;
        if (g.remove === true) {
          store.setGrain(ids, undefined);
          applied.push('grain:removed');
        } else {
          const prev = curProj.clips.find((c) => c.id === ids[0])?.grain ?? { on: true, amount: 45, size: 30, roughness: 10, chroma: 10 };
          const next: FilmGrain = {
            on: g.on !== undefined ? Boolean(g.on) : prev.on,
            amount: typeof g.amount === 'number' ? Math.max(0, Math.min(100, g.amount)) : prev.amount,
            size: typeof g.size === 'number' ? Math.max(0, Math.min(100, g.size)) : prev.size,
            roughness: typeof g.roughness === 'number' ? Math.max(0, Math.min(100, g.roughness)) : prev.roughness,
            chroma: typeof g.chroma === 'number' ? Math.max(0, Math.min(100, g.chroma)) : (prev.chroma ?? 10),
          };
          store.setGrain(ids, next);
          applied.push('grain');
        }
      }
      if (args.blend && typeof args.blend === 'object') {
        const b = args.blend as Record<string, any>;
        if (b.remove === true) {
          store.setBlend(ids, undefined);
          applied.push('blend:removed');
        } else {
          const prev = curProj.clips.find((c) => c.id === ids[0])?.blend ?? { on: true, mode: 'screen' as const, opacity: 100 };
          const modes = ['normal','darken','multiply','color_burn','linear_burn','lighten','screen','color_dodge','add','overlay','soft_light','hard_light','difference','exclusion','hue','saturation','color','luminosity'];
          const rawMode = typeof b.mode === 'string' ? b.mode.toLowerCase().replace(/ /g, '_') : prev.mode;
          if (!modes.includes(rawMode)) throw new Error(`Unknown blend mode: ${b.mode}`);
          const next: ClipBlend = {
            on: b.on !== undefined ? Boolean(b.on) : prev.on,
            mode: rawMode as ClipBlend['mode'],
            opacity: typeof b.opacity === 'number' ? Math.max(0, Math.min(100, b.opacity)) : prev.opacity,
          };
          store.setBlend(ids, next);
          applied.push('blend');
        }
      }
      if (applied.length === 0) throw new Error('Nothing to set: pass grain and/or blend.');
      return { ok: true, applied };
    }
    case 'set_speed': {
      store.setSpeed(args.clip_id, Number(args.speed));
      return { ok: true };
    }
    case 'set_speed_ramp': {
      store.setSpeedRamp(args.clip_id, args);
      return { ok: true };
    }
    case 'set_grade': {
      const ids: string[] = Array.isArray(args.clip_ids) ? args.clip_ids : [];
      for (const id of ids) {
        const clip = useEditorStore.getState().activeProject().clips.find((c) => c.id === id);
        if (!clip) continue;
        const g: ColorGrade = {
          look: clip.grade?.look ?? null,
          lookIntensity: clip.grade?.lookIntensity ?? 1,
          exposure: clip.grade?.exposure ?? 0,
          contrast: clip.grade?.contrast ?? 0,
          saturation: clip.grade?.saturation ?? 0,
          temperature: clip.grade?.temperature ?? 0,
          tint: clip.grade?.tint ?? 0,
          shadows: clip.grade?.shadows ?? { x: 0, y: 0 },
          midtones: clip.grade?.midtones ?? { x: 0, y: 0 },
          highlights: clip.grade?.highlights ?? { x: 0, y: 0 },
          shadowsLevel: clip.grade?.shadowsLevel ?? 0,
          midtonesLevel: clip.grade?.midtonesLevel ?? 0,
          highlightsLevel: clip.grade?.highlightsLevel ?? 0,
          off: clip.grade?.off ?? false,
        };
        if (args.look !== undefined) g.look = args.look === 'none' ? null : String(args.look);
        if (typeof args.look_intensity === 'number') g.lookIntensity = args.look_intensity;
        if (typeof args.exposure === 'number') g.exposure = args.exposure;
        if (typeof args.contrast === 'number') g.contrast = args.contrast;
        if (typeof args.saturation === 'number') g.saturation = args.saturation;
        if (typeof args.temperature === 'number') g.temperature = args.temperature;
        if (typeof args.tint === 'number') g.tint = args.tint;
        if (typeof args.shadows_level === 'number') g.shadowsLevel = args.shadows_level;
        if (typeof args.midtones_level === 'number') g.midtonesLevel = args.midtones_level;
        if (typeof args.highlights_level === 'number') g.highlightsLevel = args.highlights_level;
        if (typeof args.enabled === 'boolean') g.off = !args.enabled;
        store.setGrade([id], g);
      }
      return { ok: true };
    }
    case 'set_audio': {
      store.setAudio(args.clip_id, {
        gainDB: typeof args.gain_db === 'number' ? args.gain_db : undefined,
        fadeIn: typeof args.fade_in === 'number' ? args.fade_in : undefined,
        fadeOut: typeof args.fade_out === 'number' ? args.fade_out : undefined,
      });
      return { ok: true };
    }
    case 'set_eq': {
      const patch: Partial<ClipEQ> = {};
      if (typeof args.preset === 'string') {
        const name = String(args.preset).trim();
        if (name === 'none' || name === 'custom') patch.preset = 'custom';
        else if (EQ_PRESETS[name]) Object.assign(patch, EQ_PRESETS[name]);
        else throw new Error(`Unknown EQ preset "${name}". Use clearerVoice, backgroundMusic, custom or none.`);
      }
      for (const k of ['low', 'mid', 'high'] as const) {
        if (typeof args[k] === 'number') {
          patch[k] = Math.max(-15, Math.min(15, Number(args[k])));
          patch.preset = 'custom';
        }
      }
      if (typeof args.enabled === 'boolean') patch.enabled = args.enabled;
      if (Object.keys(patch).length === 0) throw new Error('set_eq needs preset, low/mid/high or enabled.');
      store.setEq(args.clip_id, patch);
      return { ok: true };
    }
    case 'set_transition': {
      if (args.kind === 'none') store.setTransition(args.clip_id, undefined);
      else store.setTransition(args.clip_id, { kind: args.kind, duration: Number(args.duration ?? 0.5) });
      return { ok: true };
    }
    case 'set_transform': {
      if (args.reset) {
        store.setTransform(args.clip_id, undefined);
      } else {
        const cur = project.clips.find((c) => c.id === args.clip_id)?.transform ?? { scale: 1, x: 0, y: 0 };
        store.setTransform(args.clip_id, {
          scale: typeof args.scale === 'number' ? args.scale : cur.scale,
          x: typeof args.x === 'number' ? args.x : cur.x,
          y: typeof args.y === 'number' ? args.y : cur.y,
        });
      }
      return { ok: true };
    }
    case 'set_title_style': {
      const cur = project.clips.find((c) => c.id === args.clip_id);
      const curText = cur?.kind === 'text' ? cur.text : undefined;
      const patch: Partial<TextStyle> = {};
      if (typeof args.text === 'string') patch.string = args.text;
      if (typeof args.size === 'number') patch.size = args.size;
      if (typeof args.x === 'number') patch.x = args.x;
      if (typeof args.y === 'number') patch.y = args.y;
      if (typeof args.bold === 'boolean') patch.bold = args.bold;
      if (typeof args.italic === 'boolean') patch.italic = args.italic;
      if (typeof args.tracking === 'number') patch.tracking = Math.max(-50, Math.min(100, args.tracking));
      const fontArg = typeof args.font === 'string' ? args.font.trim() : typeof args.font_name === 'string' ? args.font_name.trim() : '';
      if (fontArg) {
        await ensureFontFamilyLoaded(fontArg);
        patch.fontName = fontArg;
      }
      if (typeof args.color === 'string') {
        patch.color = { ...mcpHexToRgba(args.color), a: 1 };
      }
      const outlineNested = args.outline && typeof args.outline === 'object' ? args.outline : {};
      const hasOutline =
        typeof args.outline_on === 'boolean' ||
        typeof args.outline_color === 'string' ||
        typeof args.outline_width === 'number' ||
        Object.keys(outlineNested).length > 0;
      if (hasOutline) {
        const base = curText?.outline ?? { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, width: 6 };
        const next = { ...base, color: { ...base.color } };
        const onVal = typeof args.outline_on === 'boolean' ? args.outline_on : outlineNested.on;
        if (typeof onVal === 'boolean') next.on = onVal;
        const widthVal = typeof args.outline_width === 'number' ? args.outline_width : outlineNested.width;
        if (typeof widthVal === 'number') next.width = Math.max(0, Math.min(40, widthVal));
        const colorVal = typeof args.outline_color === 'string' ? args.outline_color : outlineNested.color;
        if (typeof colorVal === 'string' && colorVal.trim()) {
          next.color = mcpHexToRgba(colorVal);
          if (typeof onVal !== 'boolean' && !next.on) next.on = true;
        }
        patch.outline = next;
      }
      const shadowNested = args.shadow && typeof args.shadow === 'object' ? args.shadow : {};
      const hasShadow =
        typeof args.shadow_on === 'boolean' ||
        typeof args.shadow_color === 'string' ||
        typeof args.shadow_opacity === 'number' ||
        typeof args.shadow_blur === 'number' ||
        typeof args.shadow_distance === 'number' ||
        typeof args.shadow_angle === 'number' ||
        Object.keys(shadowNested).length > 0;
      if (hasShadow) {
        const base = curText?.shadow ?? {
          on: true,
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 0.6,
          blur: 14,
          distance: 5,
        };
        const next = { ...base, color: { ...base.color } };
        const onVal = typeof args.shadow_on === 'boolean' ? args.shadow_on : shadowNested.on;
        if (typeof onVal === 'boolean') next.on = onVal;
        const opacityVal = typeof args.shadow_opacity === 'number' ? args.shadow_opacity : shadowNested.opacity;
        if (typeof opacityVal === 'number') next.opacity = Math.max(0, Math.min(1, opacityVal));
        const blurVal = typeof args.shadow_blur === 'number' ? args.shadow_blur : shadowNested.blur;
        if (typeof blurVal === 'number') next.blur = Math.max(0, Math.min(100, blurVal));
        const distVal = typeof args.shadow_distance === 'number' ? args.shadow_distance : shadowNested.distance;
        if (typeof distVal === 'number') next.distance = Math.max(-100, Math.min(100, distVal));
        const angleVal = typeof args.shadow_angle === 'number' ? args.shadow_angle : shadowNested.angle;
        if (typeof angleVal === 'number') next.angle = ((angleVal % 360) + 360) % 360;
        const colorVal = typeof args.shadow_color === 'string' ? args.shadow_color : shadowNested.color;
        if (typeof colorVal === 'string' && colorVal.trim()) {
          next.color = mcpHexToRgba(colorVal);
          if (typeof onVal !== 'boolean' && !next.on) next.on = true;
        }
        patch.shadow = next;
      }
      store.setTitleStyle(args.clip_id, patch);
      return { ok: true };
    }
    case 'set_solid_color': {
      const hex = String(args.color || '#000000').replace('#', '');
      store.setSolidColor(args.clip_id, {
        r: parseInt(hex.slice(0, 2) || '00', 16) / 255,
        g: parseInt(hex.slice(2, 4) || '00', 16) / 255,
        b: parseInt(hex.slice(4, 6) || '00', 16) / 255,
        a: 1,
      });
      return { ok: true };
    }
    case 'set_captions': {
      if (args.remove) {
        store.clearCaptions();
      } else {
        if (project.captions.length === 0 || args.clip_ids) {
          store.generateCaptions(Array.isArray(args.clip_ids) ? args.clip_ids : undefined);
        }
        store.updateCaptionStyle({
          ...(typeof args.size === 'number' ? { size: args.size } : {}),
          ...(typeof args.position === 'number' ? { position: args.position } : {}),
          ...(typeof args.highlight === 'boolean' ? { highlight: args.highlight } : {}),
          ...(typeof args.hidden === 'boolean' ? { hidden: args.hidden } : {}),
        });
      }
      return { captions: useEditorStore.getState().activeProject().captions };
    }
    case 'add_track': {
      store.addTrack(args.kind === 'audio' ? 'audio' : 'video');
      return { ok: true };
    }
    case 'set_track': {
      const t = ops.getTrackByName(project, String(args.track));
      if (!t) throw new Error(`Track ${args.track} not found.`);
      store.updateTrack(t.id, {
        ...(typeof args.hidden === 'boolean' ? { hidden: args.hidden } : {}),
        ...(typeof args.muted === 'boolean' ? { muted: args.muted } : {}),
        ...(typeof args.solo === 'boolean' ? { solo: args.solo } : {}),
        ...(typeof args.locked === 'boolean' ? { locked: args.locked } : {}),
        ...(typeof args.gain_db === 'number' ? { gainDB: args.gain_db } : {}),
        ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
      });
      return { ok: true };
    }
    case 'set_sequence': {
      store.setSequence({
        ...(typeof args.width === 'number' ? { width: args.width } : {}),
        ...(typeof args.height === 'number' ? { height: args.height } : {}),
        ...(typeof args.fps === 'number' ? { fps: args.fps } : {}),
      });
      return { ok: true };
    }
    case 'set_marker': {
      store.commit((p) =>
        ops.upsertMarker(p, {
          id: args.marker_id,
          time: typeof args.time === 'number' ? args.time : store.playhead,
          name: args.name,
          tint: args.color,
        }).project
      );
      return { ok: true };
    }
    case 'delete_markers': {
      store.commit((p) => ops.deleteMarkers(p, args.marker_ids, Boolean(args.all)));
      return { ok: true };
    }
    case 'set_in_out': {
      if (args.clear) store.setInOut(null, null);
      else store.setInOut(typeof args.in === 'number' ? args.in : project.inPoint, typeof args.out === 'number' ? args.out : project.outPoint);
      return { ok: true };
    }
    case 'playback': {
      if (args.action === 'play') store.setPlaying(true);
      else if (args.action === 'pause') store.setPlaying(false);
      else if (args.action === 'seek') {
        store.setPlaying(false);
        store.setPlayhead(Number(args.time ?? 0));
      }
      return { playhead: useEditorStore.getState().playhead, playing: useEditorStore.getState().playing };
    }
    case 'history': {
      if (args.action === 'undo') store.undo();
      else if (args.action === 'redo') store.redo();
      return { ok: true };
    }
    default:
      throw new Error(`Unknown MCP tool: ${tool}`);
  }
}
