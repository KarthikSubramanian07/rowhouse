import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../src/lib/client';

afterEach(() => vi.unstubAllGlobals());

it('reports the HTTP status, so callers can tell "sign in first" from other errors', async () => {
  const body = { error: 'unauthorized', message: 'unauthorized' };
  vi.stubGlobal('fetch', async () => Response.json(body, { status: 401 }));
  await expect(api('/creators/x/follow')).rejects.toMatchObject({
    status: 401,
    message: 'unauthorized',
  });
});
