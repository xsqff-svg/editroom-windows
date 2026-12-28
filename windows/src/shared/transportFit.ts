export type TransportPart = 'total' | 'scopes' | 'meters' | 'edits' | 'loop' | 'zoom' | 'frames' | 'speed';

/** Order in which the bar drops optional pieces as it narrows; the last one goes only when almost nothing is left. */
export const TRANSPORT_PARTS: TransportPart[] = ['total', 'scopes', 'meters', 'edits', 'loop', 'zoom', 'frames', 'speed'];

export const TRANSPORT_GAP = 12;

export interface TransportDims {
  time: number;
  total: number;
  info: number;
  speed: number;
}

export interface TransportOptions {
  scopes?: boolean;
  speed?: boolean;
  /** Optional extra width used by a control shown only in some states (e.g. shuttling badge). */
  extraRight?: number;
}

type Hidden = Set<TransportPart>;

/** Width needed by the pieces that remain in the bar. */
export function transportNeeded(hidden: Hidden | TransportPart[], dims: TransportDims, extraRight = 0): number {
  const out = hidden instanceof Set ? hidden : new Set(hidden);
  const left = dims.time + (out.has('total') ? 0 : 8 + dims.total);
  const middle = 30 + (out.has('frames') ? 0 : 62) + (out.has('edits') ? 0 : 60);
  const right =
    22 + // fullscreen always stays
    (out.has('loop') ? 0 : 6 + 22) +
    (out.has('scopes') ? 0 : 6 + 22) +
    (out.has('speed') ? 0 : 6 + dims.speed) +
    (out.has('zoom') ? 0 : 6 + dims.info) +
    (out.has('meters') ? 0 : extraRight);
  return left + middle + right + TRANSPORT_GAP * 2;
}

/** The first part to go is the first in TRANSPORT_PARTS, each only when what's left still doesn't fit. */
export function transportHidden(width: number, dims: TransportDims, opts: TransportOptions = {}): Hidden {
  const scopesShown = opts.scopes !== false;
  const speedShown = opts.speed !== false;
  const extraRight = opts.extraRight ?? 0;
  const out: Hidden = new Set();
  if (!scopesShown) out.add('scopes');
  if (!speedShown) out.add('speed');
  // Width of the inner content (the bar has 14px padding each side).
  const inner = Math.max(0, width - 28);
  for (const part of TRANSPORT_PARTS) {
    if (out.has(part)) continue;
    if (transportNeeded(out, dims, extraRight) <= inner) break;
    out.add(part);
  }
  return out;
}
