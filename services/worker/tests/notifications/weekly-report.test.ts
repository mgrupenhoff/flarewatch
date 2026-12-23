import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ReportRow, WeekStats, WeeklyReport } from '@flarewatch/shared/weekly-report';
import { formatWeeklyReport, sendWeeklyReports } from '../../src/notifications/weekly-report';

const DAY = 86400;
const MONDAY = Date.UTC(2026, 11, 7) / 1000;

function report(rows: ReportRow[], start = MONDAY): WeeklyReport {
  return {
    window: {
      previousStart: start - 7 * DAY,
      start,
      end: start + 7 * DAY,
    },
    rows,
  };
}

const quiet: WeekStats = { uptimePercent: 100, downtimeSec: 0, incidents: 0 };

function row(monitorId: string, name: string, extra: Partial<ReportRow> = {}): ReportRow {
  return { monitorId, name, downNow: false, previous: quiet, current: quiet, ...extra };
}

const heartbeat = { ok: 4, late: 0, failed: 0, missed: 0, maxLateSec: 0, complete: true };

describe('formatWeeklyReport', () => {
  it('lists problem rows then the all-good line', () => {
    const rows = [
      row('web', 'Web'),
      row('api', 'API', {
        previous: quiet,
        current: { uptimePercent: 99.85, downtimeSec: 900, incidents: 2 },
      }),
      row('dns', 'DNS'),
      row('backup', 'Nightly backup', {
        heartbeat: { ok: 4, late: 1, failed: 0, missed: 1, maxLateSec: 720, complete: true },
      }),
      row('mail', 'Mail relay', {
        downNow: true,
        previous: { uptimePercent: null, downtimeSec: 0, incidents: 0 },
        current: { uptimePercent: 97.1, downtimeSec: 17520, incidents: 1 },
      }),
      row('domain', 'Domain'),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')).toMatchObject({
      subject: '📊 FlareWatch weekly report: Dec 7 – Dec 13',
      text: [
        'Dec 7 – Dec 13: 3 of 6 monitors had problems.',
        '',
        'API',
        '  Uptime 99.85% (week before: 100%)',
        '  15m down over 2 incidents',
        '',
        'Nightly backup',
        '  Uptime 100% (week before: 100%)',
        '  6 runs: 1 late (up to 12m), 1 missed, 0 failed',
        '',
        'Mail relay',
        '  Uptime 97.10%',
        '  4h 52m down over 1 incident, down now',
        '',
        'All good: Web, DNS, Domain',
      ].join('\n'),
    });
  });

  it('says all good when nothing happened', () => {
    const rows = [
      row('web', 'Web'),
      row('backup', 'Nightly backup', { heartbeat: { ...heartbeat, ok: 0 } }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toBe(
      'Dec 7 – Dec 13: No monitors had problems.\n\nAll good: Web, Nightly backup',
    );
  });

  it('skips a channel that routes no monitors', () => {
    expect(formatWeeklyReport(report([row('web', 'Web')]), { monitors: ['other'] }, 'UTC')).toBe(
      undefined,
    );
  });

  it('limits a routed channel to its monitors', () => {
    const rows = [row('web', 'Web'), row('dns', 'DNS')];
    expect(formatWeeklyReport(report(rows), { monitors: ['dns'] }, 'UTC')?.text).toContain(
      'All good: DNS',
    );
    expect(formatWeeklyReport(report(rows), { monitors: ['dns'] }, 'UTC')?.text).not.toContain(
      'Web',
    );
  });

  it('notes incomplete heartbeat history with the recorded run count', () => {
    const rows = [
      row('backup', 'Nightly backup', {
        heartbeat: { ok: 80, late: 0, failed: 2, missed: 0, maxLateSec: 0, complete: false },
      }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toContain(
      '  82 runs recorded (history incomplete): 0 late, 0 missed, 2 failed',
    );
  });

  it('notes when incomplete heartbeat history has no runs left from the week', () => {
    const rows = [
      row('frequent', 'Frequent job', {
        downNow: true,
        heartbeat: { ok: 0, late: 0, failed: 0, missed: 0, maxLateSec: 0, complete: false },
      }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toContain(
      "  Run history doesn't reach back to this week",
    );
  });

  it('orders problem, incomplete-history, no-data and healthy monitors', () => {
    const rows = [
      row('api', 'API', {
        current: { uptimePercent: 99.85, downtimeSec: 900, incidents: 2 },
      }),
      row('frequent', 'Frequent job', {
        heartbeat: { ok: 12, late: 0, failed: 0, missed: 0, maxLateSec: 0, complete: false },
      }),
      row('new', 'New service', {
        previous: { uptimePercent: null, downtimeSec: 0, incidents: 0 },
        current: { uptimePercent: null, downtimeSec: 0, incidents: 0 },
      }),
      row('web', 'Web'),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')).toMatchObject({
      subject: '📊 FlareWatch weekly report: Dec 7 – Dec 13',
      text: [
        'Dec 7 – Dec 13: 1 of 4 monitors had problems.',
        '',
        'API',
        '  Uptime 99.85% (week before: 100%)',
        '  15m down over 2 incidents',
        '',
        'Run history incomplete: Frequent job',
        'No data: New service',
        'All good: Web',
      ].join('\n'),
    });
  });

  it('shows seconds only for durations under a minute', () => {
    const rows = [
      row('api', 'API', {
        current: { uptimePercent: 99.99, downtimeSec: 30, incidents: 1 },
        heartbeat: { ok: 6, late: 1, failed: 0, missed: 0, maxLateSec: 90, complete: true },
      }),
    ];
    const text = formatWeeklyReport(report(rows), {}, 'UTC')?.text;
    expect(text).toContain('  30s down over 1 incident');
    expect(text).toContain('  7 runs: 1 late (up to 1m), 0 missed, 0 failed');
  });

  it('renders a carry-over incident as 1 incident', () => {
    const rows = [
      row('api', 'API', {
        previous: { uptimePercent: 99.4, downtimeSec: 3600, incidents: 1 },
        current: { uptimePercent: 99.4, downtimeSec: 3600, incidents: 1 },
      }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toContain(
      '  1h 0m down over 1 incident',
    );
  });

  it('uses singular monitor when 1 of 1 monitor had problems', () => {
    const rows = [
      row('api', 'API', {
        current: { uptimePercent: 99.99, downtimeSec: 30, incidents: 1 },
      }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toMatch(
      /^Dec 7 – Dec 13: 1 of 1 monitor had problems\./,
    );
  });

  it('writes the year when the week spans New Year', () => {
    const start = Date.UTC(2026, 11, 28) / 1000;
    const message = formatWeeklyReport(report([row('web', 'Web')], start), {}, 'UTC');
    expect(message?.subject).toBe('📊 FlareWatch weekly report: Dec 28, 2026 – Jan 3, 2027');
  });

  it('keeps a monitor name on one line', () => {
    const rows = [row('web', 'Web\nBcc: x', { downNow: true })];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toContain('\nWeb Bcc: x\n');
  });
});

describe('sendWeeklyReports', () => {
  afterEach(() => vi.restoreAllMocks());

  it('caps concurrent sends and logs the delivery summary once', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const channels = Array.from({ length: 6 }, (_, i) => ({
      from: 'alerts@example.test',
      to: `ops${i}@example.test`,
    }));
    let inFlight = 0;
    let peak = 0;
    const resolvers: (() => void)[] = [];

    const sending = sendWeeklyReports(
      {
        send: () =>
          new Promise<void>((resolve) => {
            inFlight++;
            peak = Math.max(peak, inFlight);
            resolvers.push(() => {
              inFlight--;
              resolve();
            });
          }),
      },
      channels,
      report([row('api', 'API')]),
      'UTC',
    );

    await Promise.resolve();
    expect(peak).toBe(4);
    expect(resolvers).toHaveLength(4);
    while (resolvers.length > 0) {
      resolvers.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
    await sending;

    expect(peak).toBe(4);
    const summaries = info.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes('"component":"WeeklyReport"'));
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain('"sent":6');
    expect(summaries[0]).toContain('"failed":0');
  });
});
