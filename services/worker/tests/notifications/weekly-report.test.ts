import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ReportRow, WeekStats, WeeklyReport } from '../../src/hub/weekly-report';
import { formatWeeklyReport, sendWeeklyReports } from '../../src/notifications/weekly-report';

const DAY = 86400;
const MONDAY = Date.UTC(2026, 11, 7) / 1000;

function report(rows: ReportRow[], start = MONDAY): WeeklyReport {
  return {
    window: {
      sendAt: start + 7 * DAY + 9 * 3600,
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
    expect(formatWeeklyReport(report(rows), {}, 'UTC')).toEqual({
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
        '  Uptime 97.10% (week before: no data)',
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
      'Dec 7 – Dec 13: no monitor had problems. All good!\n\nAll good: Web, Nightly backup',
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

  it('notes heartbeat history cut at 90 runs', () => {
    const rows = [
      row('backup', 'Nightly backup', {
        heartbeat: { ok: 80, late: 0, failed: 2, missed: 0, maxLateSec: 0, complete: false },
      }),
    ];
    expect(formatWeeklyReport(report(rows), {}, 'UTC')?.text).toContain(
      '  last 90 runs: 0 late, 0 missed, 2 failed',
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

  const ops = { from: 'alerts@example.test', to: 'ops@example.test' };

  it('skips the report when the run has no subrequests left', async () => {
    const sent: unknown[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await sendWeeklyReports(
      { send: async (message) => void sent.push(message) },
      [ops],
      report([row('api', 'API')]),
      'UTC',
      () => false,
    );

    expect(sent).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toContain('Skipping weekly report');
  });
});
