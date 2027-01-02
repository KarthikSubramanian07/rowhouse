import { createDb } from '@rowhouse/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildProviders } from '../../src/adapters/index.js';
import type { Env } from '../../src/env.js';
import { handleQueue } from '../../src/queue.js';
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

describe('GET /live/mine', () => {
  it("lists only the creator's own open sessions", async () => {
    const live = await goLive();
    const scheduled = await schedule();
    const ended = await goLive();
    await api.json('POST', `/live/${ended}/end`);
    await run(
      "INSERT INTO users (id, email, display_name, handle) VALUES ('other', 'o@x', 'Other', 'other')",
    );
    await run(
      `INSERT INTO live_sessions (id, creator_id, film_slug, title, status)
       VALUES ('theirs', 'other', ?, 'x', 'live')`,
      FILM,
    );
    await run(
      `INSERT INTO live_sessions (id, creator_id, film_slug, title, status, scheduled_for)
       VALUES ('abandoned', ?, ?, 'x', 'scheduled', ?)`,
      demoId,
      FILM,
      now() - 48 * HOUR,
    );
    const { sessions } = await api.json<{ sessions: { id: string; status: string }[] }>(
      'GET',
      '/live/mine',
    );
    expect(sessions).toContainEqual(expect.objectContaining({ id: live, status: 'live' }));
    expect(sessions).toContainEqual(
      expect.objectContaining({ id: scheduled, status: 'scheduled' }),
    );
    expect(sessions.map((s) => s.id)).not.toContain(ended);
    expect(sessions.map((s) => s.id)).not.toContain('theirs');
    expect(sessions.map((s) => s.id)).not.toContain('abandoned');
    expect((await api.request('GET', '/live/mine', undefined, { cookie: '' })).status).toBe(401);
  });
});

describe('PATCH /creators/me', () => {
  const me = async () =>
    (
      await api.json<{ creator: { name: string; bio: string | null; tone: string | null } }>(
        'GET',
        '/creators/demo',
      )
    ).creator;

  it('changes only the fields that were sent', async () => {
    await api.json('PATCH', '/creators/me', { displayName: 'A', bio: 'my bio', tone: 'comedic' });
    await api.json('PATCH', '/creators/me', { displayName: 'B' });
    expect(await me()).toMatchObject({ name: 'B', bio: 'my bio', tone: 'comedic' });
    await api.json('PATCH', '/creators/me', { displayName: 'B', bio: '' });
    expect(await me()).toMatchObject({ bio: null, tone: 'comedic' });
  });
});

async function createTrack() {
  const body = { filmSlug: FILM, title: 'Take', durationSeconds: 60 };
  return (await api.json<{ trackId: string }>('POST', '/tracks', body)).trackId;
}

describe('listen counts', () => {
  it('counts one full listen once', async () => {
    const id = await createTrack();
    await api.json('POST', `/tracks/${id}/listen`, { completed: false });
    await api.json('POST', `/tracks/${id}/listen`, { completed: true });
    const { track } = await api.json<{ track: object }>('GET', `/tracks/${id}`);
    expect(track).toMatchObject({ listenCount: 1, completionRate: 1 });
  });
});

describe('audio ranges', () => {
  const audio = Uint8Array.from({ length: 1000 }, (_, i) => i % 256);
  let path: string;
  beforeAll(async () => {
    path = `/tracks/${await createTrack()}/audio`;
    const put = await api.request('PUT', path, audio, { 'content-type': 'audio/mpeg' });
    expect(put.status).toBe(200);
  });

  it.each([
    ['bytes=0-', 206, 'bytes 0-999/1000', 1000, 0],
    ['bytes=100-199', 206, 'bytes 100-199/1000', 100, 100],
    ['bytes=990-5000', 206, 'bytes 990-999/1000', 10, 990],
    ['bytes=-10', 206, 'bytes 990-999/1000', 10, 990],
    ['bytes=-5000', 206, 'bytes 0-999/1000', 1000, 0],
    ['bytes=50-10', 200, null, 1000, 0],
    ['bytes=0-1,5-6', 200, null, 1000, 0],
    ['bytes=-', 200, null, 1000, 0],
  ])('%s', async (range, status, contentRange, length, start) => {
    const res = await api.request('GET', path, undefined, { range });
    expect(res.status).toBe(status);
    expect(res.headers.get('content-range')).toBe(contentRange);
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body).toEqual(audio.slice(start, start + length));
  });

  it.each(['bytes=5000-', 'bytes=1000-', 'bytes=-0'])('%s is unsatisfiable', async (range) => {
    const res = await api.request('GET', path, undefined, { range });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */1000');
  });
});

