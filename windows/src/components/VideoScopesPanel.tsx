import React, { useEffect, useRef } from 'react';
import { useI18n } from '../shared/i18n';
import { ScopeTraces, scopeTarget } from '../shared/videoScopes';

const SIZE = 256;
const PARADE_TINTS: Array<[number, number, number]> = [
  [0xff, 0x6b, 0x6b],
  [0x5f, 0xd3, 0x8a],
  [0x6f, 0xa8, 0xff],
];

type ScopeKind = 'waveform' | 'parade' | 'vectorscope';

function drawScope(canvas: HTMLCanvasElement, trace: Uint8Array | undefined, kind: ScopeKind): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(SIZE, SIZE);
  const pixels = image.data;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const v = trace ? trace[i] : 0;
      const at = i * 4;
      if (kind === 'parade') {
        const third = Math.min(2, Math.floor((x * 3) / SIZE));
        const tint = PARADE_TINTS[third];
        pixels[at] = Math.round((v * tint[0]) / 255);
        pixels[at + 1] = Math.round((v * tint[1]) / 255);
        pixels[at + 2] = Math.round((v * tint[2]) / 255);
      } else {
        pixels[at] = v;
        pixels[at + 1] = v;
        pixels[at + 2] = v;
      }
      pixels[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  ctx.save();
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '9px "Segoe UI", Arial, sans-serif';
  if (kind === 'vectorscope') {
    const middle = { x: SIZE / 2, y: SIZE / 2 };
    ctx.beginPath();
    ctx.arc(middle.x, middle.y, SIZE / 2 - 0.5, 0, Math.PI * 2);
    ctx.moveTo(middle.x, 0);
    ctx.lineTo(middle.x, SIZE);
    ctx.moveTo(0, middle.y);
    ctx.lineTo(SIZE, middle.y);
    // Skin-tone line: 123° round from the right.
    ctx.moveTo(middle.x, middle.y);
    ctx.lineTo(middle.x * (1 - 0.545), middle.y * (1 - 0.839));
    ctx.stroke();
    const labels: Array<[string, number, number, number]> = [
      ['R', 191, 0, 0],
      ['M', 191, 0, 191],
      ['B', 0, 0, 191],
      ['C', 0, 191, 191],
      ['G', 0, 191, 0],
      ['Y', 191, 191, 0],
    ];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [name, r, g, b] of labels) {
      const p = scopeTarget(r, g, b, false);
      ctx.fillText(name, p.x * SIZE, p.y * SIZE);
    }
  } else {
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      const y = 0.5 + (i * (SIZE - 1)) / 4;
      ctx.moveTo(0, y);
      ctx.lineTo(SIZE, y);
    }
    ctx.stroke();
    ctx.textBaseline = 'top';
    ctx.fillText('100', 3, 2);
    ctx.textBaseline = 'bottom';
    ctx.fillText('0', 3, SIZE - 2);
  }
  ctx.restore();
}

const ScopeBox: React.FC<{
  kind: ScopeKind;
  title: string;
  help: string;
  traces: ScopeTraces | null;
}> = ({ kind, title, help, traces }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (canvasRef.current) drawScope(canvasRef.current, traces?.[kind], kind);
  }, [kind, traces]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 4 }} title={help}>
      <div
        style={{
          height: 14,
          lineHeight: '14px',
          fontSize: 10.5,
          fontWeight: 500,
          color: 'var(--er-text-dim)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </div>
      <div style={{ flex: 1, minHeight: 0, background: '#000', position: 'relative' }}>
        <canvas
          ref={canvasRef}
          width={SIZE}
          height={SIZE}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            objectFit: kind === 'vectorscope' ? 'contain' : 'fill',
          }}
        />
      </div>
    </div>
  );
};

export const VideoScopesPanel: React.FC<{ traces: ScopeTraces | null }> = ({ traces }) => {
  const { t } = useI18n();
  return (
    <div
      style={{
        width: 240,
        flexShrink: 0,
        padding: '16px 0',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <ScopeBox kind="waveform" title={t('scopes.waveform')} help={t('scopes.waveformHelp')} traces={traces} />
      <ScopeBox kind="parade" title={t('scopes.parade')} help={t('scopes.paradeHelp')} traces={traces} />
      <ScopeBox kind="vectorscope" title={t('scopes.vectorscope')} help={t('scopes.vectorscopeHelp')} traces={traces} />
    </div>
  );
};
