import { describe, expect, it } from 'vitest';
import { addChatLine, type ChatLine, reconnectDelayMs } from '../src/lib/live-room';

describe('live room', () => {
  const line = (id: number): ChatLine => ({ id, name: 'a', body: 'b', at: 0 });

  it('does not repeat messages replayed after a reconnect', () => {
    let lines: ChatLine[] = [];
    for (const id of [1, 2, 1, 2, 3]) lines = addChatLine(lines, line(id));
    expect(lines.map((l) => l.id)).toEqual([1, 2, 3]);
  });

  it('keeps the last 100 messages', () => {
    let lines: ChatLine[] = [];
    for (let id = 1; id <= 150; id++) lines = addChatLine(lines, line(id));
    expect(lines).toHaveLength(100);
    expect(lines[0]?.id).toBe(51);
  });

  it('backs off between reconnects, up to 30 seconds', () => {
    expect([0, 1, 2, 3].map((n) => reconnectDelayMs(n, 1))).toEqual([1000, 2000, 4000, 8000]);
    expect(reconnectDelayMs(50, 1)).toBe(30_000);
    expect(reconnectDelayMs(50, 0)).toBe(15_000);
  });
});