describe('with more than 100 follows', () => {
  beforeAll(async () => {
    await run(
      `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 101)
       INSERT INTO users (id, email, display_name, handle)
       SELECT 'u' || i, 'u' || i || '@x', 'U', 'fan' || i FROM c`,
    );
  });

  it('GET /feed returns the newest followed tracks', async () => {
    await run(
      "INSERT INTO follows (follower_id, creator_id) SELECT ?, id FROM users WHERE handle LIKE 'fan%'",
      demoId,
    );
    await run(
      `INSERT INTO tracks (id, film_slug, creator_id, title, audio_key, duration_seconds)
       VALUES ('followed', ?, 'u101', 'Followed', 'k', 60), ('stranger', ?, ?, 'Own', 'k', 60)`,
      FILM,
      FILM,
      demoId,
    );
    const feed = await api.json<{ followingCount: number; recent: { id: string }[] }>(
      'GET',
      '/feed',
    );
    expect(feed.followingCount).toBe(101);
    expect(feed.recent.map((t) => t.id)).toEqual(['followed']);
  });

  it('going live notifies every follower', async () => {
    await run(
      "INSERT INTO follows (follower_id, creator_id) SELECT id, ? FROM users WHERE handle LIKE 'fan%'",
      demoId,
    );
    await run(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
       SELECT 's' || id, id, 'https://push.example/' || id, 'k', 'a' FROM users
       WHERE handle LIKE 'fan%' OR id = ?`,
      demoId,
    );
    const ack = vi.fn();
    const retry = vi.fn();
    const sent = vi.spyOn(console, 'log').mockImplementation(() => {});
    const message = { body: { type: 'notify_live', liveSessionId: await goLive() }, ack, retry };
    await handleQueue({ messages: [message] } as never, { ...LOCAL_VARS, DB: api.env.DB } as never);
    sent.mockRestore();
    expect(retry).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalled();
  });
});

describe('push subscriptions', () => {
  it('moves to whoever subscribed last on that browser, with the new keys', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/shared-browser';
    await run(
      "INSERT INTO users (id, email, display_name, handle) VALUES ('prev', 'p@x', 'Prev', 'prev')",
    );
    await run(
      "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES ('sub_prev', 'prev', ?, 'old', 'old')",
      endpoint,
    );
    await api.json('POST', '/push/subscribe', { endpoint, keys: { p256dh: 'new', auth: 'new' } });
    expect(
      await first(
        'SELECT user_id, p256dh, auth FROM push_subscriptions WHERE endpoint = ?',
        endpoint,
      ),
    ).toEqual({ user_id: demoId, p256dh: 'new', auth: 'new' });
  });
});

describe('GET /auth/me', () => {
  it('renews the session cookie so active visitors stay signed in', async () => {
    const res = await api.request('GET', '/auth/me');
    expect(res.headers.get('set-cookie')).toMatch(/^rh_session=ses_.*Max-Age=2592000/);
    const anonymous = await api.request('GET', '/auth/me', undefined, { cookie: '' });
    expect(anonymous.headers.get('set-cookie')).toBeNull();
  });
});

describe('POST /films/link', () => {
  const link = (tmdbId: number) =>
    api.request('POST', '/films/link', { tmdbId, mediaType: 'movie' });

  it('returns the stored film', async () => {
    const res = await link(1018);
    expect(await res.json()).toMatchObject({ film: { slug: FILM, tmdbId: 1018 } });
  });

  it('refuses a film whose page address already belongs to another film', async () => {
    await run(
      "INSERT INTO films (slug, tmdb_id, media_type, title) VALUES ('parasite', 1, 'movie', 'Parasite')",
    );
    const res = await link(496243);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'film_title_taken' });
  });
});

describe('viewer count', () => {
  it('drops when someone leaves', async () => {
    const id = await goLive();
    const a = await api.openSocket(id);
    const b = await api.openSocket(id);
    const latest = () => a.received.filter((m) => m.kind === 'presence').at(-1)?.viewers;
    await vi.waitFor(() => expect(latest()).toBe(2));
    b.close();
    await vi.waitFor(() => expect(latest()).toBe(1));
    a.close();
  });
});
