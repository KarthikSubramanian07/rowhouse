import { follows, tracks, users } from '@rowhouse/db';
import { and, count, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { unauthorized } from '../lib/http.js';
import { catalogFilms } from '../services/films.js';
import type { AppEnv } from '../types.js';

export const feedRoutes = new Hono<AppEnv>();

/** Chronological home feed for a logged-in user: followed creators first. */
feedRoutes.get('/', async (c) => {
  const user = c.get('user');
  if (!user) throw unauthorized('not_authenticated');
  const db = c.get('db');
  const [following, recent, discover] = await Promise.all([
    db.select({ n: count() }).from(follows).where(eq(follows.followerId, user.id)).get(),
    // Joined, not passed as an id list: D1 allows 100 bound parameters.
    db
      .select({
        id: tracks.id,
        title: tracks.title,
        filmSlug: tracks.filmSlug,
        handle: users.handle,
        name: users.displayName,
        durationSeconds: tracks.durationSeconds,
        listenCount: tracks.listenCount,
        createdAt: tracks.createdAt,
      })
      .from(tracks)
      .innerJoin(users, eq(users.id, tracks.creatorId))
      .innerJoin(
        follows,
        and(eq(follows.creatorId, tracks.creatorId), eq(follows.followerId, user.id)),
      )
      .orderBy(desc(tracks.createdAt))
      .limit(30)
      .all(),
    catalogFilms(db, 24),
  ]);
  return c.json({ followingCount: following?.n ?? 0, recent, discover });
});

/** Logged-out discovery surface: trending commentary and the catalog. */
feedRoutes.get('/discover', async (c) => {
  const db = c.get('db');
  const trending = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      filmSlug: tracks.filmSlug,
      handle: users.handle,
      name: users.displayName,
      durationSeconds: tracks.durationSeconds,
      listenCount: tracks.listenCount,
      createdAt: tracks.createdAt,
    })
    .from(tracks)
    .innerJoin(users, eq(users.id, tracks.creatorId))
    .orderBy(desc(tracks.listenCount), desc(tracks.createdAt))
    .limit(24)
    .all();
  const catalog = await catalogFilms(db, 40);
  return c.json({ trending, catalog });
});
