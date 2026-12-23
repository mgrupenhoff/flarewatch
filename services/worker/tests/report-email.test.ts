import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { NotificationConfig, WorkerConfig } from '@flarewatch/shared';
import { createMonitor } from '@flarewatch/shared/testing/monitors';
import type { Env } from '../src/env';
import Worker from '../src/index';
import type { AlertEmailMessage } from '../src/notifications/email';
import { createHub, hubNamespace } from './helpers/hub';
import { createWorkerDeps } from './helpers/worker-deps';

const NOW = Date.UTC(2026, 11, 22, 17);
const email = { from: 'alerts@example.test', to: 'ops@example.test' };
const monitor = createMonitor({ id: 'api', name: 'API', target: 'https://api.example.com' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deployment(notification: NotificationConfig, send = async () => {}) {
  const { hub, db } = createHub();
  const up = { location: 'AMS', result: { ok: true as const, latency: 12 } };
  const down = { location: 'AMS', result: { ok: false as const, error: 'HTTP 503' } };
  // One hour down on December 9, in the week before the latest.
  hub.record(Date.UTC(2026, 11, 1) / 1000, [{ monitor, check: up }]);
  hub.record(Date.UTC(2026, 11, 9, 10) / 1000, [{ monitor, check: down }]);
  hub.record(Date.UTC(2026, 11, 9, 11) / 1000, [{ monitor, check: up }]);
  const sent: AlertEmailMessage[] = [];
  const env: Env = {
    MONITOR_HUB: hubNamespace(hub),
    PUBLIC_ORIGIN: 'https://status.example.com',
    ALERT_EMAIL: {
      send: async (message) => {
        await send();
        sent.push(message);
      },
    },
  };
  const config: WorkerConfig = { monitors: [monitor], notification };
  return {
    sent,
    env,
    /** The scheduled report of the week ending at `end` already went out. */
    reported: (end: number) =>
      db.prepare("INSERT INTO meta (key, value) VALUES ('weekly_report', ?)").run(String(end)),
    view: vi.spyOn(hub, 'view'),
    guard: () => db.prepare("SELECT value FROM meta WHERE key = 'weekly_report'").all(),
    post: (query: string) =>
      Worker.fetch(
        new Request(`https://internal/report/email${query}`, { method: 'POST' }),
        env,
        {} as ExecutionContext,
        createWorkerDeps(config),
      ),
  };
}

it('emails the asked-for week and leaves the weekly schedule alone', async () => {
  const d = deployment({ email });

  const response = await d.post('?week=2026-12-07');

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({ sent: 1, failed: 0 });
  expect(d.sent).toHaveLength(1);
  expect(d.sent[0]?.subject).toBe('📊 FlareWatch weekly report: Dec 7 – Dec 13');
  expect(d.sent[0]?.text).toContain('1h 0m down over 1 incident');
  expect(d.sent[0]?.html).toContain('https://status.example.com/report?week=2026-12-07');
  expect(d.guard()).toEqual([]);
});

it('sends a week the scheduled email already covered', async () => {
  const d = deployment({ email });
  const end = Date.UTC(2026, 11, 21) / 1000;
  d.reported(end);

  await d.post('?week=2026-12-14');

  expect(d.sent).toHaveLength(1);
  expect(d.guard()).toEqual([{ value: String(end) }]);
});

it('counts a channel whose email fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const d = deployment({ email }, async () => {
    throw new Error('rejected');
  });
  await expect((await d.post('?week=2026-12-14')).json()).resolves.toEqual({ sent: 0, failed: 1 });
});

it.each(['', '?week=2026-12-15', '?week=2026-12-21', '?week=2026-08-03'])(
  'refuses the week in %j',
  async (query) => {
    const d = deployment({ email });
    const response = await d.post(query);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'Unknown week' });
    expect(d.sent).toEqual([]);
  },
);

it.each<[string, NotificationConfig]>([
  ['no email channel', {}],
  ['a channel that routes no monitor', { email: { ...email, monitors: [] } }],
])('says why with %s', async (_name, notification) => {
  const d = deployment(notification);
  const response = await d.post('?week=2026-12-14');
  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toEqual({
    error: 'No email channel gets any of the monitors. Check notification.email.',
  });
  expect(d.view).not.toHaveBeenCalled();
});

it('says why without the email binding', async () => {
  const d = deployment({ email });
  delete d.env.ALERT_EMAIL;
  const response = await d.post('?week=2026-12-14');
  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toEqual({
    error: 'The monitor worker has no ALERT_EMAIL binding.',
  });
});
