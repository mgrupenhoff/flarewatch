import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { Fetcher, NotificationConfig, WorkerConfig } from '@flarewatch/shared';
import type { Env } from '../src/env';
import type { AlertEmailBinding, AlertEmailMessage } from '../src/notifications/email';
import { runChecks } from '../src/index';
import { createHub, hubNamespace } from './helpers/hub';
import { createWorkerDeps } from './helpers/worker-deps';
import { createMonitor } from '@flarewatch/shared/testing/monitors';

const MONDAY_9AM = Date.UTC(2026, 11, 14, 9);
const TUESDAY_9AM = Date.UTC(2026, 11, 15, 9);
const NEXT_TUESDAY_9AM = Date.UTC(2026, 11, 22, 9);
const MINUTE = 60_000;
const HOUR = 3_600_000;
const email = { from: 'alerts@example.test', to: 'ops@example.test' };
const secondEmail = { from: 'alerts@example.test', to: 'oncall@example.test' };
const webhook = { url: 'https://hooks.example.com', payload: '$MSG' };
const monitor = createMonitor({ id: 'api', name: 'API', target: 'https://api.example.com' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deployment(
  notification: NotificationConfig,
  options: {
    status?: number;
    alertEmail?: AlertEmailBinding | null;
    callbacks?: WorkerConfig['callbacks'];
  } = {},
) {
  const { hub, db } = createHub();
  const sent: AlertEmailMessage[] = [];
  const hooks: string[] = [];
  const status = options.status ?? 200;
  const fetcher: Fetcher = async (url) => {
    if (String(url).startsWith(webhook.url)) hooks.push(String(url));
    return new Response(status === 200 ? 'ok' : 'error', { status });
  };
  const config: WorkerConfig = {
    monitors: [monitor],
    notification,
    ...(options.callbacks && { callbacks: options.callbacks }),
  };
  const defaultBinding: AlertEmailBinding = {
    send: async (message: AlertEmailMessage) => void sent.push(message),
  };
  const env: Env = {
    MONITOR_HUB: hubNamespace(hub),
    ...(options.alertEmail !== null && { ALERT_EMAIL: options.alertEmail ?? defaultBinding }),
  };
  return {
    db,
    sent,
    hooks,
    config,
    env,
    defaultBinding,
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

it('sends the report as html with a link to its page', async () => {
  const d = deployment({ ...weekly, email });
  d.env.PUBLIC_ORIGIN = 'https://status.example.com';

  await d.run(MONDAY_9AM);

  expect(d.sent[0]?.html).toContain('https://status.example.com/report?week=2026-12-07');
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

it('does not send a second report when day changes from monday to tuesday, then sends next tuesday', async () => {
  const d = deployment({ ...weekly, email });

  await d.run(MONDAY_9AM);
  expect(d.sent).toHaveLength(1);

  d.config.notification = { ...weekly, weeklyReport: { day: 'tuesday', hour: 9 }, email };
  await d.run(TUESDAY_9AM);
  expect(d.sent).toHaveLength(1);

  await d.run(NEXT_TUESDAY_9AM);
  expect(d.sent).toHaveLength(2);
});

it('does not resend the report when timeZone changes to Pacific/Auckland and back to UTC', async () => {
  const d = deployment({ ...weekly, email });

  await d.run(MONDAY_9AM);
  expect(d.sent).toHaveLength(1);

  d.config.notification = { ...weekly, timeZone: 'Pacific/Auckland', email };
  await d.run(MONDAY_9AM + MINUTE);
  expect(d.sent).toHaveLength(1);

  d.config.notification = { ...weekly, timeZone: 'UTC', email };
  await d.run(MONDAY_9AM + 2 * MINUTE);
  expect(d.sent).toHaveLength(1);
});

it('sends the report from its set-aside when regular subrequests are used up', async () => {
  const d = deployment({ ...weekly, email });

  await d.run(MONDAY_9AM, false, 45);

  expect(d.sent).toHaveLength(1);
});

it('keeps the report when alerts in the same run use up the alert reserve', async () => {
  const d = deployment({ ...weekly, email, webhook }, { status: 500 });

  // 44 of 47 spent. The alert to the webhook and the email would take both remaining
  // subrequests if the report had none set aside.
  await d.run(MONDAY_9AM, false, 44);

  expect(d.sent.map((m) => m.subject)).toContain('📊 FlareWatch weekly report: Dec 7 – Dec 13');
});

it('defers the report when the run cannot set aside enough subrequests', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const d = deployment({ ...weekly, email });

  await d.run(MONDAY_9AM, false, 47);

  expect(d.sent).toEqual([]);
  expect(d.reportRow()).toEqual([]);
  expect(warn).toHaveBeenCalled();

  await d.run(MONDAY_9AM + MINUTE, false, 0);

  expect(d.sent).toHaveLength(1);
});

it('sends no report and writes no row when an email channel routes no monitors', async () => {
  const d = deployment({ ...weekly, email: { ...email, monitors: [] } });

  await d.run(MONDAY_9AM);

  expect(d.sent).toEqual([]);
  expect(d.reportRow()).toEqual([]);
});

it('writes no row when ALERT_EMAIL is missing and sends once added later that day', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const d = deployment({ ...weekly, email: [email, secondEmail] }, { alertEmail: null });

  await d.run(MONDAY_9AM);

  expect(d.sent).toEqual([]);
  expect(d.reportRow()).toEqual([]);
  const missingLogs = error.mock.calls
    .map((call) => String(call[0]))
    .filter((line) => line.includes('ALERT_EMAIL'));
  expect(missingLogs).toHaveLength(1);

  d.env.ALERT_EMAIL = d.defaultBinding;
  await d.run(MONDAY_9AM + 2 * HOUR);

  expect(d.sent).toHaveLength(2);
  expect(d.reportRow()).toHaveLength(1);
});

it('delivers to remaining channels when one rejects and does not retry next minute', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const delivered: string[] = [];
  let attempts = 0;
  const d = deployment(
    { ...weekly, email: [email, secondEmail] },
    {
      alertEmail: {
        send: async (message) => {
          attempts++;
          if (message.to[0] === email.to) throw new Error('rejected');
          delivered.push(message.to[0]!);
        },
      },
    },
  );

  await d.run(MONDAY_9AM);
  expect(delivered).toEqual([secondEmail.to]);
  expect(attempts).toBe(2);
  expect(error).toHaveBeenCalled();

  await d.run(MONDAY_9AM + MINUTE);
  expect(delivered).toEqual([secondEmail.to]);
  expect(attempts).toBe(2);
});

it('sends the weekly report after incident callbacks finish', async () => {
  const order: string[] = [];
  const d = deployment(
    { ...weekly, email },
    {
      status: 500,
      alertEmail: {
        send: async (message) => {
          order.push(message.subject.startsWith('📊') ? 'report' : 'alert');
        },
      },
      callbacks: {
        onStatusChange: async () => {
          order.push('onStatusChange');
        },
        onIncident: async () => {
          order.push('onIncident');
        },
      },
    },
  );

  await d.run(MONDAY_9AM);

  expect(order).toEqual(['alert', 'onStatusChange', 'onIncident', 'report']);
});
