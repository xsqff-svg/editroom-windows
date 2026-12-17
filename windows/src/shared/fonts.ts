export interface CustomFontEntry {
  family: string;
  file: string;
  name: string;
}

export interface FontCatalog {
  system: string[];
  custom: CustomFontEntry[];
}

const FALLBACK_SYSTEM = [
  'Segoe UI',
  'Microsoft YaHei',
  'SimSun',
  'SimHei',
  'KaiTi',
  'FangSong',
  'DengXian',
  'Arial',
  'Times New Roman',
  'Georgia',
  'Calibri',
  'Verdana',
];

let catalogPromise: Promise<FontCatalog> | null = null;
const loadPromises = new Map<string, Promise<void>>();

export function invalidateFontCatalog(): void {
  catalogPromise = null;
}

export async function getFontCatalog(force = false): Promise<FontCatalog> {
  if (!force && catalogPromise) return catalogPromise;
  const api = typeof window !== 'undefined' ? (window as any).editroom : undefined;
  catalogPromise = (async () => {
    if (!api?.listFonts) return { system: FALLBACK_SYSTEM, custom: [] };
    try {
      const cat = await api.listFonts();
      return {
        system: cat.system?.length ? cat.system : FALLBACK_SYSTEM,
        custom: cat.custom || [],
      };
    } catch {
      return { system: FALLBACK_SYSTEM, custom: [] };
    }
  })();
  return catalogPromise;
}

/** Loads an imported .ttf/.otf into the document so both the 2D canvas preview and DOM can render it. */
export function loadCustomFont(family: string, file: string): Promise<void> {
  const existing = loadPromises.get(family);
  if (existing) return existing;
  const p = (async () => {
    const api = typeof window !== 'undefined' ? (window as any).editroom : undefined;
    if (!api?.readFontFile) return;
    try {
      // Skip only if this exact family is already registered in document.fonts.
      // NOTE: document.fonts.check() returns true for unknown families (fallback), so it must not be used here.
      const already = Array.from(document.fonts).some(
        (f) => f.family.replace(/^["']|["']$/g, '') === family
      );
      if (already) return;
      const bytes = await api.readFontFile(file);
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as ArrayBufferLike);
      const buffer = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
      const face = new FontFace(family, buffer);
      await face.load();
      document.fonts.add(face);
    } catch (err) {
      console.warn('[fonts] failed to load custom font', family, err);
      loadPromises.delete(family);
    }
  })();
  loadPromises.set(family, p);
  return p;
}

export async function loadAllCustomFonts(): Promise<FontCatalog> {
  const cat = await getFontCatalog();
  await Promise.all(cat.custom.map((f) => loadCustomFont(f.family, f.file)));
  return cat;
}

/** Ensures a font family referenced by a title is ready before rendering/exporting. */
export async function ensureFontFamilyLoaded(family: string | undefined): Promise<void> {
  const name = (family || '').trim();
  if (!name) return;
  const cat = await getFontCatalog();
  const hit = cat.custom.find((f) => f.family === name);
  if (hit) await loadCustomFont(hit.family, hit.file);
}
