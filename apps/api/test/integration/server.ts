import { createTestHarness, experimental_readRawConfig } from 'wrangler';
import type { Env } from '../../src/env.js';

export const LOCAL_VARS = {
  APP_ORIGIN: 'http://localhost:4321',
  PUBLIC_API_ORIGIN: 'http://localhost:8787',
  ENVIRONMENT: 'development',
};

/**
 * Boots the real Worker on local D1, KV, Queues and Durable Objects. The R2
 * buckets are commented out in wrangler.jsonc, so they are bound here to cover
 * the storage routes too. `vars` override the production values in that file.
 */
export async function startApi(vars: Record<string, string>) {
  const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' });
  const server = createTestHarness({
    workers: [
      {
        config: {
          ...rawConfig,
          vars: { ...rawConfig.vars, ...vars },
          r2_buckets: [
            { binding: 'AUDIO', bucket_name: 'audio' },
            { binding: 'FINGERPRINTS', bucket_name: 'fingerprints' },
          ],
        },
      },
    ],
  });
  const { url } = await server.listen();
  const worker = server.getWorker<Env>();
  await worker.applyD1Migrations('DB');
  const env = await worker.getEnv();
  let cookie = '';

  const request = (method: string, path: string, body?: unknown, headers = {}) =>
    fetch(new URL(path, url), {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', cookie, ...headers },
      ...(body === undefined
        ? {}
        : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
    });

  return {
    env,
    request,
    async json<T>(method: string, path: string, body?: unknown): Promise<T> {
      const res = await request(method, path, body);
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
      return (await res.json()) as T;
    },
    /** Sign in as the demo creator; later requests carry the cookie. */
    async signIn(): Promise<void> {
      const res = await request('POST', '/auth/dev');
      if (!res.ok) throw new Error(`sign in: ${res.status} ${await res.text()}`);
      cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    },
    async openSocket(sessionId: string, token?: string) {
      const t =
        token ?? (await this.json<{ token: string }>('POST', `/live/${sessionId}/ws-token`)).token;
      const ws = new WebSocket(
        `${url.origin.replace('http', 'ws')}/live/${sessionId}/ws?token=${encodeURIComponent(t)}`,
      );
      const received: { kind: string; viewers?: number; body?: string; name?: string }[] = [];
      ws.addEventListener('message', (e) => received.push(JSON.parse(String(e.data))));
      await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve);
        ws.addEventListener('error', reject);
      });
      return { received, close: () => ws.close(), send: (m: object) => ws.send(JSON.stringify(m)) };
    },
    close: () => server.close(),
  };
}

export type Api = Awaited<ReturnType<typeof startApi>>;
