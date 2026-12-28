import { TimeStyle } from './types';

export interface ShortcutDef {
  id: string;
  label: string;
  defaultKey: string;
  category: 'Playback' | 'Tools' | 'Edit' | 'Timeline' | 'File';
}

export const DEFAULT_SHORTCUTS: ShortcutDef[] = [
  { id: 'playPause', label: 'Play / Pause', defaultKey: 'Space', category: 'Playback' },
  { id: 'shuttleBack', label: 'Shuttle Back (J)', defaultKey: 'J', category: 'Playback' },
  { id: 'shuttleStop', label: 'Shuttle Pause (K)', defaultKey: 'K', category: 'Playback' },
  { id: 'shuttleForward', label: 'Shuttle Forward (L)', defaultKey: 'L', category: 'Playback' },
  { id: 'stepBack', label: 'Previous Frame', defaultKey: 'ArrowLeft', category: 'Playback' },
  { id: 'stepForward', label: 'Next Frame', defaultKey: 'ArrowRight', category: 'Playback' },
  { id: 'jumpBack', label: 'Jump Back 1s', defaultKey: 'Shift+ArrowLeft', category: 'Playback' },
  { id: 'jumpForward', label: 'Jump Forward 1s', defaultKey: 'Shift+ArrowRight', category: 'Playback' },
  { id: 'loop', label: 'Loop Playback', defaultKey: 'Shift+L', category: 'Playback' },
  { id: 'goToStart', label: 'Go to Start', defaultKey: 'Home', category: 'Playback' },
  { id: 'goToEnd', label: 'Go to End', defaultKey: 'End', category: 'Playback' },
  { id: 'selectTool', label: 'Select Tool', defaultKey: 'V', category: 'Tools' },
  { id: 'bladeTool', label: 'Blade / Cut Tool', defaultKey: 'C', category: 'Tools' },
  { id: 'split', label: 'Split at Playhead', defaultKey: 'Ctrl+K', category: 'Edit' },
  { id: 'addDissolve', label: 'Add Dissolve Transition', defaultKey: 'Ctrl+D', category: 'Edit' },
  { id: 'detachAudio', label: 'Detach Audio', defaultKey: 'Ctrl+Shift+L', category: 'Edit' },
  { id: 'duplicate', label: 'Duplicate Clip', defaultKey: 'Ctrl+Shift+D', category: 'Edit' },
  { id: 'freezeFrame', label: 'Freeze Frame', defaultKey: 'Alt+F', category: 'Edit' },
  { id: 'reverse', label: 'Reverse Clip', defaultKey: 'Alt+R', category: 'Edit' },
  { id: 'copyGrade', label: 'Copy Color Grade', defaultKey: 'Ctrl+Shift+C', category: 'Edit' },
  { id: 'pasteGrade', label: 'Paste Color Grade', defaultKey: 'Ctrl+Shift+V', category: 'Edit' },
  { id: 'delete', label: 'Delete Selected', defaultKey: 'Delete', category: 'Edit' },
  { id: 'rippleDelete', label: 'Ripple Delete', defaultKey: 'Shift+Delete', category: 'Edit' },
  { id: 'addText', label: 'Add Title', defaultKey: 'Ctrl+T', category: 'Edit' },
  { id: 'addMarker', label: 'Add Marker', defaultKey: 'M', category: 'Timeline' },
  { id: 'setIn', label: 'Set In Point', defaultKey: 'I', category: 'Timeline' },
  { id: 'setOut', label: 'Set Out Point', defaultKey: 'O', category: 'Timeline' },
  { id: 'clearInOut', label: 'Clear In / Out', defaultKey: 'Shift+X', category: 'Timeline' },
  { id: 'snapping', label: 'Toggle Snapping', defaultKey: 'S', category: 'Timeline' },
  { id: 'zoomIn', label: 'Zoom In', defaultKey: 'Ctrl+=', category: 'Timeline' },
  { id: 'zoomOut', label: 'Zoom Out', defaultKey: 'Ctrl+-', category: 'Timeline' },
  { id: 'zoomToFit', label: 'Zoom to Fit', defaultKey: 'Ctrl+0', category: 'Timeline' },
  { id: 'undo', label: 'Undo', defaultKey: 'Ctrl+Z', category: 'File' },
  { id: 'redo', label: 'Redo', defaultKey: 'Ctrl+Y', category: 'File' },
  { id: 'save', label: 'Save Project', defaultKey: 'Ctrl+S', category: 'File' },
  { id: 'export', label: 'Export Video', defaultKey: 'Ctrl+E', category: 'File' },
];

export function eventToCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  let key = e.key;
  if (key === ' ') key = 'Space';
  else if (key === 'Backspace') key = 'Delete';
  else if (key.length === 1) key = key.toUpperCase();
  if (key === '+') key = '=';

  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return '';
  parts.push(key);
  return parts.join('+');
}

export function formatTimecode(t: number, fps: number, style: TimeStyle = 'timecode'): string {
  const safe = Math.max(0, t);
  if (style === 'simple') {
    const cs = Math.round(safe * 100);
    const c = cs % 100;
    const secs = Math.floor(cs / 100);
    const s = secs % 60;
    const m = Math.floor(secs / 60) % 60;
    const h = Math.floor(secs / 3600);
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}.${pad(c)}` : `${m}:${pad(s)}.${pad(c)}`;
  }
  const f = Math.max(1, Math.round(fps || 30));
  const total = Math.round(safe * (fps || 30));
  const frames = total % f;
  const secs = Math.floor(total / f);
  const s = secs % 60;
  const m = Math.floor(secs / 60) % 60;
  const h = Math.floor(secs / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(frames)}`;
}

export function parseTimecode(raw: string, fps: number): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^\d+(:\d{1,2}){0,2}(\.\d+)$/.test(text)) {
    const parts = text.split(':').map(Number);
    return parts.reduce((acc, v) => acc * 60 + v, 0);
  }
  const safeFps = fps > 0 ? fps : 30;
  const f = Math.max(1, Math.round(safeFps));
  if (/[:;.]/.test(text)) {
    const comps = text.split(/[:;.]/).map((s) => parseInt(s, 10));
    if (comps.some((n) => !Number.isFinite(n) || n < 0) || comps.length > 4) return null;
    const rev = [...comps.reverse(), 0, 0, 0, 0];
    const frames = ((rev[3] * 60 + rev[2]) * 60 + rev[1]) * f + rev[0];
    return frames / safeFps;
  }
  if (/^\d+(\.\d+)?$/.test(text)) {
    return parseFloat(text);
  }
  return null;
}
