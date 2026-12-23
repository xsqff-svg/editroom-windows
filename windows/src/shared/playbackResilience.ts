/**
 * Delay before retrying a failed preview audio reader/media element. Mirrors
 * the macOS upstream AudioStream.retryLater backoff: 50ms at first, then
 * 250ms doubling up to 4s for a file that keeps failing.
 */
export function audioRetryDelay(failuresBefore: number): number {
  if (!Number.isFinite(failuresBefore) || failuresBefore <= 0) return 50;
  return Math.min(4000, 250 * Math.pow(2, Math.min(Math.floor(failuresBefore), 5) - 1));
}
