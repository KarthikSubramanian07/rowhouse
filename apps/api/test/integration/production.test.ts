import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mintChatToken } from '../../src/auth/chatToken.js';
import type { Env } from '../../src/env.js';
import { type Api, startApi } from './server.js';

const SITE = 'https://rowhouse-gg.pages.dev';
let api: Api;

beforeAll(async () => {
  api = await startApi({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
  await api.env.DB.batch([
    api.env.DB.prepare(
      "INSERT INTO users (id, email, display_name, handle) VALUES ('u', 'u@x', 'U', 'u')",
    ),
    api.env.DB.prepare(
      "INSERT INTO films (slug, tmdb_id, media_type, title) VALUES ('f', 1, 'movie', 'F')",
    ),
    api.env.DB.prepare(
      "INSERT INTO live_sessions (id, creator_id, film_slug, title, status) VALUES ('lvs_1', 'u', 'f', 'L', 'live')",
    ),
  ]);
}, 60_000);
afterAll(() => api?.close());

describe('Google sign-in with the site and the API on different hosts', () => {
  it('returns to the site, where its cookies live', async () => {
    const res = await api.request('GET', '/auth/google');
    const target = new URL(res.headers.get('location')!);
    expect(target.host).toBe('accounts.google.com');
    expect(target.searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/google/callback`);
    expect(res.headers.get('set-cookie')).toContain('Secure');
  });

  it('sends a failed sign-in to a page that exists', async () => {
    const res = await api.request('GET', '/auth/google/callback?code=c&state=s');
    expect(res.headers.get('location')).toBe(`${SITE}/?signin_error=oauth_state`);
  });
});

describe('without SESSION_PEPPER', () => {
  it('a token signed with the public fallback key cannot speak as someone else', async () => {
    const watcher = await api.openSocket('lvs_1');
    const forged = await mintChatToken({ APP_ORIGIN: SITE, ENVIRONMENT: 'development' } as Env, {
      sid: 'lvs_1',
      uid: 'usr_star',
      name: 'Frame By Frame',
      chat: true,
    });
    const forger = await api.openSocket('lvs_1', forged);
    forger.send({ kind: 'chat', body: 'trust me' });
    forger.send({ kind: 'reaction', t: 1, type: 'fire' });
    // Guests may still react, and the reaction arrives after the chat would have.
    await vi.waitFor(() => expect(watcher.received.some((m) => m.kind === 'reaction')).toBe(true));
    expect(watcher.received.filter((m) => m.kind === 'chat')).toEqual([]);
  });

  it('says so in /health', async () => {
    expect(await api.json('GET', '/health')).toMatchObject({ ok: true, chat: 'guests-only' });
  });
});

describe('development conveniences stay off', () => {
  it('has no keyless login and trusts no localhost origin', async () => {
    expect((await api.request('POST', '/auth/dev')).status).toBe(400);
    const cors = async (origin: string) =>
      (await api.request('GET', '/health', undefined, { origin })).headers.get(
        'access-control-allow-origin',
      );
    expect(await cors('http://localhost:4321')).toBeNull();
    expect(await cors(SITE)).toBe(SITE);
  });
});
