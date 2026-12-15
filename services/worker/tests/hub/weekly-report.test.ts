import { describe, expect, it } from 'vite-plus/test';
import { reportWindow } from '../../src/hub/weekly-report';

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
