import { createDb } from '@rowhouse/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildProviders } from '../../src/adapters/index.js';
import type { Env } from '../../src/env.js';
import { assembleLiveSession } from '../../src/services/live.js';
import { type Api, LOCAL_VARS, startApi } from './server.js';

const FILM = 'mulholland-drive';
const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);

let api: Api;
let demoId: string;

beforeAll(async () => {
  api = await startApi(LOCAL_VARS);
  await api.signIn();
  demoId = (await api.json<{ user: { id: string } }>('GET', '/auth/me')).user.id;
}, 60_000);
afterAll(() => api?.close());

const run = (sql: string, ...params: unknown[]) =>
  api.env.DB.prepare(sql)
    .bind(...params)
    .run();
const first = <T>(sql: string, ...params: unknown[]) =>
  api.env.DB.prepare(sql)
    .bind(...params)
    .first<T>();

async function schedule(title = 'Watch-along') {
  const body = { filmSlug: FILM, title, scheduledFor: now() + 60 };
  return (await api.json<{ id: string }>('POST', '/live', body)).id;
}

/** A session that has been live for two hours. */
async function goLive() {
  const id = await schedule();
  await api.json('POST', `/live/${id}/start`);
  await run('UPDATE live_sessions SET started_at = ? WHERE id = ?', now() - 2 * HOUR, id);
  return id;
}

describe('ending a live session', () => {
  it('saves every reaction marker when the room reacted at many moments', async () => {
    const id = await goLive();
    for (let s = 0; s < 3; s++) {
      const socket = await api.openSocket(id);
      for (let i = 0; i < 12; i++) {
        socket.send({ kind: 'reaction', t: (s * 12 + i) * 10, type: 'fire' });
      }
      await vi.waitFor(() =>
        expect(socket.received.filter((m) => m.kind === 'reaction')).toHaveLength(12),
      );
      socket.close();
    }
    const end = await api.json<{ trackId: string; markerCount: number }>('POST', `/live/${id}/end`);
    expect(end.markerCount).toBe(36);
    const track = await api.json<{ markers: unknown[] }>('GET', `/tracks/${end.trackId}`);
    expect(track.markers).toHaveLength(36);
    expect(track.markers).toContainEqual({ t: 351, type: 'fire', count: 1 });
  });

  it('saves a room at its 20,000 reaction cap', async () => {
    const id = await goLive();
    await run('UPDATE live_sessions SET started_at = ? WHERE id = ?', now() - 11 * HOUR, id);
    const types = ['fire', 'laugh', 'cry', 'shock'];
    const reactions = Array.from({ length: 20_000 }, (_, i) => ({
      t: Math.floor(i / 4) * 2,
      type: types[i % 4],
    }));
    const env = {
      ...LOCAL_VARS,
      CHAT: {
        idFromName: () => 'room',
        get: () => ({ fetch: async () => Response.json({ reactions, peakViewers: 9 }) }),
      },
    } as unknown as Env;
    const result = await assembleLiveSession(createDb(api.env.DB), buildProviders(env), env, id);
    expect(result.markerCount).toBe(20_000);
    const saved = await first<{ rows: number; total: number }>(
      'SELECT count(*) AS rows, sum(count) AS total FROM reaction_markers WHERE track_id = ?',
      result.trackId,
    );
    expect(saved).toEqual({ rows: 20_000, total: 20_000 });
  });

  it('leaves nothing behind when saving fails, and keeps the first end time', async () => {
    const id = await goLive();
    await run(
      "CREATE TRIGGER refuse BEFORE INSERT ON chapters BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    expect((await api.request('POST', `/live/${id}/end`)).status).toBe(500);
    await run('DROP TRIGGER refuse');
    expect(
      await first('SELECT count(*) AS n FROM tracks WHERE live_session_id = ?', id),
    ).toMatchObject({ n: 0 });

    const endedAt = now() - HOUR;
    await run('UPDATE live_sessions SET ended_at = ? WHERE id = ?', endedAt, id);
    const { trackId } = await api.json<{ trackId: string }>('POST', `/live/${id}/end`);
    expect(
      await first('SELECT status, ended_at, track_id FROM live_sessions WHERE id = ?', id),
    ).toEqual({ status: 'ended', ended_at: endedAt, track_id: trackId });
  });
});

describe('GET /live/now', () => {
  it('keeps live rooms and upcoming sessions when old scheduled ones pile up', async () => {
    const live = await goLive();
    const upcoming = await schedule();
    await run(
      `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 40)
       INSERT INTO live_sessions (id, creator_id, film_slug, title, status, scheduled_for)
       SELECT 'stale' || i, ?, ?, 'never started', 'scheduled', 1000 + i FROM c`,
      demoId,
      FILM,
    );
    const res = await api.json<{ live: { id: string }[]; upcoming: { id: string }[] }>(
      'GET',
      '/live/now',
    );
    expect(res.live.map((s) => s.id)).toContain(live);
    expect(res.upcoming.map((s) => s.id)).toContain(upcoming);
    expect(res.upcoming.some((s) => s.id.startsWith('stale'))).toBe(false);
  });
});
