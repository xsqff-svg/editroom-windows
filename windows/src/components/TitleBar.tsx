import React, { useState } from 'react';
import { FolderOpen, Minus, Plus, Save, Settings, Sparkles, Square, X } from 'lucide-react';
import { useEditorStore } from '../store/editorStore';
import { useI18n } from '../shared/i18n';

export const TitleBar: React.FC = () => {
  const { t } = useI18n();
  const tabs = useEditorStore((s) => s.tabs);
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const switchTab = useEditorStore((s) => s.switchTab);
  const reorderTabs = useEditorStore((s) => s.reorderTabs);
  const closeTab = useEditorStore((s) => s.closeTab);
  const newTab = useEditorStore((s) => s.newTab);
  const loadProjectInTab = useEditorStore((s) => s.loadProjectInTab);
  const markSaved = useEditorStore((s) => s.markSaved);
  const setShowExport = useEditorStore((s) => s.setShowExport);
  const openSettings = useEditorStore((s) => s.openSettings);
  const mcpStatus = useEditorStore((s) => s.mcpStatus);
  const agentActivity = useEditorStore((s) => s.agentActivity);
  const exportProgress = useEditorStore((s) => s.exportProgress);
  const [dragTabId, setDragTabId] = useState<string | null>(null);

  const handleOpenProject = async () => {
    const res = await window.editroom?.openProjectDialog();
    if (res) loadProjectInTab(res.project, res.filePath);
  };

  const handleSaveProject = async () => {
    const tab = useEditorStore.getState().activeTab();
    const saved = await window.editroom?.saveProjectDialog(tab.project, tab.filePath);
    if (saved) markSaved(saved);
  };

  return (
    <div
      className="er-drag-region"
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, input, select, .er-no-drag')) return;
        window.editroom?.windowControl('maximize');
      }}
      style={{
        height: 38,
        background: 'var(--er-panel)',
        borderBottom: '1px solid var(--er-stroke)',
        display: 'flex',
        alignItems: 'center',
        paddingLeft: 10,
        paddingRight: 4,
        gap: 8,
        flexShrink: 0,
      }}
    >
      {/* Brand mark */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginRight: 4 }}>
        <div
          style={{
            width: 18,
            height: 18,
            borderRadius: 5,
            background: 'var(--er-accent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 800,
            fontSize: 10,
            color: '#FFF',
          }}
        >
          E
        </div>
        <span style={{ fontWeight: 600, fontSize: 12, letterSpacing: 0.2 }}>Editroom</span>
      </div>

      {/* File actions */}
      <div className="er-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <button
          onClick={handleOpenProject}
          title={t('title.openProject')}
          style={{ padding: '4px 6px', borderRadius: 5, color: 'var(--er-text-dim)' }}
        >
          <FolderOpen size={14} />
        </button>
        <button
          onClick={handleSaveProject}
          title={t('title.saveProject')}
          style={{ padding: '4px 6px', borderRadius: 5, color: 'var(--er-text-dim)' }}
        >
          <Save size={14} />
        </button>
      </div>

      {/* Workspace Tabs (container stays draggable; each interactive tab opts out) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          flex: 1,
          overflowX: 'auto',
          minWidth: 0,
        }}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const displayName = tab.project.name === 'Untitled' ? t('tab.untitled') : tab.project.name;
          return (
            <div
              key={tab.id}
              className="er-no-drag"
              draggable
              onDragStart={(e) => {
                setDragTabId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-editroom-tab', tab.id);
              }}
              onDragOver={(e) => {
                if (dragTabId || e.dataTransfer.types.includes('application/x-editroom-tab')) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                const source = e.dataTransfer.getData('application/x-editroom-tab') || dragTabId;
                if (source && source !== tab.id) reorderTabs(source, tab.id);
                setDragTabId(null);
              }}
              onDragEnd={() => setDragTabId(null)}
              onClick={() => switchTab(tab.id)}
              style={{
                height: 24,
                padding: '0 8px 0 10px',
                borderRadius: 6,
                background: active ? 'var(--er-raised)' : 'transparent',
                border: active ? '1px solid var(--er-stroke)' : '1px solid transparent',
                color: active ? 'var(--er-text)' : 'var(--er-text-dim)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                opacity: dragTabId === tab.id ? 0.55 : 1,
                fontSize: 11.5,
                maxWidth: 180,
                flexShrink: 0,
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {displayName}
                {tab.dirty ? ' *' : ''}
              </span>
              {tabs.length > 1 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  style={{ opacity: 0.6, display: 'flex', alignItems: 'center' }}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}
        <button
          className="er-no-drag"
          onClick={newTab}
          title={t('title.newTab')}
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--er-text-dim)',
          }}
        >
          <Plus size={13} />
        </button>
      </div>

      {/* Right controls */}
      <div className="er-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {exportProgress.active && (
          <div
            style={{
              height: 24,
              padding: '0 10px',
              borderRadius: 999,
              background: 'var(--er-raised)',
              border: '1px solid var(--er-stroke)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11,
            }}
          >
            <div
              style={{
                width: 44,
                height: 4,
                borderRadius: 2,
                background: 'var(--er-well)',
                overflow: 'hidden',
              }}
            >
              <div style={{ width: `${exportProgress.percent}%`, height: '100%', background: 'var(--er-accent)' }} />
            </div>
            <span>{exportProgress.percent}%</span>
          </div>
        )}

        <button
          className="er-pill"
          onClick={() => openSettings('mcp')}
          title={
            mcpStatus.running
              ? `${t('title.mcpReadyTip')}:${mcpStatus.port}`
              : t('title.mcpOffTip')
          }
        >
          <span
            className={agentActivity?.active ? 'er-pulse' : undefined}
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: agentActivity?.active
                ? 'var(--er-accent)'
                : mcpStatus.running
                  ? '#3FD47A'
                  : 'var(--er-text-faint)',
            }}
          />
          <Sparkles size={12} />
          <span>
            {agentActivity?.active
              ? `${agentActivity.client}: ${agentActivity.tool}`
              : mcpStatus.running
                ? t('title.mcpReady')
                : t('title.mcpOff')}
          </span>
        </button>

        <button className="er-pill er-pill-prominent" onClick={() => setShowExport(true)} title={t('title.exportTip')}>
          {t('title.export')}
        </button>

        <button
          onClick={() => openSettings('general')}
          title={t('title.settings')}
          style={{
            width: 26,
            height: 26,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--er-text-dim)',
          }}
        >
          <Settings size={14} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', marginLeft: 4 }}>
          <button
            onClick={() => window.editroom?.windowControl('minimize')}
            title={t('title.minimize')}
            style={{ width: 32, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--er-text-dim)' }}
          >
            <Minus size={13} />
          </button>
          <button
            onClick={() => window.editroom?.windowControl('maximize')}
            title={t('title.maximize')}
            style={{ width: 32, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--er-text-dim)' }}
          >
            <Square size={11} />
          </button>
          <button
            onClick={() => window.editroom?.windowControl('close')}
            title={t('title.close')}
            style={{ width: 32, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--er-text-dim)' }}
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
