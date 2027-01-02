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
