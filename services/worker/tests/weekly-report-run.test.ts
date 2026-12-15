import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { Fetcher, NotificationConfig } from '@flarewatch/shared';
import type { AlertEmailMessage } from '../src/notifications/email';
import { runChecks } from '../src/index';
import { createHub, hubNamespace } from './helpers/hub';
import { createWorkerDeps } from './helpers/worker-deps';
import { createMonitor } from '@flarewatch/shared/testing/monitors';

const MONDAY_9AM = Date.UTC(2026, 11, 14, 9);
const MINUTE = 60_000;
const email = { from: 'alerts@example.test', to: 'ops@example.test' };
const webhook = { url: 'https://hooks.example.com', payload: '$MSG' };
const monitor = createMonitor({ id: 'api', name: 'API', target: 'https://api.example.com' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deployment(notification: NotificationConfig) {
  const { hub, db } = createHub();
  const sent: AlertEmailMessage[] = [];
  const hooks: string[] = [];
  const fetcher: Fetcher = async (url) => {
    if (String(url).startsWith(webhook.url)) hooks.push(String(url));
    return new Response('ok');
  };
  const config = { monitors: [monitor], notification };
  const env = {
    MONITOR_HUB: hubNamespace(hub),
    ALERT_EMAIL: { send: async (message: AlertEmailMessage) => void sent.push(message) },
  };
  return {
    db,
    sent,
    hooks,
    async run(at: number, triggered = false, spentSubrequests = 0) {
      vi.setSystemTime(at);
      const deps = createWorkerDeps(config, { fetcher });
      await runChecks(env, deps, undefined, spentSubrequests, triggered);
    },
    reportRow: () => db.prepare("SELECT value FROM meta WHERE key = 'weekly_report'").all(),
  };
}

const weekly = { weeklyReport: { day: 'monday' as const, hour: 9 }, timeZone: 'UTC' };

it('emails the weekly report once on the configured hour', async () => {
  const d = deployment({ ...weekly, email, webhook });

  await d.run(MONDAY_9AM);
  await d.run(MONDAY_9AM + MINUTE);

  expect(d.sent).toHaveLength(1);
  expect(d.sent[0]?.subject).toMatch(/^📊 FlareWatch weekly report: /);
  expect(d.hooks).toEqual([]);
});

it('does not send the report from a triggered run', async () => {
  const d = deployment({ ...weekly, email });

  await d.run(MONDAY_9AM, true);

  expect(d.sent).toEqual([]);
  expect(d.reportRow()).toEqual([]);
});

it('sends no report when weeklyReport is unset', async () => {
  const d = deployment({ email });

  await d.run(MONDAY_9AM);

  expect(d.sent).toEqual([]);
});

it('sends no report without an email channel', async () => {
  const d = deployment({ ...weekly, webhook });

  await d.run(MONDAY_9AM);

  expect(d.sent).toEqual([]);
  expect(d.reportRow()).toEqual([]);
});

it('sends the report from the alert reserve when the regular budget is used up', async () => {
  const d = deployment({ ...weekly, email });

  // 45 of the 47 subrequests for checks are spent: one goes to the check, one is held for alerts.
  await d.run(MONDAY_9AM, false, 45);

  expect(d.sent).toHaveLength(1);
});
