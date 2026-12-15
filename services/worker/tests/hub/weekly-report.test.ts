import { describe, expect, it } from 'vite-plus/test';
import type { HeartbeatState, Incident, Monitor } from '@flarewatch/shared';
import { buildWeeklyReport, reportWindow } from '../../src/hub/weekly-report';

const sec = (iso: string) => Date.parse(iso) / 1000;
const LA = 'America/Los_Angeles';

describe('reportWindow', () => {
  it('due on Monday 09:00 local', () => {
    expect(reportWindow({}, LA, sec('2026-12-14T17:00:00Z'))).toEqual({
      sendAt: sec('2026-12-14T17:00:00Z'),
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

  it('window follows local midnight across a DST change', () => {
    const window = reportWindow({}, LA, sec('2026-11-02T17:00:00Z'));
    expect(window).toBeDefined();
    expect(window!.end - window!.start).toBe(7 * 86400 + 3600);
    // Local midnights: Oct 19 and Oct 26 00:00 PDT (07:00Z), Nov 2 00:00 PST (08:00Z).
    expect(window!.start).toBe(sec('2026-10-26T07:00:00Z'));
    expect(window!.previousStart).toBe(sec('2026-10-19T07:00:00Z'));
  });

  it("ends the week at the send day's midnight on a fall-back day", () => {
    // Sunday 00:00 PDT to 23:00 PST is exactly 24 hours, as DST ends at 02:00 that day.
    const sendAt = sec('2026-11-02T07:00:00Z');
    expect(reportWindow({ day: 'sunday', hour: 23 }, LA, sendAt)).toEqual({
      sendAt,
      end: sec('2026-11-01T07:00:00Z'),
      start: sec('2026-10-25T07:00:00Z'),
      previousStart: sec('2026-10-18T07:00:00Z'),
    });
  });

  it('works for a weekday other than Monday', () => {
    expect(
      reportWindow({ day: 'sunday', hour: 18 }, 'Europe/Berlin', sec('2026-12-13T17:30:00Z')),
    ).toMatchObject({
      sendAt: sec('2026-12-13T17:00:00Z'),
      end: sec('2026-12-12T23:00:00Z'),
      start: sec('2026-12-05T23:00:00Z'),
    });
  });

  it('hour 0 ends the week at the send time', () => {
    const window = reportWindow({ day: 'monday', hour: 0 }, 'UTC', sec('2026-12-14T00:05:00Z'));
    expect(window?.end).toBe(window?.sendAt);
  });
});

describe('buildWeeklyReport', () => {
  const DAY = 86400;
  const start = 1000;
  const window = {
    sendAt: start + 7 * DAY,
    previousStart: start - 7 * DAY,
    start,
    end: start + 7 * DAY,
  };
  const api: Monitor = { id: 'api', name: 'API', method: 'GET', target: 'https://api.example.com' };
  const cron: Monitor = { id: 'cron', name: 'Cron', method: 'HEARTBEAT' } as Monitor;
  const long = window.previousStart - DAY;

  function build(
    incidents: Incident[] = [],
    extra: { startedAt?: number; heartbeat?: HeartbeatState } = {},
  ) {
    const monitor = extra.heartbeat ? cron : api;
    const [row] = buildWeeklyReport({
      window,
      monitors: [monitor],
      startedAt: new Map([[monitor.id, extra.startedAt ?? long]]),
      incidents: new Map([[monitor.id, incidents]]),
      heartbeats: new Map(extra.heartbeat ? [[monitor.id, extra.heartbeat]] : []),
    }).rows;
    if (!row) throw new Error('no report row');
    return row;
  }

  it('reports a clean week as 100% with no incidents', () => {
    expect(build().current).toEqual({ uptimePercent: 100, downtimeSec: 0, incidents: 0 });
  });

  it('clips an incident that spans the week boundary', () => {
    const row = build([{ start: [start - 3600], end: start + 1800, error: ['x'] }]);
    expect(row.current).toMatchObject({ downtimeSec: 1800, incidents: 0 });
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
    const heartbeat = {
      status: 'up',
      runs: [
        { at: start - 5, outcome: 'ok' },
        { at: start + 1, outcome: 'ok' },
        { at: start + 2, outcome: 'late', lateSec: 300 },
        { at: start + 3, outcome: 'late', lateSec: 720 },
        { at: start + 4, outcome: 'fail' },
      ],
      misses: [start + 10],
    } as HeartbeatState;
    expect(build([], { heartbeat }).heartbeat).toEqual({
      ok: 1,
      late: 2,
      failed: 1,
      missed: 1,
      maxLateSec: 720,
      complete: true,
    });
  });

  it('marks heartbeat stats incomplete when the run cap cut into the week', () => {
    const heartbeat = {
      status: 'up',
      runs: Array.from({ length: 90 }, (_, i) => ({ at: start + i, outcome: 'ok' })),
    } as HeartbeatState;
    expect(build([], { heartbeat }).heartbeat?.complete).toBe(false);
  });

  it('flags a monitor that is down now', () => {
    expect(build([{ start: [start + 5], error: ['x'] }]).downNow).toBe(true);
    expect(build([{ start: [start + 5], end: start + 9, error: ['x'] }]).downNow).toBe(false);
  });
});
