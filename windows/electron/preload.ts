import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { AppSettings, ExportOptions, MediaAsset, Project } from '../src/shared/types';

export interface EditroomBridge {
  mediaBaseUrl: string;
  getAppInfo: () => Promise<{ version: string; platform: string; userData: string; execPath: string; mcpBridgePath: string }>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  getMcpStatus: () => Promise<{ running: boolean; port: number | null; clients: Array<{ id: string; name: string; lastSeen: number }> }>;

  windowControl: (action: 'minimize' | 'maximize' | 'close') => Promise<void>;
  openMediaDialog: () => Promise<string[]>;
  openFolderDialog: () => Promise<string[]>;
  openLutDialog: () => Promise<string | null>;
  openSubtitleDialog: () => Promise<{ path: string; content: string } | null>;
  openProjectDialog: () => Promise<{ filePath: string; project: Project } | null>;
  saveProjectDialog: (project: Project, currentPath?: string | null) => Promise<string | null>;
  chooseExportPath: (defaultName: string) => Promise<string | null>;
  revealInExplorer: (filePath: string) => Promise<void>;
  readTextFile: (filePath: string) => Promise<string>;
  listFonts: () => Promise<{ system: string[]; custom: Array<{ family: string; file: string; name: string }> }>;
  importFont: () => Promise<{ family: string; file: string; name: string } | null>;
  readFontFile: (filePath: string) => Promise<Uint8Array>;

  importFiles: (paths: string[]) => Promise<MediaAsset[]>;
  getPathForFile: (file: File) => string;
  ensureReversedAudio: (filePath: string) => Promise<string | null>;
  checkMediaPaths: (paths: string[]) => Promise<boolean[]>;
  locateMediaFile: () => Promise<string | null>;
  findSiblings: (dir: string, names: string[]) => Promise<Record<string, string>>;
  ensureProxy: (filePath: string) => Promise<string | null>;
  analyzeBeats: (filePath: string) => Promise<MediaAsset['beats'] | null>;
  checkWhisper: () => Promise<{ available: boolean; kind: string; detail: string }>;
  doctor: () => Promise<{
    ffmpeg: { ok: boolean; path: string; version?: string; error?: string };
    ffprobe: { ok: boolean; path: string; version?: string; error?: string };
    vision: { reachable: boolean; model: string; baseUrl: string };
    demucs: { ok: boolean; python: string };
    whisper: { available: boolean; kind?: string; detail?: string };
  }>;
  transcribeFile: (filePath: string) => Promise<MediaAsset['transcript']>;
  parseSubtitlesText: (content: string) => Promise<MediaAsset['transcript']>;

  detectEncoder: () => Promise<string>;
  startExport: (project: Project, options: ExportOptions) => Promise<{ outputPath: string; duration: number }>;
  cancelExport: () => Promise<void>;
  onExportProgress: (cb: (data: { percent: number; stage: string }) => void) => () => void;

  onMcpActivity: (cb: (data: { tool: string; client: string; active: boolean }) => void) => () => void;
  onMcpStatus: (cb: (status: { running: boolean; port: number | null; clients: Array<{ id: string; name: string; lastSeen: number }> }) => void) => () => void;
  onMcpCommand: (cb: (req: { reqId: string; tool: string; args: Record<string, any>; client: string }) => void) => () => void;
  replyMcpCommand: (reqId: string, result: { ok: boolean; data?: any; error?: string }) => void;
}

const api: EditroomBridge = {
  mediaBaseUrl: ipcRenderer.sendSync('media:baseUrlSync') as string,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),

  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  openMediaDialog: () => ipcRenderer.invoke('dialog:openMedia'),
  openFolderDialog: () => ipcRenderer.invoke('dialog:openFolder'),
  openLutDialog: () => ipcRenderer.invoke('dialog:openLut'),
  openSubtitleDialog: () => ipcRenderer.invoke('dialog:openSubtitle'),
  openProjectDialog: () => ipcRenderer.invoke('project:open'),
  saveProjectDialog: (project, currentPath) => ipcRenderer.invoke('project:save', { project, currentPath }),
  chooseExportPath: (defaultName) => ipcRenderer.invoke('dialog:chooseExport', defaultName),
  revealInExplorer: (filePath) => ipcRenderer.invoke('shell:reveal', filePath),
  readTextFile: (filePath) => ipcRenderer.invoke('fs:readText', filePath),
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  importFont: () => ipcRenderer.invoke('fonts:import'),
  readFontFile: (filePath) => ipcRenderer.invoke('fonts:read', filePath),

  importFiles: (paths) => ipcRenderer.invoke('media:import', paths),
  // Electron 32+ removed File.path; resolve Explorer drag-drop paths through webUtils.
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || (file as any).path || '';
    } catch {
      return (file as any).path || '';
    }
  },
  ensureReversedAudio: (filePath) => ipcRenderer.invoke('media:ensureReversedAudio', filePath),
  checkMediaPaths: (paths) => ipcRenderer.invoke('media:checkPaths', paths),
  locateMediaFile: () => ipcRenderer.invoke('dialog:locateMedia'),
  findSiblings: (dir, names) => ipcRenderer.invoke('media:findSiblings', { dir, names }),
  ensureProxy: (filePath) => ipcRenderer.invoke('media:ensureProxy', filePath),
  analyzeBeats: (filePath) => ipcRenderer.invoke('media:analyzeBeats', filePath),
  checkWhisper: () => ipcRenderer.invoke('whisper:check'),
  doctor: () => ipcRenderer.invoke('app:doctor'),
  transcribeFile: (filePath) => ipcRenderer.invoke('whisper:transcribe', filePath),
  parseSubtitlesText: (content) => ipcRenderer.invoke('whisper:parseSubtitles', content),

  detectEncoder: () => ipcRenderer.invoke('export:detectEncoder'),
  startExport: (project, options) => ipcRenderer.invoke('export:start', { project, options }),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: (cb) => {
    const fn = (_: any, data: { percent: number; stage: string }) => cb(data);
    ipcRenderer.on('export:progress', fn);
    return () => ipcRenderer.removeListener('export:progress', fn);
  },

  onMcpActivity: (cb) => {
    const fn = (_: any, data: { tool: string; client: string; active: boolean }) => cb(data);
    ipcRenderer.on('mcp:activity', fn);
    return () => ipcRenderer.removeListener('mcp:activity', fn);
  },
  onMcpStatus: (cb) => {
    const fn = (_: any, data: any) => cb(data);
    ipcRenderer.on('mcp:status', fn);
    return () => ipcRenderer.removeListener('mcp:status', fn);
  },
  onMcpCommand: (cb) => {
    const fn = (_: any, data: any) => cb(data);
    ipcRenderer.on('mcp:command', fn);
    return () => ipcRenderer.removeListener('mcp:command', fn);
  },
  replyMcpCommand: (reqId, result) => ipcRenderer.send('mcp:reply', { reqId, result }),
};

contextBridge.exposeInMainWorld('editroom', api);
