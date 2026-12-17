import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MediaAsset } from '../src/shared/types';

/** Locate the Python interpreter that has demucs + torch installed. */
export function defaultDemucsPython(): string {
  const candidates = [
    process.env.EDITROOM_DEMUCS_PYTHON || '',
    'D:/ai-projects/editroom-windows/.venv-demucs/Scripts/python.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

function run(cmd: string, args: string[], timeoutMs: number, cwd?: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(cmd, args, { cwd });
    } catch (e: any) {
      resolve({ code: -1, out: String(e?.message || e) });
      return;
    }
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {
        /* ignore */
      }
    }, timeoutMs);
    p.stdout?.on('data', (c) => {
      out += c.toString();
      if (out.length > 400000) out = out.slice(-200000);
    });
    p.stderr?.on('data', (c) => {
      out += c.toString();
      if (out.length > 400000) out = out.slice(-200000);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out });
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String((e as any)?.message || e) });
    });
  });
}

function findAll(root: string, names: string[]): Record<string, string> {
  const found: Record<string, string> = {};
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else {
        const stem = ent.name.replace(/\.[^.]+$/, '').toLowerCase();
        for (const n of names) {
          if (!found[n] && stem === n.toLowerCase()) found[n] = full;
        }
      }
    }
  }
  return found;
}

export interface SeparateOptions {
  python: string;
  ffmpeg: string;
  model?: string;
  outDir: string;
}

export interface SeparateResult {
  vocalsPath: string;
  accompanimentPath: string;
  model: string;
  device: string;
}

/**
 * Vocal isolation with Demucs (`--two-stems vocals`). Extracts the asset's audio to WAV,
 * runs demucs (GPU first, CPU fallback), and copies the two stems to outDir.
 */
export async function separateVocals(asset: MediaAsset, opts: SeparateOptions): Promise<SeparateResult> {
  if (!opts.python) {
    throw new Error('Demucs Python is not configured (Settings › demucsPython / EDITROOM_DEMUCS_PYTHON).');
  }
  if (!asset.hasAudio) throw new Error(`${asset.name} has no audio track.`);

  const model = (opts.model || 'htdemucs').trim();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'er-vocals-'));
  try {
    const wav = path.join(work, 'input.wav');
    const ex = await run(
      opts.ffmpeg,
      ['-hide_banner', '-v', 'error', '-y', '-i', asset.path, '-vn', '-ac', '2', '-ar', '44100', wav],
      180000
    );
    if (ex.code !== 0 || !fs.existsSync(wav)) {
      throw new Error(`Failed to extract audio from ${asset.name}: ${ex.out.slice(-300)}`);
    }

    let device = '';
    let lastLog = '';
    for (const dev of ['cuda', 'cpu']) {
      const outRoot = path.join(work, `sep-${dev}`);
      fs.mkdirSync(outRoot, { recursive: true });
      const args = ['-m', 'demucs.separate', '--two-stems', 'vocals', '-n', model, '-d', dev, '-o', outRoot, wav];
      const res = await run(opts.python, args, 15 * 60 * 1000);
      lastLog = res.out;
      if (res.code === 0) {
        device = dev;
        break;
      }
    }
    if (!device) throw new Error(`Demucs failed: ${lastLog.slice(-600)}`);

    const stems = findAll(path.join(work, `sep-${device}`), ['vocals', 'no_vocals']);
    if (!stems.vocals || !stems.no_vocals) {
      throw new Error(`Demucs finished but stems are missing (found: ${Object.keys(stems).join(',') || 'none'}).`);
    }

    fs.mkdirSync(opts.outDir, { recursive: true });
    const base =
      path
        .basename(asset.path)
        .replace(/\.[^.]+$/, '')
        .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
        .slice(0, 48) +
      '_' +
      asset.id.slice(0, 6);
    const vocalsPath = path.join(opts.outDir, `${base}_vocals.wav`);
    const accompanimentPath = path.join(opts.outDir, `${base}_accompaniment.wav`);
    fs.copyFileSync(stems.vocals, vocalsPath);
    fs.copyFileSync(stems.no_vocals, accompanimentPath);
    return { vocalsPath, accompanimentPath, model, device };
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
