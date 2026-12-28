import React, { useEffect, useRef, useState } from 'react';
import { Captions, ClipboardPaste, Copy, Eye, EyeOff, RotateCcw, Scissors, Snowflake, Trash2, Undo2, Upload } from 'lucide-react';
import { InspectorSectionName, useEditorStore } from '../store/editorStore';
import { BUILT_IN_LOOKS } from '../shared/colorMath';
import {
  BLEND_MODE_GROUPS,
  BlendMode,
  ColorGrade,
  DEFAULT_BLEND,
  DEFAULT_GRAIN,
  EQ_PRESETS,
  FadeCurve,
  TransitionKind,
  blendIsActive,
  createDefaultColorGrade,
  formatDB,
  grainIsActive,
} from '../shared/types';
import { ColorWheel } from './ColorWheel';
import { I18nKey, useI18n } from '../shared/i18n';
import { FontCatalog, ensureFontFamilyLoaded, getFontCatalog, invalidateFontCatalog, loadCustomFont } from '../shared/fonts';
import { clampRecordingIndex } from '../shared/recordings';

const Section: React.FC<{ title: string; right?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  right,
  children,
}) => (
  <div className="er-section" style={{ borderBottom: '1px solid var(--er-stroke)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--er-text-dim)', letterSpacing: 0.4 }}>
        {title}
      </span>
      {right}
    </div>
    {children}
  </div>
);

const SectionActions: React.FC<{
  section: InspectorSectionName;
  onRemove?: () => void;
  canRemove?: boolean;
  copyTitle?: string;
}> = ({ section, onRemove, canRemove = true, copyTitle }) => {
  const { t } = useI18n();
  const copiedSection = useEditorStore((s) => s.copiedSection);
  const hasSelection = useEditorStore((s) => s.selectedClipIds.length > 0);
  const copySection = useEditorStore((s) => s.copySection);
  const pasteSection = useEditorStore((s) => s.pasteSection);
  return (
    <div className="er-sec-actions" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          copySection(section);
        }}
        title={t('ins.copySection')}
        style={{ color: 'var(--er-text-dim)', padding: 2 }}
      >
        <Copy size={12} />
      </button>
      {copiedSection && hasSelection && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            pasteSection();
          }}
          title={`${t('ins.pasteSection')} (${copiedSection.section})`}
          style={{ color: 'var(--er-text-dim)', padding: 2 }}
        >
          <ClipboardPaste size={12} />
        </button>
      )}
      {onRemove && canRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title={t('ins.removeSection')}
          style={{ color: 'var(--er-text-dim)', padding: 2 }}
        >
          <Trash2 size={12} />
        </button>
      )}
    </div>
  );
};

const BLEND_LABELS: Record<BlendMode, string> = {
  normal: '正常 Normal',
  darken: '变暗 Darken',
  multiply: '正片叠底 Multiply',
  color_burn: '颜色加深 Color Burn',
  linear_burn: '线性加深 Linear Burn',
  lighten: '变亮 Lighten',
  screen: '滤色 Screen',
  color_dodge: '颜色减淡 Color Dodge',
  add: '相加 Add',
  overlay: '叠加 Overlay',
  soft_light: '柔光 Soft Light',
  hard_light: '强光 Hard Light',
  difference: '差值 Difference',
  exclusion: '排除 Exclusion',
  hue: '色相 Hue',
  saturation: '饱和度 Saturation',
  color: '颜色 Color',
  luminosity: '明度 Luminosity',
};

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display?: string;
  resetTip?: string;
  onChange: (v: number) => void;
  onReset?: () => void;
}> = ({ label, value, min, max, step = 1, display, resetTip, onChange, onReset }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
    <span
      onDoubleClick={onReset}
      style={{ width: 74, fontSize: 11, color: 'var(--er-text-dim)', flexShrink: 0, cursor: onReset ? 'pointer' : 'default' }}
      title={onReset ? resetTip : undefined}
    >
      {label}
    </span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onDoubleClick={onReset}
      className="er-range"
      style={{ flex: 1, minWidth: 0 }}
    />
    <span style={{ width: 42, textAlign: 'right', fontSize: 10.5, fontFamily: 'Consolas, monospace', color: 'var(--er-text-dim)' }}>
      {display ?? (Number.isInteger(step) ? value : value.toFixed(2))}
    </span>
  </div>
);

function rgbaToHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function hexToRgba(hex: string) {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2) || 'ff', 16) / 255,
    g: parseInt(clean.slice(2, 4) || 'ff', 16) / 255,
    b: parseInt(clean.slice(4, 6) || 'ff', 16) / 255,
    a: 1,
  };
}

