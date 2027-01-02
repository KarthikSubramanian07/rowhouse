import type { Tone, UpdateProfile } from '@rowhouse/types';

export interface SavedProfile {
  bio: string | null;
  tone: Tone | null;
}

/** The PATCH body: only what was edited, so nothing else is overwritten. */
export function profileChanges(
  saved: SavedProfile,
  form: { displayName: string; bio: string; tone: Tone | '' },
): UpdateProfile {
  return {
    displayName: form.displayName,
    ...(form.bio === (saved.bio ?? '') ? {} : { bio: form.bio }),
    ...(form.tone === '' || form.tone === saved.tone ? {} : { tone: form.tone }),
  };
}
