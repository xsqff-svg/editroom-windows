import { MediaAsset } from '../src/shared/types';
import { FFmpegPaths, extractContactSheetBase64, resolveFFmpeg } from './ffmpeg';

/**
 * Visual content tagging ("what is in this clip?").
 *
 * Uses any OpenAI-compatible vision endpoint (default: local llama-server with Qwen3.5-9B + mmproj,
 * http://127.0.0.1:8080/v1). One contact-sheet JPEG (up to `frames` tiles) per asset -> one chat call.
 */

export interface VisionConfig {
  baseUrl: string;
  model?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  frames?: number;
}

export const VISION_TAG_PROMPT =
  '你是视频素材检索用的打标助手。图片是从一段素材里均匀抽出的接触表（多帧拼图）。\n' +
  '请描述画面里**看得见**的内容：人物（数量/性别/年龄感/服饰/动作）、物体、场景/环境、时间/天气、' +
  '光线与色调、景别/镜头感、情绪氛围。\n' +
  '要求：\n' +
  '1) 输出 15-30 个关键词，中英双语都给（如：红裙, red dress, 街道, street, 夜景, night）；\n' +
  '2) 只输出关键词本身，用英文逗号分隔，不要序号、不要解释、不要句子；\n' +
  '3) 看不到人脸或画面是纯色/图案/测试信号，就直说存在的视觉元素（如 彩条, color bars, 纯色, solid color, 蓝紫渐变, gradient）。';

/** Parse a model reply into a clean keyword list (tolerant of numbering / quotes / JSON arrays). */
export function parseContentTags(text: string, max = 30): string[] {
  if (!text) return [];
  let raw = text.trim();

  // Some models wrap the answer in a JSON array or object.
  const jsonMatch = raw.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const arr = JSON.parse(jsonMatch[0]);
      if (Array.isArray(arr)) {
        raw = arr.map((x) => String(x)).join(',');
      }
    } catch {
      // treat as plain text
    }
  }

  const parts = raw
    .replace(/[\r\n]+/g, ',')
    .replace(/^[\s>*#-]+/gm, '')
    .split(/[,，、;；|/]+/)
    .map((s) =>
      s
        .replace(/^\s*\d+\s*[.、)]\s*/, '')
        .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
        .trim()
    )
    .filter((s) => s.length >= 2 && s.length <= 48);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of parts) {
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function trimSlash(u: string): string {
  return u.replace(/\/+$/, '');
}

/** Ask the endpoint which model to use (first entry of GET /models). */
export async function detectVisionModel(baseUrl: string, apiKey?: string, extra?: Record<string, string>): Promise<string | null> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const res = await fetch(`${trimSlash(baseUrl)}/models`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const list = json?.data ?? json?.models ?? [];
    const first = Array.isArray(list) ? list[0] : undefined;
    return first?.id || first?.name || null;
  } catch {
    return null;
  }
}

function chatText(payload: any): string {
  const msg = payload?.choices?.[0]?.message;
  if (!msg) return '';
  const content = msg.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p: any) => (typeof p === 'string' ? p : p?.text ?? '')).join('\n');
  }
  return '';
}

/**
 * Tag one asset: extract a contact sheet with FFmpeg, send it to the vision endpoint,
 * and return clean keywords. Throws with a readable message when nothing is reachable.
 */
export async function tagAssetContents(
  asset: MediaAsset,
  cfg: VisionConfig,
  paths: FFmpegPaths = resolveFFmpeg()
): Promise<string[]> {
  if (asset.kind === 'audio') throw new Error(`${asset.name} is audio only; content tagging needs video or image.`);

  const baseUrl = trimSlash(cfg.baseUrl || 'http://127.0.0.1:8080/v1');
  const frames = Math.min(8, Math.max(1, cfg.frames ?? 4));

  let sheet: { base64: string; mimeType: string; times: number[] };
  try {
    sheet = await extractContactSheetBase64(asset, frames, undefined, paths);
  } catch (e: any) {
    throw new Error(`Failed to build contact sheet for ${asset.name}: ${e?.message || e}`);
  }
  if (!sheet.base64) throw new Error(`Empty contact sheet for ${asset.name}.`);

  const model = (cfg.model || '').trim() || (await detectVisionModel(baseUrl, cfg.apiKey, cfg.headers));
  if (!model) {
    throw new Error(`Vision endpoint not reachable at ${baseUrl} (start llama-server or set Settings › vision URL).`);
  }

  const body = {
    model,
    temperature: 0.1,
    max_tokens: 500,
    stream: false,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: VISION_TAG_PROMPT },
          { type: 'image_url', image_url: { url: `data:${sheet.mimeType};base64,${sheet.base64}` } },
        ],
      },
    ],
  };

  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(cfg.headers || {}) };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
  } catch (e: any) {
    throw new Error(`Vision request failed (${baseUrl}): ${e?.message || e}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Vision endpoint returned HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  const json: any = await res.json();
  const tags = parseContentTags(chatText(json));
  if (tags.length === 0) {
    throw new Error(`Vision model ${model} returned no usable keywords for ${asset.name}.`);
  }
  return tags;
}
