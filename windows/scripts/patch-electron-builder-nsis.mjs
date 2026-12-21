// Work around electron-builder 26.18.0 / NSIS failing with:
//   File: failed opening file "...__uninstaller.exe"
// after the uninstaller stub has just been executed on Windows. Real-time virus
// scanners (360 / Defender) can briefly keep the freshly written uninstaller
// locked; electron-builder waits for its OutFile but not for the uninstaller
// file before the final makensis pass embeds it. Wait for the uninstaller to be
// openable before continuing. Idempotent; safe if upstream already fixed it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(
  root,
  'node_modules',
  'app-builder-lib',
  'out',
  'targets',
  'nsis',
  'NsisTarget.js'
);

if (!fs.existsSync(target)) {
  console.warn('[patch-nsis] app-builder-lib not installed, skipping');
  process.exit(0);
}

let source = fs.readFileSync(target, 'utf8');
if (source.includes('async function waitForFileRelease(')) {
  console.log('[patch-nsis] NSIS uninstaller release wait already applied');
  process.exit(0);
}

const execTail = [
  '            await wineVm.exec(installerPath, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });',
  '        }',
  '        await packager.signIf(uninstallerPath);',
].join('\n');

const waitCall = [
  '            await wineVm.exec(installerPath, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });',
  '        }',
  '        await waitForFileRelease(uninstallerPath);',
  '        await packager.signIf(uninstallerPath);',
].join('\n');

const helperMarker = 'async function ensureNotBusy(outFile) {';
const helper = [
  'async function waitForFileRelease(file) {',
  '  for (let i = 0; i < 30; i++) {',
  '    try {',
  '      const fd = fs.openSync(file, "r+");',
  '      fs.closeSync(fd);',
  '      return;',
  '    } catch (e) {',
  '      if (i === 0) console.log("waitForFileRelease waiting for", file, e && e.code);',
  '      await new Promise(r => setTimeout(r, 1000));',
  '    }',
  '  }',
  '  throw new Error("Timed out waiting for " + file + " to be released");',
  '}',
  helperMarker,
].join('\n');

if (!source.includes(execTail) || !source.includes(helperMarker)) {
  console.warn('[patch-nsis] NsisTarget.js layout changed; patch skipped (check build if NSIS fails)');
  process.exit(0);
}

source = source.replace(execTail, waitCall).replace(helperMarker, helper);
fs.writeFileSync(target, source, 'utf8');
console.log('[patch-nsis] applied NSIS uninstaller release wait');
