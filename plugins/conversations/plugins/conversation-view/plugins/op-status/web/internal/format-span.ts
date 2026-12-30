const two = (n: number): string => String(n).padStart(2, "0");

/** A span to the second, whatever its length: `45s`, `7m 13s`, `1h 05m 09s`. */
export function formatSpan(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${two(s % 60)}s`;
  return `${Math.floor(m / 60)}h ${two(m % 60)}m ${two(s % 60)}s`;
}
