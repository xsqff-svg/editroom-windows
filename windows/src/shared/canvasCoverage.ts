/**
 * A layer covers the preview canvas only when its fitted quad reaches every
 * edge. Compare the decoded frame dimensions (through aspectScaleX/Y) rather
 * than the asset's aspect ratio: a clip can match within a rounded percentage
 * and still leave a row or column exposed.
 *
 * The vertex shader places the quad at [-scale + 2*offset, scale + 2*offset]
 * on each axis, so covering [-1, 1] requires scale >= 1 + 2 * |offset|.
 */
export function layerCoversCanvas(
  scaleX: number,
  scaleY: number,
  offsetX = 0,
  offsetY = 0
): boolean {
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) return false;
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return false;
  if (scaleX <= 0 || scaleY <= 0) return false;
  return scaleX >= 1 + 2 * Math.abs(offsetX) && scaleY >= 1 + 2 * Math.abs(offsetY);
}
