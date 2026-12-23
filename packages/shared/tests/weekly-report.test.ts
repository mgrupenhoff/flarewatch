import { describe, expect, it } from 'vite-plus/test';
import type { HeartbeatRun, HeartbeatState, Incident, Monitor } from '../src/types';
import {
  buildWeeklyReport,
  reportWeeks,
  reportWindow,
  summarizeReport,
  weekKey,
  type ReportRow,
  type WeekStats,
} from '../src/weekly-report';

const sec = (iso: string) => Date.parse(iso) / 1000;
const LA = 'America/Los_Angeles';

describe('reportWindow', () => {
  it('due on Monday 09:00 local', () => {
    expect(reportWindow({}, LA, sec('2026-12-14T17:00:00Z'))).toEqual({
      start: sec('2026-12-07T08:00:00Z'),
      end: sec('2026-12-14T08:00:00Z'),
      previousStart: sec('2026-11-30T08:00:00Z'),
    });
  });

  it('not due before the hour', () => {
    expect(reportWindow({}, LA, sec('2026-12-14T16:59:00Z'))).toBeUndefined();
  });

  it('still due until 24 hours later, then not', () => {
    const due = reportWindow({}, LA, sec('2026-12-15T16:59:00Z'));
    expect(due?.end).toBe(sec('2026-12-14T08:00:00Z'));
    expect(reportWindow({}, LA, sec('2026-12-15T17:00:00Z'))).toBeUndefined();
  });

  it('window follows local midnight across a fall-back DST change', () => {
    const window = reportWindow({}, LA, sec('2026-11-02T17:00:00Z'));
    expect(window).toBeDefined();
    expect(window!.end - window!.start).toBe(7 * 86400 + 3600);
    // Local midnights: Oct 19 and Oct 26 00:00 PDT (07:00Z), Nov 2 00:00 PST (08:00Z).
    expect(window!.start).toBe(sec('2026-10-26T07:00:00Z'));
    expect(window!.previousStart).toBe(sec('2026-10-19T07:00:00Z'));
  });

  it('spring-forward week is 167 hours', () => {
    // Mar 1 and Mar 8 00:00 PST (08:00Z), Mar 15 00:00 PDT (07:00Z); send at Mar 15 09:00 PDT (16:00Z).
    const window = reportWindow({}, LA, sec('2027-03-15T16:00:00Z'));
    expect(window).toEqual({
      previousStart: sec('2027-03-01T08:00:00Z'),
      start: sec('2027-03-08T08:00:00Z'),
      end: sec('2027-03-15T07:00:00Z'),
    });
    expect(window!.end - window!.start).toBe(167 * 3600);
  });

  it("ends the week at the send day's midnight on a fall-back day", () => {
    // Sunday 00:00 PDT to 23:00 PST is exactly 24 hours, as DST ends at 02:00 that day.
    const sendAt = sec('2026-11-02T07:00:00Z');
    expect(reportWindow({ day: 'sunday', hour: 23 }, LA, sendAt)).toEqual({
      end: sec('2026-11-01T07:00:00Z'),
      start: sec('2026-10-25T07:00:00Z'),
      previousStart: sec('2026-10-18T07:00:00Z'),
    });
  });

  it('works for a weekday other than Monday', () => {
    expect(
      reportWindow({ day: 'sunday', hour: 18 }, 'Europe/Berlin', sec('2026-12-13T17:30:00Z')),
    ).toMatchObject({
      end: sec('2026-12-12T23:00:00Z'),
      start: sec('2026-12-05T23:00:00Z'),
    });
  });

  it('hour 0 ends the week at the send time', () => {
    const window = reportWindow({ day: 'monday', hour: 0 }, 'UTC', sec('2026-12-14T00:05:00Z'));
    expect(window?.end).toBe(sec('2026-12-14T00:00:00Z'));
  });
});

