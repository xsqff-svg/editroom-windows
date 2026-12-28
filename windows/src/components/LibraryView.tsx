import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Captions, Film, FolderOpen, FolderPlus, Image as ImageIcon, Music, Plus, Search, Trash2 } from 'lucide-react';
import { useEditorStore } from '../store/editorStore';
import { MediaAsset } from '../shared/types';
import { formatTimecode } from '../shared/shortcuts';
import { useI18n } from '../shared/i18n';

export const LibraryView: React.FC<{ width: number }> = ({ width }) => {
  const { t } = useI18n();
  const project = useEditorStore((s) => s.activeProject());
  const registerAssets = useEditorStore((s) => s.registerAssets);
  const relinkAsset = useEditorStore((s) => s.relinkAsset);
  const addClip = useEditorStore((s) => s.addClip);
  const attachBeats = useEditorStore((s) => s.attachBeats);
  const attachTranscript = useEditorStore((s) => s.attachTranscript);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);

  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [missingIds, setMissingIds] = useState<Set<string>>(new Set());
  const assetPathKey = project.assets.map((a) => `${a.id}:${a.path}`).join('|');

  const importPaths = async (paths: string[]) => {
    if (!paths.length || !window.editroom) return;
    setImporting(true);
    setStatusMsg(t('lib.importing'));
    try {
      const assets = await window.editroom.importFiles(paths);
      if (assets.length > 0) {
        registerAssets(assets);
        setStatusMsg(null);
      } else {
        setStatusMsg(t('lib.importFailed'));
      }
    } catch (err: any) {
      setStatusMsg(err?.message || t('lib.importFailed'));
    } finally {
      setImporting(false);
    }
  };

  const importPathsRef = useRef(importPaths);
  importPathsRef.current = importPaths;

  const handleDroppedFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    const paths = files
      .map((f) => window.editroom?.getPathForFile?.(f) || (f as any).path || '')
      .filter(Boolean);
    if (!paths.length) {
      setStatusMsg(t('lib.importFailed'));
      return;
    }
    await importPaths(paths);
  };

  // Accept media files dropped anywhere in the window, not only inside the library panel.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const onWindowDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onWindowDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer?.files?.length) void handleDroppedFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, []);

  const handlePickFiles = async () => {
    const paths = await window.editroom?.openMediaDialog();
    if (paths?.length) await importPaths(paths);
  };

  const handlePickFolder = async () => {
    const paths = await window.editroom?.openFolderDialog();
    if (paths?.length) await importPaths(paths);
  };

  const handleAnalyzeBeats = async (asset: MediaAsset) => {
    if (!window.editroom) return;
    setBusyId(asset.id);
    setStatusMsg(`${t('lib.analyzingBeats')}: ${asset.name}...`);
    try {
      const beats = await window.editroom.analyzeBeats(asset.playablePath ?? asset.path);
      if (beats) {
        attachBeats(asset.id, beats);
        setStatusMsg(`${t('lib.detectedBeats')}: ${beats.bpm} BPM (${beats.beats.length} ${t('lib.beats')})`);
      } else {
        setStatusMsg(t('lib.noSteadyTempo'));
      }
    } finally {
      setBusyId(null);
      setTimeout(() => setStatusMsg(null), 3500);
    }
  };

  const handleTranscribe = async (asset: MediaAsset) => {
    if (!window.editroom) return;
    setBusyId(asset.id);
    setStatusMsg(`${t('lib.transcribing')}: ${asset.name}...`);
    try {
      const tr = await window.editroom.transcribeFile(asset.playablePath ?? asset.path);
      if (tr) {
        attachTranscript(asset.id, tr);
        generateCaptions();
        setStatusMsg(`${tr.segments.length} ${t('lib.transcribedSegments')}`);
      }
    } catch (err: any) {
      setStatusMsg(err?.message || t('lib.whisperUnavailable'));
    } finally {
      setBusyId(null);
      setTimeout(() => setStatusMsg(null), 4500);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return project.assets.map((a) => ({ asset: a, matchText: null as string | null }));
    return project.assets
      .map((a) => {
        const nameHit = a.name.toLowerCase().includes(q) || (a.notes || '').toLowerCase().includes(q);
        const segHit = a.transcript?.segments.find((s) => s.text.toLowerCase().includes(q));
        if (!nameHit && !segHit) return null;
        return {
          asset: a,
          matchText: segHit ? `${segHit.start.toFixed(1)}s: “${segHit.text}”` : null,
        };
      })
      .filter(Boolean) as Array<{ asset: MediaAsset; matchText: string | null }>;
  }, [project.assets, query]);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const api = (window as any).editroom;
      if (!api?.checkMediaPaths) return;
      try {
        const paths = project.assets.map((a) => a.path);
        const exists: boolean[] = await api.checkMediaPaths(paths);
        if (!alive) return;
        setMissingIds((prev) => {
          const next = new Set<string>();
          project.assets.forEach((a, i) => {
            if (!exists[i]) next.add(a.id);
          });
          if (next.size === prev.size && [...next].every((id) => prev.has(id))) return prev;
          return next;
        });
      } catch { /* ignore probe errors */ }
    };
    void check();
    const timer = window.setInterval(check, 1500);
    window.addEventListener('focus', check);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [assetPathKey]);

  const handleRelink = async (asset: MediaAsset) => {
    const api = (window as any).editroom;
    if (!api?.locateMediaFile || !api?.importFiles) return;
    try {
      const newPath: string | null = await api.locateMediaFile();
      if (!newPath) return;
      const [incoming] = await api.importFiles([newPath]);
      if (!incoming) return;
      if (incoming.kind !== asset.kind) {
        setStatusMsg(t('lib.relinkKindMismatch'));
        setTimeout(() => setStatusMsg(null), 3500);
        return;
      }
      relinkAsset(asset.id, incoming);
      // Sweep other missing assets that sit next to the newly linked file.
      const dir = newPath.replace(/[\\/][^\\/]+$/, '');
      const others = project.assets.filter((a) => a.id !== asset.id && missingIds.has(a.id));
      if (others.length && api.findSiblings) {
        const found: Record<string, string> = await api.findSiblings(dir, others.map((a) => a.name));
        for (const other of others) {
          const p = found[other.name];
          if (!p) continue;
          const [sib] = await api.importFiles([p]);
          if (sib && sib.kind === other.kind) relinkAsset(other.id, sib);
        }
      }
    } catch (err: any) {
      setStatusMsg(err?.message || t('lib.importFailed'));
      setTimeout(() => setStatusMsg(null), 3500);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setDropActive(false);
        if (e.dataTransfer?.files?.length) await handleDroppedFiles(e.dataTransfer.files);
      }}
      style={{
        width,
        minWidth: 0,
        maxWidth: '100%',
        background: 'var(--er-panel)',
        borderRight: '1px solid var(--er-stroke)',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          height: 36,
          padding: '0 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--er-stroke)',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--er-text-dim)', letterSpacing: 0.4 }}>
          {t('lib.header')} ({project.assets.length})
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            onClick={handlePickFolder}
            title={t('lib.importFolder')}
            style={{ padding: 4, borderRadius: 5, color: 'var(--er-text-dim)' }}
          >
            <FolderPlus size={14} />
          </button>
          <button
            onClick={handlePickFiles}
            disabled={importing}
            title={t('lib.importTip')}
            className="er-pill"
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
          >
            <Plus size={12} />
            {t('lib.import')}
          </button>
        </div>
      </div>

      {/* Search */}
      <div style={{ padding: '8px 10px 6px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            background: 'var(--er-field)',
            border: '1px solid var(--er-stroke)',
            borderRadius: 7,
            padding: '4px 8px',
          }}
        >
          <Search size={12} color="var(--er-text-faint)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('lib.searchPlaceholder')}
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              fontSize: 11.5,
              width: '100%',
            }}
          />
        </div>
      </div>

      {statusMsg && (
        <div
          style={{
            margin: '0 10px 6px',
            padding: '5px 8px',
            borderRadius: 6,
            background: 'var(--er-raised)',
            color: 'var(--er-text-dim)',
            fontSize: 11,
          }}
        >
          {statusMsg}
        </div>
      )}

      {/* Asset List */}
      <div style={{ flex: 1, minWidth: 0, maxWidth: '100%', overflowY: 'auto', overflowX: 'hidden', scrollbarGutter: 'stable', padding: '2px 8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {filtered.length === 0 ? (
          <div
            onClick={handlePickFiles}
            style={{
              marginTop: 28,
              padding: 20,
              borderRadius: 10,
              border: '1px dashed var(--er-outline)',
              textAlign: 'center',
              color: 'var(--er-text-faint)',
              cursor: 'pointer',
            }}
          >
            <Film size={22} style={{ margin: '0 auto 8px', opacity: 0.6 }} />
            <div style={{ fontSize: 12, color: 'var(--er-text-dim)', marginBottom: 4 }}>{t('lib.dropPromptTitle')}</div>
            <div style={{ fontSize: 11 }}>{t('lib.dropPromptFormats')}</div>
          </div>
        ) : (
          filtered.map(({ asset, matchText }) => {
            const missing = missingIds.has(asset.id);
            return (
            <div
              key={asset.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-editroom-asset', asset.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onDoubleClick={() => addClip(asset.id)}
              style={{
                background: missing ? 'var(--er-offline, #5A1F1F)' : 'var(--er-raised)',
                border: `1px solid ${missing ? 'var(--er-accent)' : 'var(--er-stroke)'}`,
                borderRadius: 8,
                padding: 7,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                minWidth: 0,
                maxWidth: '100%',
                boxSizing: 'border-box',
                cursor: 'grab',
              }}
            >
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div
                  style={{
                    width: 68,
                    height: 40,
                    borderRadius: 5,
                    overflow: 'hidden',
                    background: 'var(--er-bg)',
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                  }}
                >
                  {asset.thumbnailDataUrl ? (
                    <img src={asset.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : asset.kind === 'audio' ? (
                    <Music size={16} color="var(--er-text-dim)" />
                  ) : (
                    <ImageIcon size={16} color="var(--er-text-dim)" />
                  )}
                  {missing && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'rgba(0,0,0,0.55)',
                        color: '#fff',
                        fontSize: 10.5,
                        fontWeight: 600,
                      }}
                    >
                      {t('lib.offline')}
                    </div>
                  )}
                  <span
                    style={{
                      position: 'absolute',
                      right: 3,
                      bottom: 2,
                      fontSize: 9.5,
                      padding: '0 3px',
                      borderRadius: 3,
                      background: 'rgba(0,0,0,0.75)',
                      color: '#F2F2F0',
                    }}
                  >
                    {formatTimecode(asset.duration, asset.fps, 'simple')}
                  </span>
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={asset.name}
                  >
                    {asset.name}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--er-text-dim)', marginTop: 2 }}>
                    {asset.kind === 'audio'
                      ? t('lib.audio')
                      : `${asset.width}×${asset.height} · ${asset.fps}fps`}
                    {asset.beats ? ` · ${asset.beats.bpm} BPM` : ''}
                  </div>
                  {matchText && (
                    <div style={{ fontSize: 10.5, color: 'var(--er-accent)', marginTop: 2 }}>{matchText}</div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, minWidth: 0, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 4 }}>
                  {missing && (
                    <button
                      onClick={() => handleRelink(asset)}
                      className="er-pill"
                      style={{ height: 20, padding: '0 7px', fontSize: 10.5, borderColor: 'var(--er-accent)', color: 'var(--er-accent)' }}
                      title={t('lib.relocate')}
                    >
                      {t('lib.relocate')}
                    </button>
                  )}
                  <button
                    onClick={() => addClip(asset.id)}
                    className="er-pill"
                    style={{ height: 20, padding: '0 7px', fontSize: 10.5 }}
                    title={t('lib.addToTrackTip')}
                  >
                    {t('lib.addToTrack')}
                  </button>
                  {(asset.kind === 'audio' || asset.hasAudio) && (
                    <>
                      <button
                        onClick={() => handleAnalyzeBeats(asset)}
                        disabled={busyId === asset.id}
                        className="er-pill"
                        style={{
                          height: 20,
                          padding: '0 6px',
                          fontSize: 10.5,
                          color: asset.beats ? 'var(--er-accent)' : 'var(--er-text-dim)',
                        }}
                        title={t('lib.detectBeatsTip')}
                      >
                        <AudioLines size={11} />
                      </button>
                      <button
                        onClick={() => handleTranscribe(asset)}
                        disabled={busyId === asset.id}
                        className="er-pill"
                        style={{
                          height: 20,
                          padding: '0 6px',
                          fontSize: 10.5,
                          color: asset.transcript ? 'var(--er-accent)' : 'var(--er-text-dim)',
                        }}
                        title={t('lib.transcribeTip')}
                      >
                        <Captions size={11} />
                      </button>
                    </>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    onClick={() => window.editroom?.revealInExplorer(asset.path)}
                    title={t('lib.revealTip')}
                    style={{ padding: 3, color: 'var(--er-text-faint)' }}
                  >
                    <FolderOpen size={12} />
                  </button>
                  <button
                    onClick={() => removeAsset(asset.id)}
                    title={t('lib.removeTip')}
                    style={{ padding: 3, color: 'var(--er-text-faint)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </div>
            );
          })
        )}
      </div>

      {dropActive && (
        <div
          style={{
            position: 'absolute',
            inset: 6,
            borderRadius: 10,
            border: '2px dashed var(--er-accent)',
            background: 'rgba(255, 74, 28, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 600,
            pointerEvents: 'none',
          }}
        >
          {t('lib.dropOverlay')}
        </div>
      )}
    </div>
  );
};
