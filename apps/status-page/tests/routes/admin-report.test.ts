import { expect, it, vi } from 'vite-plus/test';
import { accessConfig } from '@flarewatch/config/access';
import type { Identity } from '@/lib/auth/access';
import { passwordIdentity } from '@/lib/operator.server';
import { Route } from '@/routes/api/admin/report';
import { authMiddlewareServer } from '@/server/auth-middleware';
import { buildAuthSecret } from '../helpers/auth-secret';
import { stubMonitorWorker } from '../helpers/bindings';
import { restoreAfterEach } from '../helpers/config';
import { memoryKv } from '../helpers/kv';

type Handler = (ctx: { request: Request }) => Promise<Response>;

const ADMIN_SECRET = await buildAuthSecret('ops', 's3cret');
const OPS_AUTH = { Authorization: `Basic ${btoa('ops:s3cret')}` };
const WEEK = JSON.stringify({ week: '2026-12-14' });

const SESSION = { Cookie: 'flarewatch_admin_session=me', Origin: 'https://status.test' };

restoreAfterEach(accessConfig, ['providers', 'members']);

function stubEnv(answer = () => Response.json({ sent: 1, failed: 0 }), identity?: Identity) {
  const worker = vi.fn(async (_input: string, _init?: RequestInit) => answer());
  let calls = 0;
  stubMonitorWorker(worker, {
    FLAREWATCH_ADMIN_BASIC_AUTH: ADMIN_SECRET,
    LOGIN_RATE_LIMIT: { limit: async () => ({ success: ++calls <= 5 }) },
    FLAREWATCH_STATE: memoryKv(
      identity ? { 'admin_session:me': JSON.stringify({ createdAt: 1, ip: null, identity }) } : {},
    ),
  });
  return worker;
}

/** The request as the app serves it: the auth middleware first, then the route. */
async function post(
  body = WEEK,
  headers: Record<string, string> = OPS_AUTH,
  pathname = '/api/admin/report',
): Promise<Response> {
  const request = new Request(`https://status.test${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers },
    body,
  });
  const options = Route.options as { server?: { handlers?: Record<string, Handler> } };
  const handler = options.server?.handlers?.POST;
  if (!handler) throw new Error('POST handler not found on the report route');
  return (await authMiddlewareServer({
    request,
    pathname,
    next: () => handler({ request }),
  } as never)) as Response;
}

it('asks the monitor worker to email the week', async () => {
  const worker = stubEnv();
  const response = await post();
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({ sent: 1, failed: 0 });
  expect(worker).toHaveBeenCalledWith('https://internal/report/email?week=2026-12-14', {
    method: 'POST',
  });
});

it.each([
  ['no sign-in', {}, 401],
  ['another origin', { ...OPS_AUTH, Origin: 'https://evil.test' }, 403],
])('refuses %s without sending', async (_name, headers, status) => {
  const worker = stubEnv();
  expect((await post(WEEK, headers)).status).toBe(status);
  expect(worker).not.toHaveBeenCalled();
});

it.each(['{}', '{"week":"last"}', '{"week":"2026-12-14","to":"x@evil.test"}', 'week'])(
  'refuses the body %s without sending',
  async (body) => {
    const worker = stubEnv();
    expect((await post(body)).status).toBe(400);
    expect(worker).not.toHaveBeenCalled();
  },
);

// The router serves the route at each of these spellings.
it.each(['/api/admin/report', '/api/admin/report/', '/api/admin/REPORT/'])(
  "refuses a signed-in operator's sixth call in a minute at %s",
  async (pathname) => {
    const worker = stubEnv(undefined, await passwordIdentity(ADMIN_SECRET));
    const call = () => post(WEEK, SESSION, pathname);
    for (let count = 1; count <= 5; count++) expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
    expect(worker).toHaveBeenCalledTimes(5);
  },
);

it('refuses a member without sending', async () => {
  accessConfig.providers = [
    { id: 'pocket-id', name: 'Pocket ID', issuer: 'https://id.test', clientId: 'fw' },
  ];
  accessConfig.members = ['member@example.com'];
  const worker = stubEnv(undefined, {
    kind: 'provider',
    provider: 'pocket-id',
    name: 'Member',
    email: 'member@example.com',
    emailVerified: true,
    groups: [],
  });
  expect((await post(WEEK, SESSION)).status).toBe(401);
  expect(worker).not.toHaveBeenCalled();
});

it.each([
  [400, 'No email channel gets any of the monitors. Check notification.email.'],
  [404, 'Unknown week'],
])('passes on a %i refusal', async (status, error) => {
  stubEnv(() => Response.json({ error }, { status }));
  const response = await post();
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toEqual({ error });
});

// An older monitor worker has no such route and answers a plain 404.
it.each([
  ['an older monitor worker', () => new Response('Not Found', { status: 404 })],
  ['an answer without counts', () => Response.json({ sent: 'one' })],
])('answers 500 on %s', async (_name, answer) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  stubEnv(answer);
  expect((await post()).status).toBe(500);
});
