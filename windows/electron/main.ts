import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AppSettings, ExportOptions, MediaAsset, Project } from '../src/shared/types';
import { analyzeFileBeats } from './audioAnalysis';
import {
  detectHardwareEncoder,
  ensurePlayableProxy,
  ensureAudioRecordingProxies,
  ensureBrokenStartRepair,
  extractContactSheetBase64,
  extractThumbnailDataUrl,
  extractFilmstripDataUrl,
  extractWaveformPeaks,
  probeMedia,
  resolveFFmpeg,
  transcodePreviewProxy,
  RunningExport,
  startExportProject,
} from './ffmpeg';
import { runMcpStdioBridge } from './mcpBridge';
import { DEFAULT_MCP_PORT, EditroomMCPServer, MCPContentBlock } from './mcpServer';
import { checkWhisperAvailability, parseSrtOrVtt, transcribeMediaFile } from './transcribe';
import { detectVisionModel, tagAssetContents } from './visionTag';
import { measureLoudness } from './audioTools';
import { defaultDemucsPython, separateVocals } from './vocals';

// Check --mcp CLI stdio bridge mode before Electron GUI initialization
if (process.argv.includes('--mcp')) {
  runMcpStdioBridge(DEFAULT_MCP_PORT);
} else {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'editroom-media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
      },
    },
  ]);

  let mediaServerBase = '';
  const execFileAsync = promisify(execFile);
  const reversedAudioCache = new Map<string, Promise<string | null>>();

  /** Render a cached whole-file reversed WAV for preview playback of reversed audio clips. */
  function ensureReversedAudio(filePath: string): Promise<string | null> {
    if (!filePath) return Promise.resolve(null);
    let key = '';
    try {
      const st = fs.statSync(filePath);
      key = crypto.createHash('sha1').update(`${filePath}:${st.size}:${st.mtimeMs}`).digest('hex').slice(0, 16);
    } catch {
      return Promise.resolve(null);
    }
    const existing = reversedAudioCache.get(key);
    if (existing) return existing;
    const job = (async () => {
      try {
        const dir = path.join(app.getPath('userData'), 'cache', 'reversed');
        fs.mkdirSync(dir, { recursive: true });
        const out = path.join(dir, `rev_${key}.wav`);
        if (fs.existsSync(out) && fs.statSync(out).size > 44) return out;
        const settings = loadSettings();
        const ff = resolveFFmpeg(settings.ffmpegPath, settings.ffprobePath);
        const tmp = `${out}.tmp.wav`;
        await execFileAsync(
          ff.ffmpeg,
          ['-y', '-hide_banner', '-loglevel', 'error', '-i', filePath, '-vn', '-filter:a', 'areverse', '-c:a', 'pcm_s16le', tmp],
          { timeout: 120000, maxBuffer: 1024 * 1024 * 8 }
        );
        fs.renameSync(tmp, out);
        return out;
      } catch {
        return null;
      }
    })();
    reversedAudioCache.set(key, job);
    return job;
  }

  // Local loopback HTTP media server: Chromium's video element cannot reliably seek media
  // served through a custom protocol handler (Range responses break AVCC->AnnexB conversion),
  // while plain HTTP + Range works for every codec ffmpeg can read. Listens on 127.0.0.1 only.
  function startMediaServer(): Promise<void> {
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        try {
          const u = new URL(req.url || '/', 'http://127.0.0.1');
          if (u.pathname !== '/media') {
            res.writeHead(404);
            res.end();
            return;
          }
          const targetPath = u.searchParams.get('path') || '';
          if (!targetPath || !fs.existsSync(targetPath)) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const stat = fs.statSync(targetPath);
          const total = stat.size;
          const base: Record<string, string> = {
            'Content-Type': getMimeType(targetPath),
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          };
          if (req.method === 'HEAD') {
            res.writeHead(200, { ...base, 'Content-Length': String(total) });
            res.end();
            return;
          }
          const rangeHeader = req.headers.range;
          if (rangeHeader) {
            const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
            const start = match && match[1] ? parseInt(match[1], 10) : 0;
            const end = match && match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
            if (start >= total || start > end) {
              res.writeHead(416, { ...base, 'Content-Range': `bytes */${total}` });
              res.end();
              return;
            }
            res.writeHead(206, {
              ...base,
              'Content-Length': String(end - start + 1),
              'Content-Range': `bytes ${start}-${end}/${total}`,
            });
            fs.createReadStream(targetPath, { start, end }).pipe(res);
            return;
          }
          res.writeHead(200, { ...base, 'Content-Length': String(total) });
          fs.createReadStream(targetPath).pipe(res);
        } catch (err: any) {
          res.writeHead(500);
          res.end(String(err?.message || err));
        }
      });
      srv.on('error', () => resolve());
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') mediaServerBase = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  }

  let mainWindow: BrowserWindow | null = null;
  let activeExport: RunningExport | null = null;
  let mcpServer: EditroomMCPServer | null = null;
  const pendingMcpReplies = new Map<string, (res: { ok: boolean; data?: any; error?: string }) => void>();

  const defaultSettings: AppSettings = {
    uiLanguage: 'zh-CN',
    theme: 'dark',
    timeStyle: 'timecode',
    ffmpegPath: '',
    ffprobePath: '',
    mcpEnabled: true,
    mcpPort: DEFAULT_MCP_PORT,
    whisperPath: '',
    whisperModel: 'base',
    whisperLanguage: 'auto',
    visionBaseUrl: 'http://127.0.0.1:8080/v1',
    visionModel: '',
    visionApiKey: '',
    visionHeaders: {},
    demucsPython: '',
    shortcuts: {},
  };

  function getSettingsPath(): string {
    return path.join(app.getPath('userData'), 'settings.json');
  }

  function loadSettings(): AppSettings {
    try {
      const raw = fs.readFileSync(getSettingsPath(), 'utf8');
      return { ...defaultSettings, ...JSON.parse(raw) };
    } catch {
      return { ...defaultSettings };
    }
  }

  function saveSettings(next: AppSettings): AppSettings {
    const dir = path.dirname(getSettingsPath());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  function getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const map: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.mov': 'video/quicktime',
      '.webm': 'video/webm',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.ogg': 'audio/ogg',
      '.flac': 'audio/flac',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    };
    return map[ext] || 'application/octet-stream';
  }

  // ── Fonts: system family list (registry) + imported custom fonts (userData/fonts) ──
  function getFontsDir(): string {
    const dir = path.join(app.getPath('userData'), 'fonts');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Minimal SFNT name-table reader: returns the family name of a .ttf/.otf file. */
  function parseFontFamilyName(buf: Buffer): string | null {
    try {
      if (buf.length < 12) return null;
      const sfnt = buf.toString('ascii', 0, 4);
      if (sfnt !== '\u0000\u0001\u0000\u0000' && sfnt !== 'OTTO' && sfnt !== 'true') return null;
      const numTables = buf.readUInt16BE(4);
      let nameOff = -1;
      for (let i = 0; i < numTables; i++) {
        const rec = 12 + i * 16;
        if (rec + 16 > buf.length) break;
        if (buf.toString('ascii', rec, rec + 4) === 'name') {
          nameOff = buf.readUInt32BE(rec + 8);
          break;
        }
      }
      if (nameOff < 0 || nameOff + 6 > buf.length) return null;
      const count = buf.readUInt16BE(nameOff + 2);
      const stringOffset = buf.readUInt16BE(nameOff + 4);
      let best: { score: number; val: string } | null = null;
      for (let i = 0; i < count; i++) {
        const rec = nameOff + 6 + i * 12;
        if (rec + 12 > buf.length) break;
        const platformID = buf.readUInt16BE(rec);
        const languageID = buf.readUInt16BE(rec + 4);
        const nameID = buf.readUInt16BE(rec + 6);
        const len = buf.readUInt16BE(rec + 8);
        const off = buf.readUInt16BE(rec + 10);
        if ((nameID !== 1 && nameID !== 4 && nameID !== 16) || !len) continue;
        const start = nameOff + stringOffset + off;
        if (start + len > buf.length) continue;
        let val = '';
        if (platformID === 0 || platformID === 3) {
          const even = len - (len % 2);
          const b = Buffer.from(buf.subarray(start, start + even));
          b.swap16();
          val = b.toString('utf16le').trim();
        } else if (platformID === 1) {
          val = buf.toString('latin1', start, start + len).trim();
        }
        val = val.replace(/\u0000/g, '').trim();
        if (!val) continue;
        let score = 0;
        if (nameID === 1 || nameID === 16) score += 10;
        if (nameID === 16) score += 2;
        if (platformID === 3) score += 5;
        if (languageID === 0x409) score += 5;
        if (!best || score > best.score) best = { score, val };
      }
      return best ? best.val : null;
    } catch {
      return null;
    }
  }

  function listCustomFonts(): Array<{ family: string; file: string; name: string }> {
    const dir = getFontsDir();
    const out: Array<{ family: string; file: string; name: string }> = [];
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!/\.(ttf|otf)$/i.test(name)) continue;
        const file = path.join(dir, name);
        try {
          const family = parseFontFamilyName(fs.readFileSync(file)) || path.basename(name, path.extname(name));
          out.push({ family, file, name });
        } catch {
          /* skip unreadable font file */
        }
      }
    } catch {
      /* ignore */
    }
    out.sort((a, b) => a.family.localeCompare(b.family, 'en', { sensitivity: 'base' }));
    return out;
  }

  let systemFontsCache: string[] | null = null;
  async function listSystemFonts(): Promise<string[]> {
    if (systemFontsCache) return systemFontsCache;
    const preferred = [
      'Segoe UI',
      'Microsoft YaHei',
      'Microsoft YaHei UI',
      'SimSun',
      'NSimSun',
      'SimHei',
      'KaiTi',
      'FangSong',
      'DengXian',
      'Microsoft JhengHei',
      'STXingkai',
      'STKaiti',
      'STSong',
      'LiSu',
      'YouYuan',
      'Arial',
      'Calibri',
      'Times New Roman',
      'Georgia',
      'Verdana',
      'Tahoma',
      'Consolas',
      'Courier New',
      'Impact',
      'Segoe UI Symbol',
      'Arial Black',
      'Trebuchet MS',
      'Comic Sans MS',
    ];
    const found = new Set<string>();
    const styleTokens = [
      'Bold Italic',
      'Bold Oblique',
      'Semi Bold',
      'SemiBold',
      'Demibold',
      'Demi Bold',
      'Extra Light',
      'ExtraLight',
      'Ultra Light',
      'UltraLight',
      'Extra Bold',
      'ExtraBold',
      'Ultra Bold',
      'UltraBold',
      'Regular',
      'Italic',
      'Oblique',
      'Bold',
      'Light',
      'Medium',
      'Semibold',
      'Black',
      'Heavy',
      'Thin',
      'Book',
      'Condensed',
      'Narrow',
    ];
    const stripStyles = (name: string): string => {
      let s = name.trim();
      let changed = true;
      while (changed) {
        changed = false;
        for (const tok of styleTokens) {
          const re = new RegExp(`(?:\\s|_)${tok.replace(/\s+/g, '\\s+')}$`, 'i');
          if (re.test(s)) {
            s = s.replace(re, '').trim();
            changed = true;
          }
        }
      }
      return s;
    };
    const regKeys = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
      'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
    ];
    const execFileP = promisify(execFile) as any;
    for (const key of regKeys) {
      try {
        const { stdout } = await execFileP('reg', ['query', key], {
          encoding: 'utf8',
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
        });
        const text = String(stdout || '');
        for (const line of text.split(/\r?\n/)) {
          if (!/REG_SZ/i.test(line)) continue;
          const rawName = line.split(/REG_SZ/i)[0].trim();
          if (!rawName || rawName.startsWith('@')) continue;
          const noParen = rawName.replace(/\s*\([^()]*\)\s*$/, '').trim();
          for (const part of noParen.split(/\s*&\s*/)) {
            const fam = stripStyles(part);
            if (fam && fam.length >= 2 && fam.length <= 64 && !/^[0-9]+$/.test(fam)) found.add(fam);
          }
        }
      } catch {
        /* registry key missing or reg.exe unavailable */
      }
    }
    // Curated common fallbacks (union, so a parsing miss never leaves the picker empty)
    for (const p of preferred) found.add(p);
    const prefRank = new Map(preferred.map((n, i) => [n.toLowerCase(), i]));
    systemFontsCache = [...found].sort((a, b) => {
      const ra = prefRank.get(a.toLowerCase());
      const rb = prefRank.get(b.toLowerCase());
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.localeCompare(b, 'en', { sensitivity: 'base' });
    });
    return systemFontsCache;
  }

  function registerMediaProtocol(): void {
    protocol.handle('editroom-media', async (request) => {
      try {
        const u = new URL(request.url);
        const targetPath = decodeURIComponent(u.searchParams.get('path') || '');
        if (!targetPath || !fs.existsSync(targetPath)) {
          return new Response('Not found', { status: 404 });
        }
        const stat = fs.statSync(targetPath);
        const total = stat.size;
        const mime = getMimeType(targetPath);
        const rangeHeader = request.headers.get('range');

        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
          const start = match && match[1] ? parseInt(match[1], 10) : 0;
          const end = match && match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1);
          if (start >= total || start > end) {
            return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
          }
          const chunkSize = end - start + 1;
          const nodeStream = fs.createReadStream(targetPath, { start, end });
          const webStream = new ReadableStream({
            start(controller) {
              nodeStream.on('data', (chunk) => controller.enqueue(chunk));
              nodeStream.on('end', () => controller.close());
              nodeStream.on('error', (err) => controller.error(err));
            },
            cancel() {
              nodeStream.destroy();
            },
          });
          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
            },
          });
        }

        const nodeStream = fs.createReadStream(targetPath);
        const webStream = new ReadableStream({
          start(controller) {
            nodeStream.on('data', (chunk) => controller.enqueue(chunk));
            nodeStream.on('end', () => controller.close());
            nodeStream.on('error', (err) => controller.error(err));
          },
          cancel() {
            nodeStream.destroy();
          },
        });
        return new Response(webStream, {
          status: 200,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(total),
            'Accept-Ranges': 'bytes',
          },
        });
      } catch (err: any) {
        return new Response(err?.message || 'Error', { status: 500 });
      }
    });
  }

  const SUPPORTED_EXTS = new Set([
    '.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.mxf', '.flv', '.ts',
    '.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wma',
    '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff',
  ]);

  function expandInputPaths(paths: string[]): string[] {
    const out: string[] = [];
    const walk = (p: string) => {
      if (!fs.existsSync(p)) return;
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        for (const entry of fs.readdirSync(p)) {
          walk(path.join(p, entry));
        }
      } else if (SUPPORTED_EXTS.has(path.extname(p).toLowerCase())) {
        out.push(p);
      }
    };
    for (const p of paths) walk(p);
    return out;
  }

  async function importMediaPaths(rawPaths: string[]): Promise<MediaAsset[]> {
    const settings = loadSettings();
    const ff = resolveFFmpeg(settings.ffmpegPath, settings.ffprobePath);
    const cacheDir = path.join(app.getPath('userData'), 'cache');
    const files = expandInputPaths(rawPaths);
    const imported: MediaAsset[] = [];

    for (const f of files) {
      try {
        const asset = await probeMedia(f, ff);
        const repair = await ensureBrokenStartRepair(asset, cacheDir, ff);
        if (repair) asset.videoRepairPath = repair;
        asset.playablePath = await ensurePlayableProxy(asset, cacheDir, ff);
        if (repair) {
          if (!asset.playablePath) asset.playablePath = repair;
          if (asset.audioRecordings?.length) asset.audioRecordings[0].proxyPath = asset.path;
        }
        const [thumb, strip] = await Promise.all([
          extractThumbnailDataUrl(asset, Math.min(0.5, asset.duration * 0.2), ff),
          extractFilmstripDataUrl(asset, ff),
        ]);
        asset.thumbnailDataUrl = thumb;
        if (strip) {
          asset.filmstripDataUrl = strip.dataUrl;
          asset.filmstripFrames = strip.frames;
        }
        if (asset.hasAudio || asset.kind === 'audio') {
          asset.waveform = await extractWaveformPeaks(asset.path, 40, ff);
          await ensureAudioRecordingProxies(asset, cacheDir, ff);
        }
        imported.push(asset);
      } catch (err) {
        console.error('Failed to import', f, err);
      }
    }
    return imported;
  }

  function invokeRendererMcp(tool: string, args: Record<string, any>, client: string): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        reject(new Error('Editroom window is not open'));
        return;
      }
      const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        pendingMcpReplies.delete(reqId);
        reject(new Error(`Timed out waiting for editor on tool ${tool}`));
      }, 60000);

      pendingMcpReplies.set(reqId, (res) => {
        clearTimeout(timer);
        if (res.ok) resolve(res.data);
        else reject(new Error(res.error || 'Tool error'));
      });
      mainWindow.webContents.send('mcp:command', { reqId, tool, args, client });
    });
  }

  function expandPathArg(value: unknown): string {
    let raw = typeof value === 'string' ? value.trim() : '';
    if (!raw) throw new Error('path is needed.');
    if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) raw = os.homedir() + raw.slice(1);
    if (!path.isAbsolute(raw)) {
      throw new Error('Give the whole path, like C:\\Videos\\My Film.editroom.json (or ~/...).');
    }
    return path.resolve(raw);
  }

  function isProjectFileExt(p: string): boolean {
    return /\.(editroom\.json|editroom|json|room)$/i.test(p);
  }

  function ensureProjectExt(p: string): string {
    return isProjectFileExt(p) ? p : `${p}.editroom.json`;
  }

  function sameFilePath(a: string, b: string): boolean {
    const norm = (x: string) => {
      try {
        return fs.realpathSync.native(x);
      } catch {
        return path.resolve(x);
      }
    };
    return norm(a).toLowerCase() === norm(b).toLowerCase();
  }

  function projectDisplayName(filePath: string): string {
    return path.basename(filePath).replace(/\.editroom\.json$|\.editroom$|\.json$|\.room$/i, '') || 'Untitled';
  }

  function resolveSaveTarget(
    raw: unknown,
    opts: {
      ownPath?: string | null;
      overwrite?: boolean;
      otherPaths?: string[];
      requireNotExist?: boolean;
    } = {}
  ): string {
    const target = ensureProjectExt(expandPathArg(raw));
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(target);
    } catch {
      st = null;
    }
    if (st?.isDirectory()) {
      throw new Error(`${target} is a folder. Add a file name, like ${path.join(target, 'My Film.editroom.json')}.`);
    }
    const parent = path.dirname(target);
    let parentSt: fs.Stats | null = null;
    try {
      parentSt = fs.statSync(parent);
    } catch {
      parentSt = null;
    }
    if (!parentSt?.isDirectory()) throw new Error(`There's no folder at ${parent}.`);
    const own = opts.ownPath ?? null;
    if (!own || !sameFilePath(own, target)) {
      if ((opts.otherPaths ?? []).some((p) => p && sameFilePath(p, target))) {
        throw new Error(`${path.basename(target)} is open in another tab. Save under another name.`);
      }
      if (st) {
        if (opts.requireNotExist) {
          throw new Error(`There's already a file at ${target}. Choose another name, or use open_project to open it.`);
        }
        if (!opts.overwrite) {
          throw new Error(`There's already a file at ${target}. Choose another name, or set overwrite if the person wants it replaced.`);
        }
      }
    }
    return target;
  }

  function loadProjectFile(raw: unknown): { filePath: string; project: Project } {
    const filePath = expandPathArg(raw);
    if (!isProjectFileExt(filePath)) {
      throw new Error(`${path.basename(filePath)} isn't an Editroom project (.editroom.json). To add media, use import_media.`);
    }
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(filePath);
    } catch {
      st = null;
    }
    if (!st || st.isDirectory()) throw new Error(`There's no file at ${filePath}.`);
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.clips) || !Array.isArray(parsed.assets)) {
        throw new Error('not a project');
      }
      return { filePath, project: parsed as Project };
    } catch {
      throw new Error(`Couldn't open ${path.basename(filePath)}: it can't be read, or it isn't an Editroom project.`);
    }
  }

  function writeProjectFile(target: string, project: Project): void {
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(project, null, 2), 'utf8');
      fs.renameSync(tmp, target);
    } catch (err) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      throw new Error(`Couldn't save to ${target}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function openedJson(summary: any): Record<string, any> {
    const out: Record<string, any> = {
      name: summary.name,
      path: summary.path ?? null,
      clips: summary.clips,
      media: summary.media,
      sequence: summary.sequence,
    };
    const missing = (summary.assets ?? [])
      .filter((a: { path?: string }) => {
        if (!a.path) return true;
        let p = a.path;
        try {
          if (!path.isAbsolute(p) && summary.path) p = path.resolve(path.dirname(summary.path), p);
          return !fs.existsSync(p);
        } catch {
          return true;
        }
      })
      .map((a: { name: string; path: string }) => ({ name: a.name, path: a.path }));
    if (missing.length > 0) out.missing_media = missing;
    return out;
  }

  async function executeMcpTool(tool: string, args: Record<string, any>, client: string): Promise<MCPContentBlock[]> {
    if (tool !== '__mcp_active_place') mainWindow?.webContents.send('mcp:activity', { tool, client, active: true });
    try {
      if (tool === '__mcp_active_place') {
        const place = await invokeRendererMcp('__mcp_active_place', {}, client);
        return [{ type: 'text', text: JSON.stringify(place) }];
      }

      if (tool === 'new_project') {
        const target =
          args.path !== undefined && args.path !== null && String(args.path).trim() !== ''
            ? resolveSaveTarget(args.path, { requireNotExist: true, overwrite: false })
            : null;
        const created: any = await invokeRendererMcp(
          '__mcp_new_project',
          { name: target ? projectDisplayName(target) : undefined },
          client
        );
        if (target) {
          writeProjectFile(target, created.project as Project);
          await invokeRendererMcp('__mark_project_saved', { filePath: target, tab_id: created.tabId }, client);
        }
        const summary = await invokeRendererMcp('__project_summary', {}, client);
        return [{ type: 'text', text: JSON.stringify(openedJson(summary), null, 2) }];
      }

      if (tool === 'open_project') {
        const { filePath, project } = loadProjectFile(args.path);
        const tabs: Array<{ id: string; filePath: string | null }> = await invokeRendererMcp('__mcp_list_tabs', {}, client);
        const existing = tabs.find((tb) => tb.filePath && sameFilePath(tb.filePath, filePath));
        if (existing) {
          await invokeRendererMcp('__mcp_select_tab', { tab_id: existing.id }, client);
        } else {
          await invokeRendererMcp('__mcp_load_project', { project, filePath }, client);
        }
        const summary = await invokeRendererMcp('__project_summary', {}, client);
        const out = openedJson(summary);
        if (existing) out.was_open = true;
        return [{ type: 'text', text: JSON.stringify(out, null, 2) }];
      }

      if (tool === 'save_project') {
        const raw: any = await invokeRendererMcp('__get_project_raw', {}, client);
        const tabs: Array<{ id: string; filePath: string | null }> = await invokeRendererMcp('__mcp_list_tabs', {}, client);
        const otherPaths = tabs.filter((tb) => tb.id !== raw.tabId).map((tb) => tb.filePath || '').filter(Boolean);
        const hasPathArg = args.path !== undefined && args.path !== null && String(args.path).trim() !== '';
        if (!hasPathArg && !raw.filePath) {
          throw new Error('This project has never been saved. Give a path to save it to, or ask the person to save it (File > Save).');
        }
        const target = hasPathArg
          ? resolveSaveTarget(args.path, {
              ownPath: raw.filePath,
              overwrite: Boolean(args.overwrite),
              otherPaths,
            })
          : path.resolve(String(raw.filePath));
        writeProjectFile(target, { ...(raw.project as Project), name: projectDisplayName(target) });
        await invokeRendererMcp('__mark_project_saved', { filePath: target, tab_id: raw.tabId }, client);
        const summary: any = await invokeRendererMcp('__project_summary', {}, client);
        return [{ type: 'text', text: JSON.stringify({ saved: true, name: summary.name, path: target }, null, 2) }];
      }
      const settings = loadSettings();
      const ff = resolveFFmpeg(settings.ffmpegPath, settings.ffprobePath);
      const cacheDir = path.join(app.getPath('userData'), 'analysis');

      if (tool === 'import_media') {
        const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
        const assets = await importMediaPaths(paths);
        if (assets.length === 0) throw new Error('No supported media files imported.');
        const res = await invokeRendererMcp('__register_assets', { assets }, client);
        return [{ type: 'text', text: JSON.stringify({ imported: assets.map((a) => ({ id: a.id, name: a.name, kind: a.kind, duration: a.duration })), total: res?.total ?? assets.length }, null, 2) }];
      }

      if (tool === 'look_at_media') {
        const asset: MediaAsset = await invokeRendererMcp('__get_asset', { asset_id: args.asset_id }, client);
        if (asset.kind === 'audio') throw new Error(`${asset.name} is audio only; use analyze_media for beats.`);
        const sheet = await extractContactSheetBase64(asset, args.frames ?? 6, args.times, ff);
        return [
          { type: 'image', data: sheet.base64, mimeType: sheet.mimeType },
          { type: 'text', text: `${asset.name} (${asset.duration.toFixed(2)}s). Frames at: ${sheet.times.map((t) => `${t.toFixed(1)}s`).join(', ')}` },
        ];
      }

      if (tool === 'analyze_media') {
        const asset: MediaAsset = await invokeRendererMcp('__get_asset', { asset_id: args.asset_id }, client);
        const beats = await analyzeFileBeats(asset.path, cacheDir, ff);
        if (!beats) throw new Error(`Could not detect beats in ${asset.name}.`);
        await invokeRendererMcp('__attach_beats', { asset_id: asset.id, beats }, client);
        const bars = beats.beats.filter((_, idx) => (idx - beats.barPhase) % 4 === 0);
        return [{ type: 'text', text: JSON.stringify({ bpm: beats.bpm, beat_count: beats.beats.length, beats: beats.beats.slice(0, 80), bar_starts: bars.slice(0, 40) }, null, 2) }];
      }

      if (tool === 'get_transcript') {
        const asset: MediaAsset = await invokeRendererMcp('__get_asset', { asset_id: args.asset_id }, client);
        if (asset.transcript) {
          return [{ type: 'text', text: JSON.stringify(asset.transcript, null, 2) }];
        }
        const transcript = await transcribeMediaFile(asset.path, {
          whisperPath: settings.whisperPath,
          model: settings.whisperModel,
          language: settings.whisperLanguage,
          ffmpegPath: settings.ffmpegPath,
          cacheDir,
        });
        await invokeRendererMcp('__attach_transcript', { asset_id: asset.id, transcript }, client);
        return [{ type: 'text', text: JSON.stringify(transcript, null, 2) }];
      }

      if (tool === 'tag_media') {
        const brief: Array<{ id: string; name: string; kind: string; contentTags?: string[] }> =
          await invokeRendererMcp('__list_asset_brief', {}, client);
        const wanted = Array.isArray(args.asset_ids) && args.asset_ids.length > 0 ? new Set(args.asset_ids.map(String)) : null;
        const cfg = {
          baseUrl: (settings.visionBaseUrl || 'http://127.0.0.1:8080/v1').trim(),
          model: settings.visionModel || '',
          apiKey: settings.visionApiKey || '',
          headers: settings.visionHeaders || {},
          frames: typeof args.frames === 'number' ? args.frames : 4,
        };
        const tagged: any[] = [];
        const skipped: any[] = [];
        for (const b of brief) {
          if (wanted && !wanted.has(b.id)) continue;
          if (b.kind === 'audio') {
            skipped.push({ id: b.id, name: b.name, reason: 'audio only' });
            continue;
          }
          if (!args.force && Array.isArray(b.contentTags) && b.contentTags.length > 0) {
            skipped.push({ id: b.id, name: b.name, reason: 'already tagged' });
            continue;
          }
          const asset: MediaAsset = await invokeRendererMcp('__get_asset', { asset_id: b.id }, client);
          const tags = await tagAssetContents(asset, cfg, ff);
          await invokeRendererMcp('__set_content_tags', { asset_id: b.id, tags }, client);
          tagged.push({ id: b.id, name: b.name, tags });
        }
        return [{ type: 'text', text: JSON.stringify({ tagged, skipped }, null, 2) }];
      }

      if (tool === 'even_audio_levels') {
        const target = typeof args.target_lufs === 'number' ? args.target_lufs : -16;
        const apply = args.apply !== false;
        const brief: Array<{
          clip_id: string;
          name: string;
          asset_path: string;
          source_start: number;
          duration: number;
          speed: number;
          gain_db: number;
          track: string;
        }> = await invokeRendererMcp('__list_audio_brief', {}, client);
        const wanted = Array.isArray(args.clip_ids) && args.clip_ids.length > 0 ? new Set(args.clip_ids.map(String)) : null;
        const results: any[] = [];
        for (const c of brief) {
          if (wanted && !wanted.has(c.clip_id)) continue;
          if (!c.asset_path) {
            results.push({ clip_id: c.clip_id, name: c.name, error: 'asset path missing' });
            continue;
          }
          const measured = await measureLoudness(c.asset_path, c.source_start, c.duration * c.speed, ff.ffmpeg);
          if (measured === null || !Number.isFinite(measured) || measured <= -69) {
            results.push({ clip_id: c.clip_id, name: c.name, track: c.track, error: 'no measurable audio' });
            continue;
          }
          const delta = target - measured;
          const before = c.gain_db;
          const after = Math.round(Math.max(-60, Math.min(12, before + delta)) * 100) / 100;
          if (apply) await invokeRendererMcp('set_audio', { clip_id: c.clip_id, gain_db: after }, client);
          results.push({
            clip_id: c.clip_id,
            name: c.name,
            track: c.track,
            measured_lufs: Math.round(measured * 10) / 10,
            gain_db_before: before,
            gain_db_after: after,
          });
        }
        return [{ type: 'text', text: JSON.stringify({ target_lufs: target, applied: apply, results }, null, 2) }];
      }

      if (tool === 'separate_vocals') {
        const asset: MediaAsset = await invokeRendererMcp('__get_asset', { asset_id: args.asset_id }, client);
        const python = (settings.demucsPython || '').trim() || defaultDemucsPython();
        const outDir = path.join(app.getPath('userData'), 'separations');
        const res = await separateVocals(asset, {
          python,
          ffmpeg: ff.ffmpeg,
          model: typeof args.model === 'string' ? args.model : undefined,
          outDir,
        });
        const assets = await importMediaPaths([res.vocalsPath, res.accompanimentPath]);
        await invokeRendererMcp('__register_assets', { assets }, client);
        const out = {
          source: asset.name,
          model: res.model,
          device: res.device,
          stems: assets.map((a) => ({ id: a.id, name: a.name, path: a.path, kind: a.kind, duration: a.duration })),
        };
        return [{ type: 'text', text: JSON.stringify(out, null, 2) }];
      }

      if (tool === 'export') {
        const raw = await invokeRendererMcp('__get_project_raw', {}, client);
        const proj: Project = raw.project;
        const outPath = String(args.output_path || '');
        if (!outPath) throw new Error('output_path is required.');
        const runner = startExportProject(
          proj,
          {
            outputPath: outPath,
            width: args.width || proj.width,
            height: args.height || proj.height,
            fps: proj.fps,
            useInOut: Boolean(args.use_in_out),
            quality: 'high',
            encoder: 'auto',
            loudnessTarget: typeof args.loudness_target === 'number' ? args.loudness_target : null,
          },
          (percent, stage) => {
            mainWindow?.webContents.send('export:progress', { percent, stage });
          },
          ff,
          path.join(app.getPath('userData'), 'fonts')
        );
        const res = await runner.promise;
        return [{ type: 'text', text: JSON.stringify(res, null, 2) }];
      }

      if (tool === 'get_frame') {
        const frameData = await invokeRendererMcp(tool, args, client);
        if (frameData?.dataUrl) {
          const base64 = String(frameData.dataUrl).split(',')[1] || '';
          return [
            { type: 'image', data: base64, mimeType: 'image/png' },
            { type: 'text', text: `Frame at ${Number(frameData.time ?? 0).toFixed(2)}s` },
          ];
        }
      }

      const result = await invokeRendererMcp(tool, args, client);
      return [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }];
    } finally {
      if (tool !== '__mcp_active_place') mainWindow?.webContents.send('mcp:activity', { tool, client, active: false });
    }
  }

  function createWindow(): void {
    mainWindow = new BrowserWindow({
      width: 1480,
      height: 900,
      minWidth: 1080,
      minHeight: 660,
      frame: false,
      backgroundColor: '#0A0A0A',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const indexHtml = path.join(__dirname, '..', '..', 'dist-renderer', 'index.html');
    if (process.env.VITE_DEV_SERVER_URL || process.argv.includes('--dev')) {
      const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
      mainWindow.loadURL(devUrl).catch(() => {
        mainWindow?.loadFile(indexHtml);
      });
    } else {
      mainWindow.loadFile(indexHtml);
    }
  }

  app.whenReady().then(async () => {
    registerMediaProtocol();
    const settings = loadSettings();

    mcpServer = new EditroomMCPServer(executeMcpTool, (status) => {
      mainWindow?.webContents.send('mcp:status', status);
    });
    if (settings.mcpEnabled) {
      await mcpServer.start(settings.mcpPort || DEFAULT_MCP_PORT).catch((e) => console.error('MCP start error', e));
    }

    ipcMain.on('media:baseUrlSync', (e) => { e.returnValue = mediaServerBase; });
    ipcMain.handle('app:info', () => ({
      version: app.getVersion(),
      platform: process.platform,
      userData: app.getPath('userData'),
      execPath: process.execPath,
      mcpBridgePath: app.isPackaged
        ? path.join(process.resourcesPath, 'app.asar', 'dist-electron', 'electron', 'mcpBridge.js')
        : path.join(__dirname, 'mcpBridge.js'),
    }));
    ipcMain.handle('settings:get', () => loadSettings());
    ipcMain.handle('settings:save', async (_, next: AppSettings) => {
      const saved = saveSettings(next);
      if (mcpServer) {
        if (saved.mcpEnabled && !mcpServer.running) {
          await mcpServer.start(saved.mcpPort || DEFAULT_MCP_PORT).catch(() => undefined);
        } else if (!saved.mcpEnabled && mcpServer.running) {
          await mcpServer.stop();
        }
      }
      return saved;
    });
    ipcMain.handle('mcp:status', () => ({
      running: mcpServer?.running ?? false,
      port: mcpServer?.port ?? null,
      clients: mcpServer?.getConnectedClients() ?? [],
    }));
    ipcMain.on('mcp:reply', (_, { reqId, result }) => {
      const cb = pendingMcpReplies.get(reqId);
      if (cb) {
        pendingMcpReplies.delete(reqId);
        cb(result);
      }
    });

    ipcMain.handle('window:control', (_, action: 'minimize' | 'maximize' | 'close') => {
      if (!mainWindow) return;
      if (action === 'minimize') mainWindow.minimize();
      else if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
      else if (action === 'close') mainWindow.close();
    });

    ipcMain.handle('dialog:openMedia', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Media Files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'png', 'jpg', 'jpeg', 'webp'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      return res.canceled ? [] : res.filePaths;
    });
    ipcMain.handle('dialog:openFolder', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] });
      return res.canceled ? [] : res.filePaths;
    });
    ipcMain.handle('dialog:openLut', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile'],
        filters: [{ name: '3D LUT (.cube)', extensions: ['cube'] }],
      });
      return res.canceled ? null : res.filePaths[0] ?? null;
    });
    ipcMain.handle('dialog:openSubtitle', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile'],
        filters: [{ name: 'Subtitles (.srt, .vtt)', extensions: ['srt', 'vtt'] }],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      return { path: res.filePaths[0], content: fs.readFileSync(res.filePaths[0], 'utf8') };
    });
    ipcMain.handle('project:open', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile'],
        filters: [{ name: 'Editroom Project', extensions: ['json', 'editroom'] }],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      const filePath = res.filePaths[0];
      const project = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return { filePath, project };
    });
    ipcMain.handle('project:save', async (_, { project, currentPath }: { project: Project; currentPath?: string | null }) => {
      let target = currentPath;
      if (!target) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: `${project.name || 'Untitled'}.editroom.json`,
          filters: [{ name: 'Editroom Project', extensions: ['json'] }],
        });
        if (res.canceled || !res.filePath) return null;
        target = res.filePath;
      }
      fs.writeFileSync(target, JSON.stringify(project, null, 2), 'utf8');
      return target;
    });
    ipcMain.handle('dialog:chooseExport', async (_, defaultName: string) => {
      const res = await dialog.showSaveDialog(mainWindow!, {
        defaultPath: `${defaultName || 'Export'}.mp4`,
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      });
      return res.canceled ? null : res.filePath ?? null;
    });
    ipcMain.handle('shell:reveal', (_, filePath: string) => {
      shell.showItemInFolder(filePath);
    });
    ipcMain.handle('fs:readText', (_, filePath: string) => fs.readFileSync(filePath, 'utf8'));

    ipcMain.handle('fonts:list', async () => ({
      system: await listSystemFonts(),
      custom: listCustomFonts(),
    }));
    ipcMain.handle('fonts:import', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: 'Import font file',
        properties: ['openFile'],
        filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      const src = res.filePaths[0];
      const buf = fs.readFileSync(src);
      const family = parseFontFamilyName(buf);
      if (!family) throw new Error('无法读取字体家族名（仅支持 .ttf / .otf）');
      const ext = path.extname(src).toLowerCase();
      const safe = `${family.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'font'}_${Date.now()}${ext}`;
      const dest = path.join(getFontsDir(), safe);
      fs.writeFileSync(dest, buf);
      return { family, file: dest, name: path.basename(src) };
    });
    ipcMain.handle('fonts:read', (_, filePath: string) => {
      const dir = path.resolve(getFontsDir());
      const full = path.resolve(String(filePath || ''));
      if (!full.startsWith(dir + path.sep) || !/\.(ttf|otf)$/i.test(full)) {
        throw new Error('Font file not allowed');
      }
      return fs.readFileSync(full);
    });

    ipcMain.handle('media:import', (_, paths: string[]) => importMediaPaths(paths));
    ipcMain.handle('media:ensureReversedAudio', (_, filePath: string) => ensureReversedAudio(filePath));
    ipcMain.handle('media:checkPaths', (_, paths: string[]) => paths.map((p) => {
      try { return fs.existsSync(p); } catch { return false; }
    }));
    ipcMain.handle('media:findSiblings', (_, { dir, names }: { dir: string; names: string[] }) => {
      const out: Record<string, string> = {};
      for (const n of names) {
        try {
          const full = path.join(dir, n);
          if (fs.existsSync(full)) out[n] = full;
        } catch { /* ignore */ }
      }
      return out;
    });
    ipcMain.handle('dialog:locateMedia', async () => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile'],
        filters: [
          { name: 'Media Files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'png', 'jpg', 'jpeg', 'webp'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      return res.canceled ? null : res.filePaths[0] ?? null;
    });
    ipcMain.handle('media:ensureProxy', async (_, filePath: string) => {
      try {
        const settings = loadSettings();
        const ff = resolveFFmpeg(settings.ffmpegPath, settings.ffprobePath);
        const cacheDir = path.join(app.getPath('userData'), 'cache');
        return await transcodePreviewProxy(filePath, cacheDir, ff);
      } catch (err) {
        console.error('ensureProxy failed', err);
        return null;
      }
    });
    ipcMain.handle('media:analyzeBeats', (_, filePath: string) => {
      const s = loadSettings();
      return analyzeFileBeats(filePath, path.join(app.getPath('userData'), 'analysis'), resolveFFmpeg(s.ffmpegPath, s.ffprobePath));
    });
    ipcMain.handle('whisper:check', () => checkWhisperAvailability(loadSettings().whisperPath));

    ipcMain.handle('app:doctor', async () => {
      const s = loadSettings();
      const paths = resolveFFmpeg(s.ffmpegPath, s.ffprobePath);
      const checkBin = async (cmd: string) => {
        try {
          const { stdout } = await promisify(execFile)(cmd, ['-version'], { timeout: 8000 });
          return { ok: true, path: cmd, version: String(stdout).split(/\r?\n/)[0].trim() };
        } catch (e: any) {
          return { ok: false, path: cmd, error: String(e?.message || e) };
        }
      };
      const [ffmpeg, ffprobe] = await Promise.all([checkBin(paths.ffmpeg), checkBin(paths.ffprobe)]);
      const baseUrl = (s.visionBaseUrl || 'http://127.0.0.1:8080/v1').trim();
      let vision: { reachable: boolean; model: string; baseUrl: string } = { reachable: false, model: s.visionModel || '', baseUrl };
      try {
        const model = (s.visionModel || '').trim() || (await detectVisionModel(baseUrl, s.visionApiKey || '', s.visionHeaders || {}));
        if (model) vision = { reachable: true, model, baseUrl };
      } catch {
        /* unreachable */
      }
      const demucsPy = (s.demucsPython || '').trim() || defaultDemucsPython();
      const demucs = {
        ok: Boolean(demucsPy) && fs.existsSync(demucsPy),
        python: demucsPy,
      };
      let whisper: any = { available: false, detail: 'not checked' };
      try {
        whisper = await checkWhisperAvailability(s.whisperPath);
      } catch {
        /* ignore */
      }
      return { ffmpeg, ffprobe, vision, demucs, whisper: { available: Boolean(whisper?.available), kind: whisper?.kind, detail: whisper?.detail } };
    });
    ipcMain.handle('whisper:transcribe', (_, filePath: string) => {
      const s = loadSettings();
      return transcribeMediaFile(filePath, {
        whisperPath: s.whisperPath,
        model: s.whisperModel,
        language: s.whisperLanguage,
        ffmpegPath: s.ffmpegPath,
        cacheDir: path.join(app.getPath('userData'), 'analysis'),
      });
    });
    ipcMain.handle('whisper:parseSubtitles', (_, content: string) => parseSrtOrVtt(content));

    ipcMain.handle('export:detectEncoder', () => {
      const s = loadSettings();
      return detectHardwareEncoder(resolveFFmpeg(s.ffmpegPath, s.ffprobePath));
    });
    ipcMain.handle('export:start', async (_, { project, options }: { project: Project; options: ExportOptions }) => {
      const s = loadSettings();
      activeExport = startExportProject(
        project,
        options,
        (percent, stage) => {
          mainWindow?.webContents.send('export:progress', { percent, stage });
        },
        resolveFFmpeg(s.ffmpegPath, s.ffprobePath),
        path.join(app.getPath('userData'), 'fonts')
      );
      try {
        return await activeExport.promise;
      } finally {
        activeExport = null;
      }
    });
    ipcMain.handle('export:cancel', () => {
      activeExport?.cancel();
    });

    await startMediaServer();

    createWindow();
  });

  app.on('window-all-closed', async () => {
    await mcpServer?.stop();
    if (process.platform !== 'darwin') app.quit();
  });
}
