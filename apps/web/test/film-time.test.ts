import { describe, expect, it } from 'vitest';
import { filmSeconds, parseTimecode } from '../src/lib/film-time';

describe('film time', () => {
  it('reads m:ss and h:mm:ss, and nothing else', () => {
    expect(parseTimecode('14:32')).toBe(872);
    expect(parseTimecode(' 2:00:00 ')).toBe(7200);
    for (const bad of ['', '14', '1:2:3:4', 'a:b', '1:x:3', '-1:20']) {
      expect(parseTimecode(bad)).toBeNull();
    }
  });

  it('uses the real runtime of the film', () => {
    expect(filmSeconds({ runtimeMinutes: 147 })).toBe(8820);
    expect(filmSeconds({ runtimeMinutes: null })).toBe(5400);
    expect(filmSeconds(null)).toBe(5400);
  });
});
