import { describe, expect, it } from 'vitest';
import { profileChanges } from '../src/lib/profile';

describe('profileChanges', () => {
  const saved = { bio: 'my bio', tone: 'comedic' as const };

  it('sends only what was edited', () => {
    expect(profileChanges(saved, { displayName: 'New', bio: 'my bio', tone: 'comedic' })).toEqual({
      displayName: 'New',
    });
    expect(profileChanges(saved, { displayName: 'New', bio: '', tone: 'chaotic' })).toEqual({
      displayName: 'New',
      bio: '',
      tone: 'chaotic',
    });
  });

  it('leaves an unset tone unset', () => {
    const unset = { bio: null, tone: null };
    expect(profileChanges(unset, { displayName: 'New', bio: '', tone: '' })).toEqual({
      displayName: 'New',
    });
  });
});