export const InspectorView: React.FC = () => {
  const { t } = useI18n();
  const project = useEditorStore((s) => s.activeProject());
  const selectedIds = useEditorStore((s) => s.selectedClipIds);
  const copiedGrade = useEditorStore((s) => s.copiedGrade);
  const copiedSection = useEditorStore((s) => s.copiedSection);
  const setGrain = useEditorStore((s) => s.setGrain);
  const setBlend = useEditorStore((s) => s.setBlend);
  const previewBlend = useEditorStore((s) => s.previewBlend);
  const copySection = useEditorStore((s) => s.copySection);
  const pasteSection = useEditorStore((s) => s.pasteSection);
  const removeSection = useEditorStore((s) => s.removeSection);
  const reverseSelected = useEditorStore((s) => s.reverseSelected);

  const setSequence = useEditorStore((s) => s.setSequence);
  const setTransform = useEditorStore((s) => s.setTransform);
  const setSpeed = useEditorStore((s) => s.setSpeed);
  const setSpeedRamp = useEditorStore((s) => s.setSpeedRamp);
  const toggleFreeze = useEditorStore((s) => s.toggleFreeze);
  const toggleReverse = useEditorStore((s) => s.toggleReverse);
  const setGrade = useEditorStore((s) => s.setGrade);
  const copyGrade = useEditorStore((s) => s.copyGrade);
  const pasteGrade = useEditorStore((s) => s.pasteGrade);
  const setAudio = useEditorStore((s) => s.setAudio);
  const setClipsRecording = useEditorStore((s) => s.setClipsRecording);
  const setEq = useEditorStore((s) => s.setEq);
  const detachAudio = useEditorStore((s) => s.detachAudio);
  const setTransition = useEditorStore((s) => s.setTransition);
  const setTitleStyle = useEditorStore((s) => s.setTitleStyle);
  const setSolidColor = useEditorStore((s) => s.setSolidColor);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const updateCaptionStyle = useEditorStore((s) => s.updateCaptionStyle);
  const clearCaptions = useEditorStore((s) => s.clearCaptions);
  const importTranscriptCues = useEditorStore((s) => s.importTranscriptCues);

  const clip = project.clips.find((c) => c.id === selectedIds[0]);
  const audioAsset = clip?.kind === 'audio' && clip.assetID ? project.assets.find((a) => a.id === clip.assetID) : undefined;
  const recordings = audioAsset?.audioRecordings ?? [];
  const recordingIndex = clampRecordingIndex(audioAsset, clip?.recording);
  const recordingsHaveUniqueTitles =
    recordings.length > 0 &&
    recordings.every((r) => Boolean(r.title)) &&
    new Set(recordings.map((r) => r.title)).size === recordings.length;

  const [fontCatalog, setFontCatalog] = useState<FontCatalog | null>(null);
  const [fontMsg, setFontMsg] = useState<string | null>(null);
  const [blendOpen, setBlendOpen] = useState(false);
  const [blendHover, setBlendHover] = useState<BlendMode | null>(null);
  const blendBeforeHover = useRef<typeof clip extends undefined ? never : any>(null);

  useEffect(() => {
    if (clip?.kind !== 'text' && project.captions.length === 0) return;
    let alive = true;
    getFontCatalog(true)
      .then((cat) => {
        if (!alive) return;
        setFontCatalog(cat);
        cat.custom.forEach((f) => {
          void loadCustomFont(f.family, f.file);
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [clip?.kind, project.captions.length]);

  const handleImportFont = async () => {
    if (!clip || clip.kind !== 'text') return;
    try {
      const f = await window.editroom?.importFont();
      if (!f) return;
      invalidateFontCatalog();
      const cat = await getFontCatalog(true);
      setFontCatalog(cat);
      await loadCustomFont(f.family, f.file);
      setTitleStyle(clip.id, { fontName: f.family });
      setFontMsg(`${f.family} · ${f.name}`);
    } catch (e: any) {
      setFontMsg(e?.message || 'Font import failed');
    }
  };

  const handleImportSubtitle = async () => {
    const file = await window.editroom?.openSubtitleDialog();
    if (!file) return;
    const tr = await window.editroom?.parseSubtitlesText(file.content);
    if (tr) importTranscriptCues(tr);
  };

  const textOutline =
    clip?.kind === 'text'
      ? clip.text.outline ?? { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, width: 6 }
      : { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, width: 6 };
  const textShadow =
    clip?.kind === 'text'
      ? clip.text.shadow ?? { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.6, blur: 14, distance: 5 }
      : { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.6, blur: 14, distance: 5 };

  if (!clip) {
    return (
      <div
        style={{
          width: 288,
          background: 'var(--er-panel)',
          borderLeft: '1px solid var(--er-stroke)',
          overflowY: 'auto',
          flexShrink: 0,
        }}
      >
        <Section title={t('ins.sequence')}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              { label: t('ins.preset.16_9'), w: 1920, h: 1080 },
              { label: t('ins.preset.9_16'), w: 1080, h: 1920 },
              { label: t('ins.preset.1_1'), w: 1080, h: 1080 },
              { label: t('ins.preset.4k'), w: 3840, h: 2160 },
            ].map((p) => (
              <button
                key={p.label}
                className="er-pill"
                style={{
                  fontSize: 10.5,
                  borderColor: project.width === p.w && project.height === p.h ? 'var(--er-accent)' : 'var(--er-stroke)',
                }}
                onClick={() => setSequence({ width: p.w, height: p.h })}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.fps')}</span>
            <select
              value={project.fps}
              onChange={(e) => setSequence({ fps: Number(e.target.value) })}
              style={{
                background: 'var(--er-field)',
                border: '1px solid var(--er-stroke)',
                borderRadius: 5,
                padding: '3px 8px',
                fontSize: 11,
              }}
            >
              {[23.976, 24, 25, 29.97, 30, 50, 60].map((f) => (
                <option key={f} value={f} style={{ background: '#181818' }}>
                  {f} fps
                </option>
              ))}
            </select>
          </div>
        </Section>

        <Section
          title={t('ins.captions')}
          right={
            <button onClick={handleImportSubtitle} className="er-pill" style={{ height: 20, padding: '0 7px', fontSize: 10.5 }}>
              <Upload size={11} />
              {t('ins.importSrt')}
            </button>
          }
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="er-pill" style={{ flex: 1, justifyContent: 'center' }} onClick={() => generateCaptions()}>
              <Captions size={12} />
              {t('ins.buildCaptions')}
            </button>
            {project.captions.length > 0 && (
              <button className="er-pill" onClick={clearCaptions}>
                {t('ins.clear')}
              </button>
            )}
          </div>
          {project.captions.length > 0 && (
            <>
              <SliderRow
                label={t('ins.textSize')}
                value={project.captionStyle.size}
                min={28}
                max={140}
                onChange={(v) => updateCaptionStyle({ size: v })}
              />
              <SliderRow
                label={t('ins.yPos')}
                value={project.captionStyle.position}
                min={0.1}
                max={0.95}
                step={0.01}
                onChange={(v) => updateCaptionStyle({ position: v })}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={project.captionStyle.highlight}
                    onChange={(e) => updateCaptionStyle({ highlight: e.target.checked })}
                  />
                  {t('ins.wordHighlight')}
                </label>
                <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={!project.captionStyle.hidden}
                    onChange={(e) => updateCaptionStyle({ hidden: !e.target.checked })}
                  />
                  {t('ins.visible')}
                </label>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <select
                  value={project.captionStyle.fontName || ''}
                  onChange={(e) => {
                    const fam = e.target.value;
                    if (fam) void ensureFontFamilyLoaded(fam);
                    updateCaptionStyle({ fontName: fam || undefined });
                  }}
                  style={{ flex: 1, minWidth: 0, height: 24, background: 'var(--er-field)', color: 'var(--er-text)', border: '1px solid var(--er-stroke)', borderRadius: 6, fontSize: 11.5, padding: '0 6px' }}
                >
                  <option value="">Segoe UI</option>
                  {(fontCatalog?.system ?? []).map((f) => (
                    <option key={`cs-${f}`} value={f}>{f}</option>
                  ))}
                  {(fontCatalog?.custom ?? []).map((f) => (
                    <option key={`cc-${f.file}`} value={f.family}>{f.family}</option>
                  ))}
                </select>
              </div>
              <SliderRow
                label={t('ins.tracking')}
                value={project.captionStyle.tracking ?? 0}
                min={-50}
                max={100}
                step={1}
                display={`${project.captionStyle.tracking ?? 0}%`}
                onChange={(v) => updateCaptionStyle({ tracking: v })}
              />
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>对齐</span>
                {(['left', 'center', 'right'] as const).map((a) => (
                  <button
                    key={a}
                    className="er-pill"
                    onClick={() => updateCaptionStyle({ align: a })}
                    style={{ fontSize: 10.5, borderColor: (project.captionStyle.align ?? 'center') === a ? 'var(--er-accent)' : 'var(--er-stroke)' }}
                  >
                    {a === 'left' ? '左' : a === 'center' ? '中' : '右'}
                  </button>
                ))}
              </div>
              {(() => {
                const cs = project.captionStyle.shadow ?? { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.7, blur: 8, distance: 4, angle: 180 };
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" checked={cs.on} onChange={(e) => updateCaptionStyle({ shadow: { ...cs, on: e.target.checked } })} />
                      阴影
                    </label>
                    {cs.on && (
                      <>
                        <SliderRow label="阴影强度" value={cs.opacity} min={0} max={1} step={0.05} display={`${Math.round(cs.opacity * 100)}%`} onChange={(v) => updateCaptionStyle({ shadow: { ...cs, opacity: v } })} />
                        <SliderRow label="阴影模糊" value={cs.blur} min={0} max={60} step={1} onChange={(v) => updateCaptionStyle({ shadow: { ...cs, blur: v } })} />
                        <SliderRow label="阴影距离" value={cs.distance} min={0} max={40} step={1} onChange={(v) => updateCaptionStyle({ shadow: { ...cs, distance: v } })} />
                      </>
                    )}
                  </div>
                );
              })()}
              <div style={{ fontSize: 10.5, color: 'var(--er-text-faint)' }}>
                {project.captions.length} {t('ins.cuesActive')}
              </div>
            </>
          )}
        </Section>
      </div>
    );
  }

  const grade: ColorGrade = clip.grade ?? createDefaultColorGrade();
  const patchGrade = (patch: Partial<ColorGrade>) => setGrade([clip.id], { ...grade, ...patch });

  const handleLoadCube = async () => {
    const p = await window.editroom?.openLutDialog();
    if (p) patchGrade({ look: p });
  };

  const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid';
  const resetTip = t('ins.dblReset');

  return (
    <div
      style={{
        width: 288,
        background: 'var(--er-panel)',
        borderLeft: '1px solid var(--er-stroke)',
        overflowY: 'auto',
        flexShrink: 0,
      }}
    >
      {clip.kind === 'text' && (
        <Section
          title={t('ins.title')}
          right={
            <SectionActions
              section="titleStyle"
              onRemove={() => removeSection(selectedIds, 'titleStyle')}
              canRemove={Boolean(clip.text.outline?.on || clip.text.shadow?.on || clip.text.italic || clip.text.tracking)}
            />
          }
        >
          <textarea
            key={clip.id}
            value={project.clips.find((c) => c.id === clip.id)?.text.string ?? ''}
            onChange={(e) => setTitleStyle(clip.id, { string: e.target.value })}
            rows={3}
            style={{
              width: '100%',
              background: 'var(--er-field)',
              border: '1px solid var(--er-stroke)',
              borderRadius: 6,
              padding: 6,
              fontSize: 12,
              resize: 'vertical',
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <select
              value={clip.text.fontName || 'Segoe UI'}
              onChange={(e) => {
                const fam = e.target.value;
                void ensureFontFamilyLoaded(fam);
                setTitleStyle(clip.id, { fontName: fam });
              }}
              title={t('ins.font')}
              style={{
                flex: 1,
                minWidth: 0,
                height: 24,
                background: 'var(--er-field)',
                color: 'var(--er-text)',
                border: '1px solid var(--er-stroke)',
                borderRadius: 6,
                fontSize: 11.5,
                padding: '0 6px',
              }}
            >
              {(() => {
                const cur = clip.text.fontName || 'Segoe UI';
                const sys = fontCatalog?.system ?? [];
                const cus = fontCatalog?.custom ?? [];
                const known = sys.includes(cur) || cus.some((f) => f.family === cur);
                return (
                  <>
                    {!known && <option value={cur}>{cur}</option>}
                    <optgroup label={t('ins.systemFonts')}>
                      {sys.map((f) => (
                        <option key={`sys-${f}`} value={f}>
                          {f}
                        </option>
                      ))}
                    </optgroup>
                    {cus.length > 0 && (
                      <optgroup label={t('ins.customFonts')}>
                        {cus.map((f) => (
                          <option key={`cus-${f.file}`} value={f.family}>
                            {f.family}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                );
              })()}
            </select>
            <button
              onClick={handleImportFont}
              className="er-pill"
              style={{ height: 24, padding: '0 8px', fontSize: 10.5, flexShrink: 0 }}
            >
              {t('ins.importFont')}
            </button>
          </div>
          {fontMsg && (
            <div style={{ fontSize: 10, color: 'var(--er-text-dim)', wordBreak: 'break-all' }}>{fontMsg}</div>
          )}
          <SliderRow label={t('ins.size')} value={clip.text.size} min={20} max={260} onChange={(v) => setTitleStyle(clip.id, { size: v })} />
          <SliderRow
            label={t('ins.tracking')}
            value={clip.text.tracking ?? 0}
            min={-20}
            max={100}
            step={1}
            display={`${clip.text.tracking ?? 0}%`}
            onChange={(v) => setTitleStyle(clip.id, { tracking: v })}
            onReset={() => setTitleStyle(clip.id, { tracking: undefined })}
          />
          <SliderRow label={t('ins.xPos')} value={clip.text.x} min={0} max={1} step={0.01} onChange={(v) => setTitleStyle(clip.id, { x: v })} />
          <SliderRow label={t('ins.yPos')} value={clip.text.y} min={0} max={1} step={0.01} onChange={(v) => setTitleStyle(clip.id, { y: v })} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={clip.text.bold}
                  onChange={(e) => setTitleStyle(clip.id, { bold: e.target.checked })}
                />
                {t('ins.bold')}
              </label>
              <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={Boolean(clip.text.italic)}
                  onChange={(e) => setTitleStyle(clip.id, { italic: e.target.checked })}
                />
                {t('ins.italic')}
              </label>
            </div>
            <input
              type="color"
              value={rgbaToHex(clip.text.color.r, clip.text.color.g, clip.text.color.b)}
              onChange={(e) => setTitleStyle(clip.id, { color: hexToRgba(e.target.value) })}
              style={{ width: 28, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={textOutline.on}
                  onChange={(e) => setTitleStyle(clip.id, { outline: { ...textOutline, on: e.target.checked } })}
                />
                {t('ins.outline')}
              </label>
              <input
                type="color"
                value={rgbaToHex(textOutline.color.r, textOutline.color.g, textOutline.color.b)}
                onChange={(e) =>
                  setTitleStyle(clip.id, { outline: { ...textOutline, color: hexToRgba(e.target.value), on: true } })
                }
                style={{ width: 28, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }}
              />
            </div>
            {textOutline.on && (
              <SliderRow
                label={t('ins.outlineWidth')}
                value={textOutline.width}
                min={1}
                max={24}
                step={0.5}
                onChange={(v) => setTitleStyle(clip.id, { outline: { ...textOutline, width: v } })}
              />
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={textShadow.on}
                  onChange={(e) => setTitleStyle(clip.id, { shadow: { ...textShadow, on: e.target.checked } })}
                />
                {t('ins.shadow')}
              </label>
              <input
                type="color"
                value={rgbaToHex(textShadow.color.r, textShadow.color.g, textShadow.color.b)}
                onChange={(e) =>
                  setTitleStyle(clip.id, { shadow: { ...textShadow, color: hexToRgba(e.target.value), on: true } })
                }
                style={{ width: 28, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }}
              />
            </div>
            {textShadow.on && (
              <>
                <SliderRow
                  label={t('ins.shadowOpacity')}
                  value={textShadow.opacity}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round(textShadow.opacity * 100)}%`}
                  onChange={(v) => setTitleStyle(clip.id, { shadow: { ...textShadow, opacity: v } })}
                />
                <SliderRow
                  label={t('ins.shadowBlur')}
                  value={textShadow.blur}
                  min={0}
                  max={60}
                  step={1}
                  onChange={(v) => setTitleStyle(clip.id, { shadow: { ...textShadow, blur: v } })}
                />
                <SliderRow
                  label={t('ins.shadowDistance')}
                  value={textShadow.distance}
                  min={0}
                  max={40}
                  step={1}
                  onChange={(v) => setTitleStyle(clip.id, { shadow: { ...textShadow, distance: v } })}
                />
                <SliderRow
                  label={t('ins.shadowAngle')}
                  value={textShadow.angle ?? 180}
                  min={0}
                  max={360}
                  step={1}
                  display={`${Math.round(textShadow.angle ?? 180)}°`}
                  onChange={(v) => setTitleStyle(clip.id, { shadow: { ...textShadow, angle: v } })}
                  onReset={() => setTitleStyle(clip.id, { shadow: { ...textShadow, angle: 180 } })}
                />
              </>
            )}
          </div>
        </Section>
      )}

      {clip.kind === 'solid' && (
        <Section title={t('ins.solidColor')}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.fillColor')}</span>
            <input
              type="color"
              value={rgbaToHex(clip.color.r, clip.color.g, clip.color.b)}
              onChange={(e) => setSolidColor(clip.id, hexToRgba(e.target.value))}
              style={{ width: 40, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }}
            />
          </div>
        </Section>
      )}

      {isVisual && (
        <Section
          title={t('ins.transform')}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <SectionActions
                section="transform"
                onRemove={() => setTransform(clip.id, undefined)}
                canRemove={Boolean(clip.transform)}
              />
              <button onClick={() => setTransform(clip.id, undefined)} title={t('ins.resetTransform')} style={{ color: 'var(--er-text-dim)' }}>
                <RotateCcw size={12} />
              </button>
            </div>
          }
        >
          <SliderRow
            label={t('ins.scale')}
            value={clip.transform?.scale ?? 1}
            min={0.1}
            max={4}
            step={0.01}
            resetTip={resetTip}
            display={`${Math.round((clip.transform?.scale ?? 1) * 100)}%`}
            onChange={(v) => setTransform(clip.id, { scale: v, x: clip.transform?.x ?? 0, y: clip.transform?.y ?? 0 })}
            onReset={() => setTransform(clip.id, { scale: 1, x: clip.transform?.x ?? 0, y: clip.transform?.y ?? 0 })}
          />
          <SliderRow
            label={t('ins.xOffset')}
            value={clip.transform?.x ?? 0}
            min={-1}
            max={1}
            step={0.01}
            resetTip={resetTip}
            onChange={(v) => setTransform(clip.id, { scale: clip.transform?.scale ?? 1, x: v, y: clip.transform?.y ?? 0 })}
            onReset={() => setTransform(clip.id, { scale: clip.transform?.scale ?? 1, x: 0, y: clip.transform?.y ?? 0 })}
          />
          <SliderRow
            label={t('ins.yOffset')}
            value={clip.transform?.y ?? 0}
            min={-1}
            max={1}
            step={0.01}
            resetTip={resetTip}
            onChange={(v) => setTransform(clip.id, { scale: clip.transform?.scale ?? 1, x: clip.transform?.x ?? 0, y: v })}
            onReset={() => setTransform(clip.id, { scale: clip.transform?.scale ?? 1, x: clip.transform?.x ?? 0, y: 0 })}
          />
        </Section>
      )}

      {(clip.kind === 'video' || clip.kind === 'audio') && (
        <Section
          title={t('ins.speedTitle')}
          right={
            <SectionActions
              section="speed"
              onRemove={() => {
                setSpeed(clip.id, 1);
                if (clip.ramp) setSpeedRamp(clip.id, { remove: true });
              }}
              canRemove={clip.speed !== 1 || Boolean(clip.ramp)}
            />
          }
        >
          <SliderRow
            label={t('ins.speed')}
            value={clip.speed}
            min={0.1}
            max={8}
            step={0.05}
            resetTip={resetTip}
            display={`${clip.speed.toFixed(2)}×`}
            onChange={(v) => setSpeed(clip.id, v)}
            onReset={() => setSpeed(clip.id, 1)}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {clip.kind === 'video' && (
              <button
                onClick={() => toggleFreeze(clip.id)}
                className="er-pill"
                style={{ fontSize: 10.5, borderColor: clip.freeze ? 'var(--er-accent)' : 'var(--er-stroke)' }}
              >
                <Snowflake size={11} />
                {t('ins.freeze')}
              </button>
            )}
            <button
              onClick={() => toggleReverse(clip.id)}
              className="er-pill"
              style={{ fontSize: 10.5, borderColor: clip.reversed ? 'var(--er-accent)' : 'var(--er-stroke)' }}
            >
              <Undo2 size={11} />
              {t('ins.reverse')}
            </button>
            <button
              onClick={() =>
                clip.ramp
                  ? setSpeedRamp(clip.id, { remove: true })
                  : setSpeedRamp(clip.id, { speed: 0.35, around: 1.5, ease: 0.4 })
              }
              className="er-pill"
              style={{ fontSize: 10.5, borderColor: clip.ramp ? 'var(--er-accent)' : 'var(--er-stroke)' }}
            >
              {clip.ramp ? t('ins.clearRamp') : t('ins.slowMoRamp')}
            </button>
            {selectedIds.length > 1 && (
              <>
                <button onClick={() => reverseSelected(false)} className="er-pill" style={{ fontSize: 10.5 }}>
                  <Undo2 size={11} />
                  {t('ins.reverseSelected')} ({selectedIds.length})
                </button>
                <button onClick={() => reverseSelected(true)} className="er-pill" style={{ fontSize: 10.5 }}>
                  <Undo2 size={11} />
                  {t('ins.reverseGroup')}
                </button>
              </>
            )}
          </div>
        </Section>
      )}

      {(clip.kind === 'video' || clip.kind === 'image') && (
        <Section
          title={t('ins.colorGrade')}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                onClick={() => {
                  copyGrade();
                  copySection('grade');
                }}
                title={t('ins.copyGradeTip')}
                style={{ color: 'var(--er-text-dim)' }}
              >
                <Copy size={12} />
              </button>
              {(copiedGrade || copiedSection) && (
                <button
                  onClick={() => {
                    if (selectedIds.length <= 1) pasteGrade();
                    pasteSection();
                  }}
                  title={t('ins.pasteGradeTip')}
                  className="er-pill"
                  style={{ height: 18, padding: '0 6px', fontSize: 10 }}
                >
                  {t('ins.paste')}
                </button>
              )}
              <button
                onClick={() => patchGrade({ off: !grade.off })}
                title={grade.off ? t('ins.enableGradeTip') : t('ins.bypassGradeTip')}
                style={{ color: grade.off ? 'var(--er-text-faint)' : 'var(--er-text)' }}
              >
                {grade.off ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
              <button onClick={() => setGrade([clip.id], undefined)} title={t('ins.resetGradeTip')} style={{ color: 'var(--er-text-dim)' }}>
                <RotateCcw size={12} />
              </button>
            </div>
          }
        >
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <select
              value={grade.look ?? ''}
              onChange={(e) => patchGrade({ look: e.target.value || null })}
              style={{
                flex: 1,
                background: 'var(--er-field)',
                border: '1px solid var(--er-stroke)',
                borderRadius: 5,
                padding: '4px 6px',
                fontSize: 11,
              }}
            >
              <option value="" style={{ background: '#181818' }}>{t('ins.noLook')}</option>
              {BUILT_IN_LOOKS.map((l) => (
                <option key={l.name} value={l.name} style={{ background: '#181818' }}>
                  {t(`look.${l.name}` as I18nKey)}
                </option>
              ))}
              {grade.look && !BUILT_IN_LOOKS.some((l) => l.name === grade.look) && (
                <option value={grade.look} style={{ background: '#181818' }}>
                  LUT: {grade.look.split(/[\\/]/).pop()}
                </option>
              )}
            </select>
            <button onClick={handleLoadCube} className="er-pill" style={{ height: 24, padding: '0 8px', fontSize: 10.5 }}>
              .cube
            </button>
          </div>

          {grade.look && (
            <SliderRow
              label={t('ins.intensity')}
              value={grade.lookIntensity}
              min={0}
              max={1}
              step={0.01}
              resetTip={resetTip}
              display={`${Math.round(grade.lookIntensity * 100)}%`}
              onChange={(v) => patchGrade({ lookIntensity: v })}
              onReset={() => patchGrade({ lookIntensity: 1 })}
            />
          )}

          <SliderRow label={t('ins.exposure')} value={grade.exposure} min={-2} max={2} step={0.05} resetTip={resetTip} onChange={(v) => patchGrade({ exposure: v })} onReset={() => patchGrade({ exposure: 0 })} />
          <SliderRow label={t('ins.contrast')} value={grade.contrast} min={-50} max={50} resetTip={resetTip} onChange={(v) => patchGrade({ contrast: v })} onReset={() => patchGrade({ contrast: 0 })} />
          <SliderRow label={t('ins.saturation')} value={grade.saturation} min={-100} max={100} resetTip={resetTip} onChange={(v) => patchGrade({ saturation: v })} onReset={() => patchGrade({ saturation: 0 })} />
          <SliderRow label={t('ins.temp')} value={grade.temperature} min={-50} max={50} resetTip={resetTip} onChange={(v) => patchGrade({ temperature: v })} onReset={() => patchGrade({ temperature: 0 })} />
          <SliderRow label={t('ins.tint')} value={grade.tint} min={-50} max={50} resetTip={resetTip} onChange={(v) => patchGrade({ tint: v })} onReset={() => patchGrade({ tint: 0 })} />

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
            <ColorWheel
              label={t('ins.shadows')}
              value={grade.shadows}
              level={grade.shadowsLevel}
              onChange={(wp) => patchGrade({ shadows: wp })}
              onLevelChange={(l) => patchGrade({ shadowsLevel: l })}
            />
            <ColorWheel
              label={t('ins.midtones')}
              value={grade.midtones}
              level={grade.midtonesLevel}
              onChange={(wp) => patchGrade({ midtones: wp })}
              onLevelChange={(l) => patchGrade({ midtonesLevel: l })}
            />
            <ColorWheel
              label={t('ins.highlights')}
              value={grade.highlights}
              level={grade.highlightsLevel}
              onChange={(wp) => patchGrade({ highlights: wp })}
              onLevelChange={(l) => patchGrade({ highlightsLevel: l })}
            />
          </div>
        </Section>
      )}

      {isVisual && (
        <Section
          title={t('ins.grain')}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <SectionActions
                section="grain"
                onRemove={() => setGrain([clip.id], undefined)}
                canRemove={Boolean(clip.grain)}
              />
              {clip.grain && grainIsActive(clip.grain) && (
                <button
                  onClick={() => setGrain([clip.id], { ...clip.grain!, on: !clip.grain!.on })}
                  title={clip.grain.on ? 'Bypass Grain' : 'Enable Grain'}
                  style={{ color: clip.grain.on ? 'var(--er-text)' : 'var(--er-text-faint)' }}
                >
                  {clip.grain.on ? <Eye size={12} /> : <EyeOff size={12} />}
                </button>
              )}
            </div>
          }
        >
          {!clip.grain ? (
            <button
              onClick={() => setGrain([clip.id], { ...DEFAULT_GRAIN })}
              className="er-pill"
              style={{ fontSize: 10.5, alignSelf: 'flex-start' }}
            >
              + {t('ins.addGrain')}
            </button>
          ) : (
            <>
              <SliderRow
                label={t('ins.amount')}
                value={clip.grain.amount}
                min={0}
                max={100}
                step={1}
                resetTip={resetTip}
                onChange={(v) => setGrain([clip.id], { ...clip.grain!, amount: v, on: true })}
                onReset={() => setGrain([clip.id], { ...clip.grain!, amount: 45 })}
              />
              <SliderRow
                label={t('ins.grainSize')}
                value={clip.grain.size}
                min={0}
                max={100}
                step={1}
                resetTip={resetTip}
                onChange={(v) => setGrain([clip.id], { ...clip.grain!, size: v })}
                onReset={() => setGrain([clip.id], { ...clip.grain!, size: 30 })}
              />
              <SliderRow
                label={t('ins.roughness')}
                value={clip.grain.roughness}
                min={0}
                max={100}
                step={1}
                resetTip={resetTip}
                onChange={(v) => setGrain([clip.id], { ...clip.grain!, roughness: v })}
                onReset={() => setGrain([clip.id], { ...clip.grain!, roughness: 10 })}
              />
              <SliderRow
                label={t('ins.chroma')}
                value={clip.grain.chroma ?? 10}
                min={0}
                max={100}
                step={1}
                resetTip={resetTip}
                onChange={(v) => setGrain([clip.id], { ...clip.grain!, chroma: v })}
                onReset={() => setGrain([clip.id], { ...clip.grain!, chroma: 10 })}
              />
            </>
          )}
        </Section>
      )}

      {isVisual && (
        <Section
          title={t('ins.blend')}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <SectionActions
                section="blend"
                onRemove={() => setBlend([clip.id], undefined)}
                canRemove={Boolean(clip.blend)}
              />
              {clip.blend && (
                <button
                  onClick={() => setBlend([clip.id], { ...clip.blend!, on: !clip.blend!.on })}
                  title={clip.blend.on ? 'Bypass Blend' : 'Enable Blend'}
                  style={{ color: clip.blend.on ? 'var(--er-text)' : 'var(--er-text-faint)' }}
                >
                  {clip.blend.on ? <Eye size={12} /> : <EyeOff size={12} />}
                </button>
              )}
            </div>
          }
        >
          {!clip.blend ? (
            <button
              onClick={() => setBlend([clip.id], { ...DEFAULT_BLEND })}
              className="er-pill"
              style={{ fontSize: 10.5, alignSelf: 'flex-start' }}
            >
              + {t('ins.addBlend')}
            </button>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.blendMode')}</span>
                <div style={{ position: 'relative' }}>
                  <button
                    onClick={() => setBlendOpen((o) => !o)}
                    className="er-pill"
                    style={{ fontSize: 10.5, minWidth: 126, justifyContent: 'space-between' }}
                  >
                    {BLEND_LABELS[clip.blend.mode]}
                  </button>
                  {blendOpen && (
                    <>
                      <div
                        onClick={() => {
                          if (blendBeforeHover.current && clip.blend) {
                            previewBlend(clip.id, blendBeforeHover.current);
                            blendBeforeHover.current = null;
                          }
                          setBlendOpen(false);
                          setBlendHover(null);
                        }}
                        style={{ position: 'fixed', inset: 0, zIndex: 40 }}
                      />
                      <div
                        onMouseLeave={() => {
                          if (blendBeforeHover.current && clip.blend) {
                            previewBlend(clip.id, blendBeforeHover.current);
                            blendBeforeHover.current = null;
                          }
                          setBlendHover(null);
                        }}
                        style={{
                          position: 'absolute',
                          right: 0,
                          top: 28,
                          zIndex: 41,
                          background: 'var(--er-panel)',
                          border: '1px solid var(--er-stroke)',
                          borderRadius: 6,
                          padding: 4,
                          width: 190,
                          maxHeight: 320,
                          overflowY: 'auto',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                        }}
                      >
                        {BLEND_MODE_GROUPS.map((group, gi) => (
                          <React.Fragment key={gi}>
                            <div style={{ fontSize: 9.5, textTransform: 'uppercase', color: 'var(--er-text-faint)', padding: '4px 6px 2px' }}>
                              {gi === 0 ? 'Normal' : gi === 1 ? 'Darken' : gi === 2 ? 'Lighten' : gi === 3 ? 'Contrast' : gi === 4 ? 'Inversion' : 'Component'}
                            </div>
                            {group.map((mode) => (
                              <button
                                key={mode}
                                onMouseEnter={() => {
                                  if (!blendBeforeHover.current) blendBeforeHover.current = clip.blend ?? null;
                                  setBlendHover(mode);
                                  previewBlend(clip.id, { ...clip.blend!, mode, on: true });
                                }}
                                onClick={() => {
                                  blendBeforeHover.current = null;
                                  setBlend([clip.id], { ...clip.blend!, mode, on: true });
                                  setBlendHover(null);
                                  setBlendOpen(false);
                                }}
                                style={{
                                  display: 'block',
                                  width: '100%',
                                  textAlign: 'left',
                                  padding: '5px 8px',
                                  borderRadius: 4,
                                  fontSize: 11,
                                  background:
                                    (blendHover ?? clip.blend?.mode ?? 'normal') === mode ? 'var(--er-accent)' : 'transparent',
                                  color: (blendHover ?? clip.blend?.mode ?? 'normal') === mode ? '#111' : 'var(--er-text)',
                                }}
                              >
                                {BLEND_LABELS[mode]}
                              </button>
                            ))}
                          </React.Fragment>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
              <SliderRow
                label={t('ins.blendOpacity')}
                value={clip.blend.opacity}
                min={0}
                max={100}
                step={1}
                resetTip={resetTip}
                display={`${Math.round(clip.blend.opacity)}%`}
                onChange={(v) => setBlend([clip.id], { ...clip.blend!, opacity: v, on: true })}
                onReset={() => setBlend([clip.id], { ...clip.blend!, opacity: 100 })}
              />
            </>
          )}
        </Section>
      )}

      {clip.kind === 'audio' && (() => {
        const eq = clip.eq ?? { low: 0, mid: 0, high: 0, preset: 'custom' as const, enabled: false };
        const patchEq = (patch: Partial<typeof eq>) => setEq(clip.id, { ...eq, ...patch, enabled: true });
        return (
          <Section
            title="均衡器 EQ"
            right={
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <SectionActions section="eq" onRemove={() => removeSection([clip.id], 'eq')} canRemove={Boolean(clip.eq)} />
                {clip.eq && (
                  <button
                    onClick={() => setEq(clip.id, { ...eq, enabled: eq.enabled === false })}
                    style={{ color: eq.enabled === false ? 'var(--er-text-faint)' : 'var(--er-text)' }}
                    title={eq.enabled === false ? 'Enable EQ' : 'Bypass EQ'}
                  >
                    {eq.enabled === false ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                )}
              </div>
            }
          >
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select
                value={clip.eq?.preset ?? 'custom'}
                onChange={(e) => {
                  const key = e.target.value;
                  if (key === 'custom' || key === 'none') setEq(clip.id, { ...eq, preset: 'custom' });
                  else setEq(clip.id, { ...(EQ_PRESETS[key] ?? eq), enabled: true });
                }}
                style={{ flex: 1, background: 'var(--er-field)', border: '1px solid var(--er-stroke)', borderRadius: 5, padding: '3px 6px', fontSize: 11 }}
              >
                <option value="custom" style={{ background: '#181818' }}>自定义 Custom</option>
                <option value="clearerVoice" style={{ background: '#181818' }}>人声清晰 Clearer Voice</option>
                <option value="backgroundMusic" style={{ background: '#181818' }}>背景音乐 Background Music</option>
                <option value="fuller" style={{ background: '#181818' }}>饱满 Fuller</option>
                <option value="crisper" style={{ background: '#181818' }}>清脆 Crisper</option>
                <option value="phoneCall" style={{ background: '#181818' }}>电话音 Phone Call</option>
              </select>
              <button className="er-pill" style={{ fontSize: 10.5 }} onClick={() => setEq(clip.id, { ...eq, enabled: true })}>+ 添加</button>
            </div>
            {clip.eq && (
              <>
                <SliderRow label="低频 110Hz" value={eq.low} min={-15} max={15} step={0.5} display={`${eq.low.toFixed(1)} dB`} onChange={(v) => patchEq({ low: v, preset: 'custom' })} />
                <SliderRow label="中频 1kHz" value={eq.mid} min={-15} max={15} step={0.5} display={`${eq.mid.toFixed(1)} dB`} onChange={(v) => patchEq({ mid: v, preset: 'custom' })} />
                <SliderRow label="高频 8kHz" value={eq.high} min={-15} max={15} step={0.5} display={`${eq.high.toFixed(1)} dB`} onChange={(v) => patchEq({ high: v, preset: 'custom' })} />
                <label style={{ fontSize: 11, color: 'var(--er-text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={Boolean(eq.cutRumble)} onChange={(e) => patchEq({ cutRumble: e.target.checked })} />
                  切除低频隆隆声 (80Hz 以下)
                </label>
              </>
            )}
          </Section>
        );
      })()}

      <Section
        title={clip.kind === 'audio' ? t('ins.audioFades') : t('ins.fadesTransition')}
        right={
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <SectionActions
              section="fades"
              onRemove={() => setAudio(clip.id, { fadeIn: 0, fadeOut: 0, fadeInCurve: 'linear', fadeOutCurve: 'linear' })}
              canRemove={clip.fadeIn > 0 || clip.fadeOut > 0}
            />
            {clip.linkID ? (
              <button onClick={() => detachAudio(clip.id)} className="er-pill" style={{ height: 19, padding: '0 7px', fontSize: 10 }}>
                <Scissors size={10} />
                {t('ins.detach')}
              </button>
            ) : null}
          </div>
        }
      >
        {clip.kind === 'audio' && recordings.length > 1 && (
          <div data-recording-row="true" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.recording')}</span>
            <select
              data-recording-select="true"
              value={String(recordingIndex)}
              onChange={(e) => {
                const next = parseInt(e.target.value, 10) || 0;
                const targets = selectedIds.filter((id) => {
                  const c = project.clips.find((x) => x.id === id);
                  return c?.kind === 'audio' && c.assetID === audioAsset?.id;
                });
                setClipsRecording(targets, next);
              }}
              style={{
                flex: 1,
                maxWidth: 180,
                background: 'var(--er-field)',
                border: '1px solid var(--er-stroke)',
                borderRadius: 5,
                padding: '3px 6px',
                fontSize: 11,
              }}
            >
              {recordings.map((rec, i) => (
                <option key={rec.index} value={String(i)} style={{ background: '#181818' }}>
                  {recordingsHaveUniqueTitles && rec.title
                    ? rec.title
                    : t('ins.recordingN').replace('{n}', String(i + 1))}
                  {rec.channels ? ` · ${rec.channels}ch` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {clip.kind === 'audio' && (
          <SliderRow
            label={t('ins.gain')}
            value={clip.gainDB}
            min={-60}
            max={12}
            step={0.5}
            resetTip={resetTip}
            display={formatDB(clip.gainDB)}
            onChange={(v) => setAudio(clip.id, { gainDB: v })}
            onReset={() => setAudio(clip.id, { gainDB: 0 })}
          />
        )}
        <SliderRow
          label={t('ins.fadeIn')}
          value={clip.fadeIn}
          min={0}
          max={Math.min(5, clip.duration)}
          step={0.05}
          resetTip={resetTip}
          display={`${clip.fadeIn.toFixed(2)}s`}
          onChange={(v) => setAudio(clip.id, { fadeIn: v })}
          onReset={() => setAudio(clip.id, { fadeIn: 0 })}
        />
        <SliderRow
          label={t('ins.fadeOut')}
          value={clip.fadeOut}
          min={0}
          max={Math.min(5, clip.duration)}
          step={0.05}
          resetTip={resetTip}
          display={`${clip.fadeOut.toFixed(2)}s`}
          onChange={(v) => setAudio(clip.id, { fadeOut: v })}
          onReset={() => setAudio(clip.id, { fadeOut: 0 })}
        />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.fadeCurve')}</span>
          <select
            value={clip.fadeInCurve ?? 'linear'}
            onChange={(e) => {
              const curve = e.target.value as FadeCurve;
              setAudio(clip.id, { fadeInCurve: curve, fadeOutCurve: curve });
            }}
            style={{
              background: 'var(--er-field)',
              border: '1px solid var(--er-stroke)',
              borderRadius: 5,
              padding: '3px 6px',
              fontSize: 11,
            }}
          >
            <option value="linear" style={{ background: '#181818' }}>{t('ins.curve.linear')}</option>
            <option value="easeIn" style={{ background: '#181818' }}>{t('ins.curve.easeIn')}</option>
            <option value="easeOut" style={{ background: '#181818' }}>{t('ins.curve.easeOut')}</option>
            <option value="smooth" style={{ background: '#181818' }}>{t('ins.curve.smooth')}</option>
          </select>
        </div>

        {isVisual && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('ins.transitionIn')}</span>
              <select
                value={clip.transitionIn?.kind ?? 'none'}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'none') setTransition(clip.id, undefined);
                  else setTransition(clip.id, { kind: val as TransitionKind, duration: clip.transitionIn?.duration ?? 0.5 });
                }}
                style={{
                  background: 'var(--er-field)',
                  border: '1px solid var(--er-stroke)',
                  borderRadius: 5,
                  padding: '3px 6px',
                  fontSize: 11,
                }}
              >
                <option value="none" style={{ background: '#181818' }}>{t('ins.trans.none')}</option>
                <option value="dissolve" style={{ background: '#181818' }}>{t('ins.trans.dissolve')}</option>
                <option value="dipToBlack" style={{ background: '#181818' }}>{t('ins.trans.dipToBlack')}</option>
                <option value="wipe" style={{ background: '#181818' }}>{t('ins.trans.wipe')}</option>
              </select>
            </div>
            {clip.transitionIn && (
              <SliderRow
                label={t('ins.transDur')}
                value={clip.transitionIn.duration}
                min={0.1}
                max={2}
                step={0.05}
                display={`${clip.transitionIn.duration.toFixed(2)}s`}
                onChange={(v) => setTransition(clip.id, { ...clip.transitionIn!, duration: v })}
              />
            )}
          </div>
        )}
      </Section>
    </div>
  );
};
