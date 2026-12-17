const MAX_CRON_SECRET_BYTES = 512;
const WEAK_SECRET_MARKERS = [
  "changeme",
  "change-me",
  "your-secret",
  "replace-me",
  "placeholder",
  "example-secret",
  "test-secret",
  "secret",
  "password",
  "default",
  "qwerty",
  "letmein",
  "123456",
];

function hasRepeatedPattern(value: string): boolean {
  for (let length = 1; length <= Math.floor(value.length / 2); length += 1) {
    if (
      value.length % length === 0 &&
      value === value.slice(0, length).repeat(value.length / length)
    ) {
      return true;
    }
  }

  return false;
}

function hasLongSequentialRun(value: string): boolean {
  let ascendingRun = 1;
  let descendingRun = 1;

  for (let index = 1; index < value.length; index += 1) {
    const difference =
      value.charCodeAt(index) - value.charCodeAt(index - 1);
    ascendingRun = difference === 1 ? ascendingRun + 1 : 1;
    descendingRun = difference === -1 ? descendingRun + 1 : 1;
    if (ascendingRun >= 8 || descendingRun >= 8) {
      return true;
    }
  }

  return false;
}

export function isStrongCronSecret(secret: string): boolean {
  const byteLength = Buffer.byteLength(secret, "utf8");
  const normalized = secret.toLowerCase();

  return (
    byteLength >= 32 &&
    byteLength <= MAX_CRON_SECRET_BYTES &&
    !/\s/.test(secret) &&
    new Set(secret).size >= 16 &&
    !hasRepeatedPattern(secret) &&
    !hasLongSequentialRun(secret) &&
    !WEAK_SECRET_MARKERS.some((marker) => normalized.includes(marker))
  );
}
