import { expect, it } from 'vitest';
import { fingerprint } from './fingerprint.js';
import { generateReference } from './testing/index.js';

/**
 * Stored fingerprint maps are matched against queries computed later, so the
 * pipeline's output is a file format. If this fails, either the change was not
 * meant to alter fingerprints, or FP.version has to be bumped with it.
 */
it('produces the exact landmarks of fingerprint format version 1', () => {
  const landmarks = fingerprint(generateReference(60, 7), 8000);
  let hash = 0x811c9dc5;
  for (const l of landmarks) {
    for (const v of [l.f1, l.f2, l.dt, l.t]) hash = Math.imul(hash ^ v, 16_777_619) >>> 0;
  }
  expect({ count: landmarks.length, hash }).toEqual({ count: 11_394, hash: 3_117_556_088 });
});
