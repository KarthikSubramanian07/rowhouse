/** Parse "14:32" or "1:02:03" into seconds; null when it is not a timecode. */
export function parseTimecode(text: string): number | null {
  const m = /^(?:(\d+):)?(\d+):(\d+)$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const DEFAULT_RUNTIME_MINUTES = 90;

export function filmSeconds(film: { runtimeMinutes: number | null } | null): number {
  return (film?.runtimeMinutes || DEFAULT_RUNTIME_MINUTES) * 60;
}