describe('buildWeeklyReport', () => {
  const DAY = 86400;
  const start = 1000;
  const window = {
    previousStart: start - 7 * DAY,
    start,
    end: start + 7 * DAY,
  };
  const api: Monitor = { id: 'api', name: 'API', method: 'GET', target: 'https://api.example.com' };
  const cron: Monitor = {
    id: 'cron',
    name: 'Cron',
    method: 'HEARTBEAT',
    periodSeconds: 3600,
    graceSeconds: 300,
  };
  const long = window.previousStart - DAY;

  function build(
    incidents: Incident[] = [],
    extra: { startedAt?: number; heartbeat?: HeartbeatState } = {},
  ) {
    const monitor = extra.heartbeat ? cron : api;
    const [row] = buildWeeklyReport({
      window,
      monitors: [monitor],
      states: { [monitor.id]: { startedAt: long, incidents, ...extra } },
    }).rows;
    if (!row) throw new Error('no report row');
    return row;
  }

  it('reports a clean week as 100% with no incidents', () => {
    expect(build().current).toEqual({ uptimePercent: 100, downtimeSec: 0, incidents: 0 });
  });

  it('clips an incident that spans the week boundary and counts it in both weeks', () => {
    const row = build([{ start: [start - 3600], end: start + 1800, error: ['x'] }]);
    expect(row.current).toMatchObject({ downtimeSec: 1800, incidents: 1 });
    expect(row.previous).toMatchObject({ downtimeSec: 3600, incidents: 1 });
  });

  it('clips uptime to when the monitor started', () => {
    const row = build([{ start: [window.end - 864], end: window.end, error: ['x'] }], {
      startedAt: window.end - DAY,
    });
    expect(row.current.uptimePercent).toBe(99);
    expect(row.previous.uptimePercent).toBeNull();
  });

  it('counts heartbeat outcomes, misses and the largest lateness', () => {
    const heartbeat: HeartbeatState = {
      status: 'up',
      runs: [
        { at: start - 5, outcome: 'ok' },
        { at: start + 1, outcome: 'ok' },
        { at: start + 2, outcome: 'late', lateSec: 300 },
        { at: start + 3, outcome: 'late', lateSec: 720 },
        { at: start + 4, outcome: 'fail' },
      ],
      misses: [start + 10],
    };
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 1,
      late: 2,
      failed: 1,
      missed: 1,
      maxLateSec: 720,
      complete: true,
    });
  });

  it('marks heartbeat stats incomplete when 90 runs start inside the week', () => {
    const runs: HeartbeatRun[] = Array.from({ length: 90 }, (_, i) => ({
      at: start + i,
      outcome: 'ok',
    }));
    const heartbeat: HeartbeatState = { status: 'up', runs };
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 90,
      late: 0,
      failed: 0,
      missed: 0,
      maxLateSec: 0,
      complete: false,
    });
  });

  it('marks heartbeat stats complete when 90 runs reach before the week start', () => {
    const runs: HeartbeatRun[] = Array.from({ length: 90 }, (_, i) => ({
      at: start - 10 + i,
      outcome: 'ok',
    }));
    const heartbeat: HeartbeatState = { status: 'up', runs };
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 80,
      late: 0,
      failed: 0,
      missed: 0,
      maxLateSec: 0,
      complete: true,
    });
  });

  it('marks heartbeat stats incomplete when 90 misses start inside the week', () => {
    const heartbeat: HeartbeatState = {
      status: 'down',
      misses: Array.from({ length: 90 }, (_, i) => start + i),
    };
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 0,
      late: 0,
      failed: 0,
      missed: 90,
      maxLateSec: 0,
      complete: false,
    });
  });

  it('marks heartbeat stats incomplete with zero counts when all 90 runs are after the week end', () => {
    const runs: HeartbeatRun[] = Array.from({ length: 90 }, (_, i) => ({
      at: window.end + i,
      outcome: 'ok',
    }));
    const heartbeat: HeartbeatState = { status: 'up', runs };
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 0,
      late: 0,
      failed: 0,
      missed: 0,
      maxLateSec: 0,
      complete: false,
    });
  });

  it('flags a monitor that is down now', () => {
    expect(build([{ start: [start + 5], error: ['x'] }]).downNow).toBe(true);
    expect(build([{ start: [start + 5], end: start + 9, error: ['x'] }]).downNow).toBe(false);
  });
});

describe('reportWeeks', () => {
  const now = sec('2026-12-22T17:00:00Z');

  it('lists finished weeks inside the kept history, newest first', () => {
    const weeks = reportWeeks('monday', LA, now);
    expect(weeks).toHaveLength(12);
    expect(weeks[0]).toEqual({
      key: '2026-12-14',
      window: {
        previousStart: sec('2026-12-07T08:00:00Z'),
        start: sec('2026-12-14T08:00:00Z'),
        end: sec('2026-12-21T08:00:00Z'),
      },
      latest: true,
      comparable: true,
    });
    expect(weeks[11]).toMatchObject({ key: '2026-09-28', latest: false, comparable: false });
    expect(weeks[11]?.window.start).toBe(sec('2026-09-28T07:00:00Z'));
    expect(weeks.filter(({ latest }) => latest)).toHaveLength(1);
    expect(weeks.filter(({ comparable }) => !comparable)).toHaveLength(1);
  });

  it('includes the fall-back week at 169 hours', () => {
    const week = reportWeeks('monday', LA, now).find(({ key }) => key === '2026-10-26');
    expect(week?.window.start).toBe(sec('2026-10-26T07:00:00Z'));
    expect(week?.window.end).toBe(sec('2026-11-02T08:00:00Z'));
  });

  it('finishes a week at its closing midnight', () => {
    expect(reportWeeks('monday', LA, sec('2026-12-21T07:59:59Z'))[0]?.key).toBe('2026-12-07');
    expect(reportWeeks('monday', LA, sec('2026-12-21T08:00:00Z'))[0]?.key).toBe('2026-12-14');
  });

  it('starts weeks on Monday by default', () => {
    expect(reportWeeks(undefined, LA, now)[0]?.key).toBe('2026-12-14');
  });

  it('matches the week the email covers', () => {
    const at = sec('2026-12-21T17:00:00Z');
    expect(reportWeeks('monday', LA, at)[0]?.window).toEqual(reportWindow({}, LA, at));
  });
});

