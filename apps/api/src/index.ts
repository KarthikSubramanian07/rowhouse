/**
 * Rowhouse backend Worker: Hono API, ChatRoom Durable Object, queue consumer, and
 * cron. Runs on mock adapters with zero secrets. The public web app
 * (rowhouse-gg.pages.dev) proxies /api/* here server-side so session cookies stay
 * first-party; this Worker is the backend behind that proxy.
 */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { canProveIdentity } from './auth/chatToken.js';
import { withContext } from './auth/middleware.js';
import { handleScheduled } from './cron.js';
import { describeProviders, type Env, isDevEnvironment, type JobMessage } from './env.js';
import { AppError } from './lib/http.js';
import { handleQueue } from './queue.js';
import { authRoutes } from './routes/auth.js';
import { creatorRoutes } from './routes/creators.js';
import { feedRoutes } from './routes/feed.js';
import { filmRoutes } from './routes/films.js';
import { liveRoutes } from './routes/live.js';
import { ogRoutes } from './routes/og.js';
import { pushRoutes } from './routes/push.js';
import { reportRoutes } from './routes/reports.js';
import { trackRoutes } from './routes/tracks.js';
import { watchlistRoutes } from './routes/watchlist.js';
import type { AppEnv } from './types.js';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header('Permissions-Policy', 'camera=(), geolocation=()');
});

app.use('*', (c, next) =>
  cors({
    origin: isDevEnvironment(c.env)
      ? [c.env.APP_ORIGIN, 'http://localhost:4321', 'http://localhost:8788']
      : c.env.APP_ORIGIN,
    credentials: true,
  })(c, next),
);
app.use('*', withContext);

app.get('/health', (c) =>
  c.json({
    ok: true,
    providers: describeProviders(c.env),
    chat: canProveIdentity(c.env) ? 'signed-in' : 'guests-only',
  }),
);

app.route('/auth', authRoutes);
app.route('/films', filmRoutes);
app.route('/tracks', trackRoutes);
app.route('/creators', creatorRoutes);
app.route('/watchlist', watchlistRoutes);
app.route('/live', liveRoutes);
app.route('/feed', feedRoutes);
app.route('/push', pushRoutes);
app.route('/reports', reportRoutes);
app.route('/og', ogRoutes);

app.notFound((c) => c.json({ error: 'not_found' }, 404));

app.onError((err, c) => {
  if (err instanceof AppError) return c.json({ error: err.code, message: err.message }, err.status);
  if (err instanceof HTTPException)
    return c.json({ error: 'http_error', message: err.message }, err.status);
  console.error('unhandled_error', err);
  return c.json({ error: 'internal_error' }, 500);
});

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
    await handleQueue(batch, env);
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    await handleScheduled(event, env);
  },
};

export { ChatRoom } from './durable/ChatRoom.js';
