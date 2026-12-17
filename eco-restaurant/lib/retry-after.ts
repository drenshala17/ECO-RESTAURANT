const DEFAULT_RETRY_AFTER_SECONDS = 5;
const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;

export function parseRetryAfterSeconds(
  headerValue: string | null,
  nowMilliseconds = Date.now(),
): number {
  if (!headerValue) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  const value = headerValue.trim();
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    if (Number.isSafeInteger(seconds)) {
      return Math.max(1, Math.min(MAX_RETRY_AFTER_SECONDS, seconds));
    }
    return MAX_RETRY_AFTER_SECONDS;
  }

  const retryAt = Date.parse(value);
  if (!Number.isFinite(retryAt)) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  const seconds = Math.ceil((retryAt - nowMilliseconds) / 1000);
  return Math.max(1, Math.min(MAX_RETRY_AFTER_SECONDS, seconds));
}