it('names a week by its local first day', () => {
  const start = sec('2026-12-13T11:00:00Z');
  expect(weekKey({ previousStart: 0, start, end: 0 }, 'Pacific/Auckland')).toBe('2026-12-14');
});

describe('buildWeeklyReport for an older week', () => {
  const window = { previousStart: 0, start: 1000, end: 2000 };
  const monitors: Monitor[] = [
    { id: 'constructor', name: 'API', method: 'GET', target: 'https://api.example.com' },
  ];
  const openLater = {
    constructor: { startedAt: 0, incidents: [{ start: [3000], error: ['x'] }] },
  };

  it('ignores an outage that is only happening now', () => {
    expect(buildWeeklyReport({ window, monitors, states: openLater }).rows[0]?.downNow).toBe(true);
    const older = buildWeeklyReport({ window, monitors, states: openLater, latest: false });
    expect(older.rows[0]?.downNow).toBe(false);
  });

  it('leaves out the week before when history does not cover it', () => {
    const { rows } = buildWeeklyReport({ window, monitors, states: openLater, comparable: false });
    expect(rows[0]?.previous.uptimePercent).toBeNull();
    expect(rows[0]?.current.uptimePercent).toBe(100);
  });

  it('has no data for a monitor the hub has not seen', () => {
    const { rows } = buildWeeklyReport({ window, monitors, states: {} });
    expect(rows[0]?.current.uptimePercent).toBeNull();
  });
});

describe('summarizeReport', () => {
  const start = sec('2026-12-07T00:00:00Z');
  const window = { previousStart: start - 7 * 86400, start, end: start + 7 * 86400 };
  const quiet: WeekStats = { uptimePercent: 100, downtimeSec: 0, incidents: 0 };
  const none: WeekStats = { uptimePercent: null, downtimeSec: 0, incidents: 0 };
  const row = (monitorId: string, extra: Partial<ReportRow> = {}): ReportRow => ({
    monitorId,
    name: monitorId.toUpperCase(),
    downNow: false,
    previous: quiet,
    current: quiet,
    ...extra,
  });
  const runs = { ok: 4, late: 0, failed: 0, missed: 0, maxLateSec: 0, complete: true };

  it('describes problems and groups the rest', () => {
    const rows = [
      row('web'),
      row('new', { current: none, previous: none }),
      row('api', { current: { uptimePercent: 99.85, downtimeSec: 900, incidents: 2 } }),
      row('backup', { heartbeat: { ...runs, late: 1, missed: 1, maxLateSec: 720 } }),
      row('hourly', { heartbeat: { ...runs, complete: false } }),
      row('mail', {
        downNow: true,
        previous: none,
        current: { uptimePercent: 97.1, downtimeSec: 17520, incidents: 1 },
      }),
    ];
    expect(summarizeReport({ window, rows }, 'UTC')).toEqual({
      period: 'Dec 7 – Dec 13',
      headline: '3 of 6 monitors had problems',
      problems: [
        {
          monitorId: 'api',
          name: 'API',
          severity: 'down',
          uptime: '99.85%',
          weekBefore: '100%',
          downtime: '15m down over 2 incidents',
        },
        {
          monitorId: 'backup',
          name: 'BACKUP',
          severity: 'degraded',
          uptime: '100%',
          weekBefore: '100%',
          runs: '6 runs: 1 late (up to 12m), 1 missed, 0 failed',
        },
        {
          monitorId: 'mail',
          name: 'MAIL',
          severity: 'down',
          uptime: '97.10%',
          downtime: '4h 52m down over 1 incident, down now',
        },
      ],
      groups: [
        { label: 'Run history incomplete', monitors: [{ monitorId: 'hourly', name: 'HOURLY' }] },
        { label: 'No data', monitors: [{ monitorId: 'new', name: 'NEW' }] },
        { label: 'All good', monitors: [{ monitorId: 'web', name: 'WEB' }] },
      ],
    });
  });

  it('says so when no monitor had problems, without empty groups', () => {
    expect(summarizeReport({ window, rows: [row('web')] }, 'UTC')).toEqual({
      period: 'Dec 7 – Dec 13',
      headline: 'No monitors had problems',
      problems: [],
      groups: [{ label: 'All good', monitors: [{ monitorId: 'web', name: 'WEB' }] }],
    });
  });
});
