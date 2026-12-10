import { describe, expect, it } from 'vite-plus/test';
import { dueTimesAfter, nextDueAfter } from '../src/schedule';

const sec = (iso: string) => Date.parse(iso) / 1000;
const iso = (unixSec: number) => new Date(unixSec * 1000).toISOString();

describe('nextDueAfter', () => {
  it('adds the period to a period schedule', () => {
    expect(nextDueAfter({ periodSeconds: 3600 }, 1000)).toBe(4600);
  });

  it('follows the wall clock across the end of daylight saving time', () => {
    const schedule = { cron: '0 10 * * 0', timezone: 'America/Los_Angeles' };

    expect(nextDueAfter(schedule, sec('2026-10-25T17:05:00Z'))).toBe(sec('2026-11-01T18:00:00Z'));
  });

  it('is strictly after the given time', () => {
    const schedule = { cron: '0 10 * * 0', timezone: 'America/Los_Angeles' };

    expect(nextDueAfter(schedule, sec('2026-11-01T18:00:00Z'))).toBe(sec('2026-11-08T18:00:00Z'));
  });

  it('matches the day of month or the day of week when both are set', () => {
    expect(nextDueAfter({ cron: '0 10 1 * 1' }, sec('2026-12-01T10:00:00Z'))).toBe(
      sec('2026-12-07T10:00:00Z'),
    );
  });

  it('finds the next monthly run', () => {
    const schedule = { cron: '0 10 15 * *', timezone: 'America/Los_Angeles' };

    expect(nextDueAfter(schedule, sec('2026-12-15T18:30:00Z'))).toBe(sec('2027-01-15T18:00:00Z'));
  });
});

describe('dueTimesAfter', () => {
  it('returns period due times strictly after afterSec and keeps the latest up to limit', () => {
    const schedule = { periodSeconds: 60 };

    expect(dueTimesAfter(schedule, 160, 160 + 60 * 4 + 25, 10)).toEqual([220, 280, 340, 400]);
    expect(dueTimesAfter(schedule, 160, 160 + 60 * 1000 + 5, 3)).toEqual([
      160 + 60 * 998,
      160 + 60 * 999,
      160 + 60 * 1000,
    ]);
    expect(dueTimesAfter(schedule, 160, 219, 10)).toEqual([]);
  });

  it('excludes a cron fire on afterSec and includes one on untilSec', () => {
    const schedule = { cron: '0 * * * *' };

    expect(
      dueTimesAfter(schedule, sec('2026-12-09T10:00:00Z'), sec('2026-12-09T12:00:00Z'), 10).map(
        iso,
      ),
    ).toEqual(['2026-12-09T11:00:00.000Z', '2026-12-09T12:00:00.000Z']);

    expect(
      dueTimesAfter(schedule, sec('2026-12-09T10:00:01Z'), sec('2026-12-09T11:59:59Z'), 10).map(
        iso,
      ),
    ).toEqual(['2026-12-09T11:00:00.000Z']);
  });

  it('trims oldest cron due times over limit and returns empty when none fall in range', () => {
    const schedule = { cron: '0 10 * * 3' };
    const afterSec = sec('2026-12-10T06:00:00Z');
    const untilSec = sec('2026-12-23T12:00:00Z');

    expect(dueTimesAfter(schedule, afterSec, untilSec, 10).map(iso)).toEqual([
      '2026-12-16T10:00:00.000Z',
      '2026-12-23T10:00:00.000Z',
    ]);
    expect(dueTimesAfter(schedule, afterSec, untilSec, 1).map(iso)).toEqual([
      '2026-12-23T10:00:00.000Z',
    ]);
    expect(
      dueTimesAfter(
        { cron: '0 10 * * *' },
        sec('2026-12-09T10:01:00Z'),
        sec('2026-12-10T09:59:00Z'),
        10,
      ),
    ).toEqual([]);
  });

  it('steps business-hours cron in America/Los_Angeles across a weekend', () => {
    const schedule = { cron: '0 9-17 * * 1-5', timezone: 'America/Los_Angeles' };

    // Friday 2026-12-11 16:00 & 17:00 PST (UTC-8), then Monday 2026-12-14 09:00 PST.
    expect(
      dueTimesAfter(schedule, sec('2026-12-11T23:00:00Z'), sec('2026-12-14T17:00:00Z'), 10).map(
        iso,
      ),
    ).toEqual(['2026-12-12T00:00:00.000Z', '2026-12-12T01:00:00.000Z', '2026-12-14T17:00:00.000Z']);
  });

  it('uses OR semantics for day of month and day of week', () => {
    const schedule = { cron: '0 10 1 * 1' };

    expect(
      dueTimesAfter(schedule, sec('2026-12-01T00:00:00Z'), sec('2026-12-15T00:00:00Z'), 10).map(
        iso,
      ),
    ).toEqual(['2026-12-01T10:00:00.000Z', '2026-12-07T10:00:00.000Z', '2026-12-14T10:00:00.000Z']);
  });

  it('returns both occurrences of the repeated hour across DST fall-back for a stepped minute', () => {
    const schedule = { cron: '*/30 1 * * *', timezone: 'America/Los_Angeles' };

    // On 2026-11-01 America/Los_Angeles falls back from 02:00 PDT (UTC-7) to 01:00 PST (UTC-8).
    // Because */30 is a step in the minute field, croner fires on every matching wall-clock time
    // that exists: 01:00/01:30 PDT (08:00Z/08:30Z) and 01:00/01:30 PST (09:00Z/09:30Z).
    expect(
      dueTimesAfter(schedule, sec('2026-11-01T07:00:00Z'), sec('2026-11-01T11:00:00Z'), 10).map(
        iso,
      ),
    ).toEqual([
      '2026-11-01T08:00:00.000Z',
      '2026-11-01T08:30:00.000Z',
      '2026-11-01T09:00:00.000Z',
      '2026-11-01T09:30:00.000Z',
    ]);
  });

  it('returns at most the latest limit cron fires, oldest first', () => {
    const schedule = { cron: '*/15 * * * *' };

    expect(
      dueTimesAfter(schedule, sec('2026-12-09T00:00:00Z'), sec('2026-12-09T03:00:00Z'), 3).map(iso),
    ).toEqual(['2026-12-09T02:30:00.000Z', '2026-12-09T02:45:00.000Z', '2026-12-09T03:00:00.000Z']);
  });

  it('returns empty for an empty, inverted range or non-positive limit', () => {
    expect(dueTimesAfter({ periodSeconds: 60 }, 200, 100, 10)).toEqual([]);
    expect(dueTimesAfter({ periodSeconds: 60 }, 100, 100, 10)).toEqual([]);
    expect(dueTimesAfter({ periodSeconds: 60 }, 100, 200, 0)).toEqual([]);
    expect(dueTimesAfter({ periodSeconds: 60 }, 100, 200, -1)).toEqual([]);
    expect(
      dueTimesAfter(
        { cron: '0 10 * * *' },
        sec('2026-12-09T11:00:00Z'),
        sec('2026-12-09T10:00:00Z'),
        10,
      ),
    ).toEqual([]);
    expect(
      dueTimesAfter(
        { cron: '0 10 * * *' },
        sec('2026-12-09T10:00:00Z'),
        sec('2026-12-09T10:00:00Z'),
        10,
      ),
    ).toEqual([]);
    expect(
      dueTimesAfter(
        { cron: '0 10 * * *' },
        sec('2026-12-09T10:00:00Z'),
        sec('2026-12-10T10:00:00Z'),
        0,
      ),
    ).toEqual([]);
  });
});
