import {
  dueTimesAfter,
  WEEKDAYS,
  type HeartbeatSchedule,
  type WeeklyReportConfig,
} from '@flarewatch/shared';

const DAY = 86400;
const DEFAULT_DAY = 'monday';
const DEFAULT_HOUR = 9;

/** Seconds. start inclusive, end exclusive; previousStart..start is the week before. */
export type ReportWindow = { sendAt: number; previousStart: number; start: number; end: number };

/**
 * The week to report on if a report is due at `now` (unix seconds): the send time has passed
 * within the last 24 hours. The week runs between local midnights, ending at the one that starts
 * the send day, so it follows daylight saving changes.
 */
export function reportWindow(
  config: WeeklyReportConfig,
  timeZone: string,
  now: number,
): ReportWindow | undefined {
  const dow = WEEKDAYS.indexOf(config.day ?? DEFAULT_DAY);
  const send: HeartbeatSchedule = {
    cron: `0 ${config.hour ?? DEFAULT_HOUR} * * ${dow}`,
    timezone: timeZone,
  };
  const midnight: HeartbeatSchedule = { cron: `0 0 * * ${dow}`, timezone: timeZone };
  // The latest send time at or before now (the 8-day range always holds one).
  const [sendAt] = dueTimesAfter(send, now - 8 * DAY, now, 1);
  if (sendAt === undefined || now - sendAt >= DAY) return undefined;
  // The latest three local midnights of the send day's weekday, oldest first. The 16-day range
  // always holds them, and the last is the send day's own midnight even when daylight saving
  // makes the send time exactly 24 hours after it.
  const [previousStart, start, end] = dueTimesAfter(midnight, sendAt - 16 * DAY, sendAt, 3);
  if (previousStart === undefined || start === undefined || end === undefined) return undefined;
  return { sendAt, previousStart, start, end };
}
