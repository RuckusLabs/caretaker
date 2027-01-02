import postgres from 'npm:postgres@3.4.8';
import webpush from 'web-push';
import { body, handlers } from '../../../server/api.js';
import { check } from '../../../server/auth.js';
import { postgresStore } from '../../../server/postgres.js';

const webOrigin = 'https://ruckuslabs.co';
const db = postgres(Deno.env.get('SUPABASE_DB_URL'), {
  prepare: false,
  max: 2,
  connect_timeout: 8,
  idle_timeout: 15,
  types: { millis: { to: 20, from: [20], serialize: String, parse: Number } },
});
const mailKey = Deno.env.get('CARETAKER_MAIL_KEY');

// Do network I/O only after commit. A push-provider failure cannot undo a clock event.
async function deliver([subscription, payload, options]) {
  try {
    const push = webpush.generateRequestDetails(subscription, payload, options);
    const result = await fetch(push.endpoint, {
      method: 'POST',
      headers: push.headers,
      body: push.body,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    await result.body?.cancel();
    if ([404, 410].includes(result.status))
      await db`delete from caretaker.subscriptions where endpoint=${subscription.endpoint} and subscription=${JSON.stringify(subscription)}`;
    else if (!result.ok) console.warn('Push rejected', result.status);
    return result.ok;
  } catch {
    console.warn('Push provider unavailable');
    return false;
  }
}

Deno.serve(async (request) => {
  const { pathname, searchParams } = new URL(request.url);
  const path = pathname.match(/^\/caretaker\/api\/([a-z-]+)$/)?.[1];
  const { method } = request;
  const origin = request.headers.get('origin');
  const headers = {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  const json = (value, status = 200) => Response.json(value, { headers, status });
  const web = origin === webOrigin;
  if (web) {
    headers['Access-Control-Allow-Origin'] = webOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-Caretaker-Device';
    headers['Access-Control-Max-Age'] = '600';
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers });
  }
  try {
    check(path, 'Unknown endpoint.', 404);
    const worker = path === 'tick' || path === 'mail';
    check(worker ? !origin && method === 'POST' : web, 'Invalid origin.', 403);
    check(
      method === 'GET' || (method === 'POST' && request.headers.get('content-type') === 'application/json'),
      'Invalid request.',
      400,
    );
    const authorization = request.headers.get('authorization') || '';
    if (path === 'mail') check(mailKey && authorization === 'Bearer ' + mailKey, 'Forbidden.', 403);
    if (path === 'tick') check(authorization.length > 20, 'Forbidden.', 403);
    const input = method === 'GET' ? {} : await body(request.body ?? []);
    const req = {
      method,
      headers: Object.fromEntries(request.headers),
      socket: {
        remoteAddress:
          request.headers.get('cf-connecting-ip') ||
          request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ||
          'unknown',
      },
    };
    const deliveries = [];
    const result = await db.begin(async (tx) => {
      await tx.unsafe('SET LOCAL search_path=caretaker,pg_catalog');
      if (path === 'tick') {
        const [job] =
          await tx`SELECT 1 FROM vault.decrypted_secrets WHERE name='caretaker_worker' AND 'Bearer '||decrypted_secret=${authorization}`;
        check(job, 'Forbidden.', 403);
      }
      // One household. Serialize mutations, including schedule expansion on calendar reads.
      await tx`SELECT pg_advisory_xact_lock(6482101)`;
      const store = postgresStore((text, args) => tx.unsafe(text, args));
      check(await store.one('SELECT 1 FROM users WHERE admin=1'), 'Preparing Caretaker. Try again shortly.', 503);
      const { api, notifications } = await handlers(store, {
        webOrigin,
        secure: true,
        mailKey,
        subject: webOrigin + '/caretaker/',
        send: async (...args) => {
          deliveries.push(args);
        },
      });
      if (path === 'tick') {
        await notifications.tick();
        return { data: { ok: true } };
      }
      try {
        return { data: await api(path, searchParams, req, {}, input) };
      } catch (error) {
        // Persist rate limits for unsuccessful sign-ins, roll back failed application changes.
        if (['identify', 'login', 'admin-login'].includes(path) && [400, 401, 403, 429].includes(error.status))
          return { data: { error: error.message }, status: error.status };
        throw error;
      }
    });
    // A manual device check can wait for provider acceptance. Normal care
    // actions and clock events always return immediately after commit.
    if (path === 'test-push' && deliveries.length) return json({ accepted: await deliver(deliveries[0]) });
    if (deliveries.length) EdgeRuntime.waitUntil(Promise.all(deliveries.map(deliver)));
    return json(result.data, result.status);
  } catch (error) {
    if (error.status && error.status >= 400 && error.status <= 599)
      return json({ error: error.message }, error.status);
    console.error('Caretaker request failed', path, error.code || error.name);
    return json({ error: 'Unable to save or load data. Please try again.' }, 500);
  }
});
