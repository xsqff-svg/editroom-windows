import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { useEditorStore } from '../store/editorStore';
import { AppSettings, ThemeName, TimeStyle, UILanguage } from '../shared/types';
import { DEFAULT_SHORTCUTS, eventToCombo } from '../shared/shortcuts';
import { I18nKey, useI18n } from '../shared/i18n';

export const SettingsModal: React.FC = () => {
  const { t } = useI18n();
  const show = useEditorStore((s) => s.showSettings);
  const tab = useEditorStore((s) => s.settingsTab);
  const openSettings = useEditorStore((s) => s.openSettings);
  const closeSettings = useEditorStore((s) => s.closeSettings);
  const settings = useEditorStore((s) => s.settings);
  const applySettings = useEditorStore((s) => s.applySettings);
  const mcpStatus = useEditorStore((s) => s.mcpStatus);

  const [draft, setDraft] = useState<AppSettings>(settings);
  const [whisperInfo, setWhisperInfo] = useState<{ available: boolean; kind: string; detail: string } | null>(null);
  const [doctor, setDoctor] = useState<any>(null);
  const [execPath, setExecPath] = useState<string>('Editroom.exe');
  const [mcpBridgePath, setMcpBridgePath] = useState<string>('resources\\app.asar\\dist-electron\\electron\\mcpBridge.js');
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'http' | 'stdio' | null>(null);

  useEffect(() => {
    if (show) {
      setDraft(settings);
      window.editroom?.checkWhisper().then(setWhisperInfo).catch(() => undefined);
      window.editroom?.doctor?.().then(setDoctor).catch(() => undefined);
      window.editroom?.getAppInfo().then((info) => {
        if (info?.execPath) setExecPath(info.execPath);
        if (info?.mcpBridgePath) setMcpBridgePath(info.mcpBridgePath);
      }).catch(() => undefined);
    }
  }, [show, settings]);

  if (!show) return null;

  const updateAndSave = async (patch: Partial<AppSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    applySettings(next);
    await window.editroom?.saveSettings(next);
  };

  const mcpEndpoint = `http://127.0.0.1:${mcpStatus.port || draft.mcpPort || 47920}/mcp`;
  const mcpHttpConfigJson = JSON.stringify(
    {
      mcpServers: {
        editroom: {
          url: mcpEndpoint,
        },
      },
    },
    null,
    2
  );
  const mcpStdioConfigJson = JSON.stringify(
    {
      mcpServers: {
        editroom: {
          command: execPath,
          args: [mcpBridgePath],
          env: {
            ELECTRON_RUN_AS_NODE: '1',
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100,
      }}
    >
      <div
        style={{
          width: 580,
          maxHeight: '84vh',
          background: 'var(--er-sheet)',
          border: '1px solid var(--er-stroke)',
          borderRadius: 12,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--er-stroke)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            {(
              [
                ['general', t('set.tab.general')],
                ['shortcuts', t('set.tab.shortcuts')],
                ['mcp', t('set.tab.mcp')],
                ['captions', t('set.tab.captions')],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => openSettings(k)}
                className="er-pill"
                style={{
                  borderColor: tab === k ? 'var(--er-accent)' : 'transparent',
                  background: tab === k ? 'var(--er-raised)' : 'transparent',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={closeSettings}>
            <X size={16} color="var(--er-text-dim)" />
          </button>
        </div>

        <div style={{ padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {tab === 'general' && (
            <>
              <div>
                <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 6 }}>{t('set.uiLanguage')}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(
                    [
                      ['zh-CN', '简体中文'],
                      ['en', 'English'],
                    ] as Array<[UILanguage, string]>
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      className="er-pill"
                      onClick={() => updateAndSave({ uiLanguage: val })}
                      style={{
                        borderColor: (draft.uiLanguage ?? 'zh-CN') === val ? 'var(--er-accent)' : 'var(--er-sheet-field-stroke)',
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 6 }}>{t('set.appearance')}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(['dark', 'grey', 'amber', 'light'] as ThemeName[]).map((th) => (
                    <button
                      key={th}
                      className="er-pill"
                      onClick={() => updateAndSave({ theme: th })}
                      style={{
                        borderColor: draft.theme === th ? 'var(--er-accent)' : 'var(--er-sheet-field-stroke)',
                      }}
                    >
                      {t(`set.theme.${th}` as I18nKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 6 }}>{t('set.timeDisplay')}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(
                    [
                      ['timecode', t('set.time.timecode')],
                      ['simple', t('set.time.simple')],
                    ] as Array<[TimeStyle, string]>
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      className="er-pill"
                      onClick={() => updateAndSave({ timeStyle: val })}
                      style={{ borderColor: draft.timeStyle === val ? 'var(--er-accent)' : 'var(--er-sheet-field-stroke)' }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 5 }}>{t('set.ffmpegPath')}</div>
                <input
                  value={draft.ffmpegPath}
                  onChange={(e) => updateAndSave({ ffmpegPath: e.target.value })}
                  placeholder={t('set.ffmpegPlaceholder')}
                  style={{
                    width: '100%',
                    background: 'var(--er-sheet-field)',
                    border: '1px solid var(--er-sheet-field-stroke)',
                    borderRadius: 6,
                    padding: '6px 8px',
                  }}
                />
              </div>

              <div style={{ background: 'var(--er-raised)', padding: 10, borderRadius: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <div style={{ fontWeight: 600 }}>依赖检测 · FFmpeg / 视觉打标 / 人声分离</div>
                  <button className="er-pill" onClick={() => window.editroom?.doctor?.().then(setDoctor)}>
                    刷新
                  </button>
                </div>
                {doctor ? (
                  <div style={{ fontSize: 11, lineHeight: 1.65, wordBreak: 'break-all' }}>
                    <div style={{ color: doctor.ffmpeg?.ok ? '#3FD47A' : '#F0616D' }}>
                      FFmpeg: {doctor.ffmpeg?.ok ? doctor.ffmpeg.version : `未找到 (${doctor.ffmpeg?.path})`}
                    </div>
                    <div style={{ color: doctor.ffprobe?.ok ? '#3FD47A' : '#F0616D' }}>
                      FFprobe: {doctor.ffprobe?.ok ? '可用' : '未找到'}
                    </div>
                    <div style={{ color: doctor.vision?.reachable ? '#3FD47A' : 'var(--er-text-dim)' }}>
                      视觉打标: {doctor.vision?.reachable ? `${doctor.vision.model} @ ${doctor.vision.baseUrl}` : `不可达 (${doctor.vision?.baseUrl})`}
                    </div>
                    <div style={{ color: doctor.demucs?.ok ? '#3FD47A' : 'var(--er-text-dim)' }}>
                      人声分离 Demucs: {doctor.demucs?.ok ? doctor.demucs.python : '未配置 python 解释器'}
                    </div>
                    <div style={{ color: doctor.whisper?.available ? '#3FD47A' : 'var(--er-text-dim)' }}>
                      Whisper 字幕: {doctor.whisper?.available ? `${doctor.whisper.kind}: ${doctor.whisper.detail}` : '未配置'}
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>检测中…</div>
                )}
              </div>

              <div style={{ fontSize: 11, color: 'var(--er-text-faint)' }}>{t('set.autoSavedTip')}</div>
            </>
          )}

          {tab === 'shortcuts' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <span style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('set.shortcutsHint')}</span>
                <button className="er-pill" onClick={() => updateAndSave({ shortcuts: {} })}>
                  {t('set.resetAll')}
                </button>
              </div>
              {DEFAULT_SHORTCUTS.map((sc) => {
                const currentKey = draft.shortcuts[sc.id] || sc.defaultKey;
                const recording = recordingId === sc.id;
                return (
                  <div
                    key={sc.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '5px 8px',
                      borderRadius: 6,
                      background: 'var(--er-raised)',
                    }}
                  >
                    <span style={{ fontSize: 11.5 }}>{t(`sc.${sc.id}` as I18nKey)}</span>
                    <button
                      className="er-pill"
                      style={{
                        fontFamily: 'Consolas, monospace',
                        borderColor: recording ? 'var(--er-accent)' : 'var(--er-stroke)',
                      }}
                      onClick={() => setRecordingId(sc.id)}
                      onKeyDown={(e) => {
                        if (!recording) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const combo = eventToCombo(e.nativeEvent);
                        if (combo) {
                          updateAndSave({ shortcuts: { ...draft.shortcuts, [sc.id]: combo } });
                          setRecordingId(null);
                        }
                      }}
                    >
                      {recording ? t('set.pressKeys') : currentKey}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'mcp' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{t('set.mcpTitle')}</div>
                  <div style={{ fontSize: 11, color: mcpStatus.running ? '#3FD47A' : 'var(--er-text-dim)', marginTop: 2 }}>
                    {mcpStatus.running ? `${t('set.mcpListening')}${mcpEndpoint}` : t('set.mcpStopped')}
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={draft.mcpEnabled}
                    onChange={(e) => updateAndSave({ mcpEnabled: e.target.checked })}
                  />
                  {t('set.enabled')}
                </label>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--er-sheet-label)' }}>{t('set.mcpHttpLabel')}</span>
                  <button
                    className="er-pill"
                    onClick={() => {
                      navigator.clipboard.writeText(mcpHttpConfigJson);
                      setCopiedMode('http');
                      setTimeout(() => setCopiedMode(null), 1800);
                    }}
                  >
                    {copiedMode === 'http' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedMode === 'http' ? t('set.copied') : t('set.copyConfig')}
                  </button>
                </div>
                <pre
                  style={{
                    background: 'var(--er-bg)',
                    border: '1px solid var(--er-stroke)',
                    borderRadius: 8,
                    padding: 10,
                    fontFamily: 'Consolas, monospace',
                    fontSize: 11,
                    overflowX: 'auto',
                  }}
                >
                  {mcpHttpConfigJson}
                </pre>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--er-sheet-label)' }}>{t('set.mcpStdioLabel')}</span>
                  <button
                    className="er-pill"
                    onClick={() => {
                      navigator.clipboard.writeText(mcpStdioConfigJson);
                      setCopiedMode('stdio');
                      setTimeout(() => setCopiedMode(null), 1800);
                    }}
                  >
                    {copiedMode === 'stdio' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedMode === 'stdio' ? t('set.copied') : t('set.copyConfig')}
                  </button>
                </div>
                <pre
                  style={{
                    background: 'var(--er-bg)',
                    border: '1px solid var(--er-stroke)',
                    borderRadius: 8,
                    padding: 10,
                    fontFamily: 'Consolas, monospace',
                    fontSize: 11,
                    overflowX: 'auto',
                  }}
                >
                  {mcpStdioConfigJson}
                </pre>
              </div>

              <div style={{ background: 'var(--er-raised)', padding: 10, borderRadius: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>{t('set.mcpClientsLabel')}</div>
                {mcpStatus.clients.length === 0 ? (
                  <div style={{ fontSize: 11, color: 'var(--er-text-dim)' }}>{t('set.mcpNoClients')}</div>
                ) : (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {mcpStatus.clients.map((c) => (
                      <span key={c.id} className="er-pill" style={{ height: 20, fontSize: 10.5 }}>
                        {c.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'captions' && (
            <>
              <div style={{ background: 'var(--er-raised)', padding: 10, borderRadius: 8 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{t('set.whisperEngine')}</div>
                <div style={{ fontSize: 11, color: whisperInfo?.available ? '#3FD47A' : 'var(--er-text-dim)' }}>
                  {whisperInfo ? `${whisperInfo.kind}: ${whisperInfo.detail}` : t('set.checking')}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 5 }}>{t('set.whisperModel')}</div>
                  <select
                    value={draft.whisperModel}
                    onChange={(e) => updateAndSave({ whisperModel: e.target.value })}
                    style={{
                      width: '100%',
                      background: 'var(--er-sheet-field)',
                      border: '1px solid var(--er-sheet-field-stroke)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    {['tiny', 'base', 'small', 'medium', 'large-v3'].map((m) => (
                      <option key={m} value={m} style={{ background: '#181818' }}>{m}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 5 }}>{t('set.speechLang')}</div>
                  <select
                    value={draft.whisperLanguage}
                    onChange={(e) => updateAndSave({ whisperLanguage: e.target.value })}
                    style={{
                      width: '100%',
                      background: 'var(--er-sheet-field)',
                      border: '1px solid var(--er-sheet-field-stroke)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    <option value="auto" style={{ background: '#181818' }}>{t('set.speechAuto')}</option>
                    <option value="zh" style={{ background: '#181818' }}>{t('set.speechZh')}</option>
                    <option value="en" style={{ background: '#181818' }}>{t('set.speechEn')}</option>
                    <option value="ja" style={{ background: '#181818' }}>{t('set.speechJa')}</option>
                  </select>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, color: 'var(--er-sheet-label)', marginBottom: 5 }}>{t('set.whisperPath')}</div>
                <input
                  value={draft.whisperPath}
                  onChange={(e) => updateAndSave({ whisperPath: e.target.value })}
                  placeholder={t('set.whisperPlaceholder')}
                  style={{
                    width: '100%',
                    background: 'var(--er-sheet-field)',
                    border: '1px solid var(--er-sheet-field-stroke)',
                    borderRadius: 6,
                    padding: '6px 8px',
                  }}
                />
              </div>

              <div style={{ fontSize: 11, color: 'var(--er-text-faint)' }}>{t('set.autoSavedTip')}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
