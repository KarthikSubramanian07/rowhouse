export interface ChatLine {
  id: number;
  name: string;
  body: string;
  at: number;
}

/** Append a line. The room replays recent chat on every connect, so skip repeats. */
export function addChatLine(lines: ChatLine[], line: ChatLine): ChatLine[] {
  return lines.some((l) => l.id === line.id) ? lines : [...lines.slice(-99), line];
}

/** Wait before reconnect number `attempt` (from 0): 1 s doubling to 30 s, jittered. */
export function reconnectDelayMs(attempt: number, random = Math.random()): number {
  return Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + random / 2);
}
