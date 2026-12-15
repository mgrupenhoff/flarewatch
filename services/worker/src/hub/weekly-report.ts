import {
  downtimeInWindow,
  dueTimesAfter,
  HEARTBEAT_RUN_HISTORY,
  WEEKDAYS,
  type HeartbeatSchedule,
  type HeartbeatState,
  type Incident,
  type Monitor,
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

export type WeekStats = {
  /** null when the monitor has no data in the week (not started yet, or started after it ended). */
  uptimePercent: number | null;
  downtimeSec: number;
  /** Incidents whose first start falls in the week. */
  incidents: number;
};

export type HeartbeatWeek = {
  ok: number;
  late: number;
  failed: number;
  missed: number;
  /** Largest lateSec among the week's late runs, 0 when none carry one. */
  maxLateSec: number;
  /** False when the 90-run or 90-miss cap dropped part of the week. */
  complete: boolean;
};

export type ReportRow = {
  monitorId: string;
  name: string;
  downNow: boolean;
  previous: WeekStats;
  current: WeekStats;
  /** HEARTBEAT monitors only. */
  heartbeat?: HeartbeatWeek;
};

/** One row per monitor, in config order. */
export type WeeklyReport = { window: ReportWindow; rows: ReportRow[] };

function weekStats(
  list: Incident[],
  startedAt: number | undefined,
  from: number,
  to: number,
): WeekStats {
  if (startedAt === undefined || startedAt >= to) {
    return { uptimePercent: null, downtimeSec: 0, incidents: 0 };
  }
  const clippedFrom = Math.max(from, startedAt);
  const span = to - clippedFrom;
  const downtimeSec = downtimeInWindow(list, clippedFrom, to);
  return {
    uptimePercent: (100 * (span - downtimeSec)) / span,
    downtimeSec,
    incidents: list.filter(
      ({ start }) => start[0] !== undefined && start[0] >= from && start[0] < to,
    ).length,
  };
}

function heartbeatWeek(state: HeartbeatState, start: number, end: number): HeartbeatWeek {
  const runs = state.runs ?? [];
  const misses = state.misses ?? [];
  const inWeek = (at: number) => at >= start && at < end;
  // A list at its cap whose oldest entry is still in the week may have dropped earlier ones.
  const cutInto = (times: number[]) =>
    times.length === HEARTBEAT_RUN_HISTORY && (times[0] ?? 0) >= start;
  const week = runs.filter(({ at }) => inWeek(at));
  const late = week.filter(({ outcome }) => outcome === 'late');
  return {
    ok: week.filter(({ outcome }) => outcome === 'ok').length,
    late: late.length,
    failed: week.filter(({ outcome }) => outcome === 'fail').length,
    missed: misses.filter(inWeek).length,
    maxLateSec: Math.max(0, ...late.map(({ lateSec }) => lateSec ?? 0)),
    complete: !(cutInto(runs.map(({ at }) => at)) || cutInto(misses)),
  };
}

export function buildWeeklyReport(input: {
  window: ReportWindow;
  monitors: Monitor[];
  /** monitors.started_at */
  startedAt: ReadonlyMap<string, number>;
  /** Incidents.byMonitor(), oldest first */
  incidents: ReadonlyMap<string, Incident[]>;
  heartbeats: ReadonlyMap<string, HeartbeatState>;
}): WeeklyReport {
  const { window, monitors, startedAt, incidents, heartbeats } = input;
  const rows = monitors.map((monitor): ReportRow => {
    const list = incidents.get(monitor.id) ?? [];
    const started = startedAt.get(monitor.id);
    const state = heartbeats.get(monitor.id);
    const last = list[list.length - 1];
    return {
      monitorId: monitor.id,
      name: monitor.name,
      downNow: last !== undefined && last.end === undefined,
      previous: weekStats(list, started, window.previousStart, window.start),
      current: weekStats(list, started, window.start, window.end),
      ...(monitor.method === 'HEARTBEAT' &&
        state && { heartbeat: heartbeatWeek(state, window.start, window.end) }),
    };
  });
  return { window, rows };
}
