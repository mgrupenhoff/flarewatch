import { dueTimesAfter, type HeartbeatSchedule } from './schedule';
import {
  HEARTBEAT_RUN_HISTORY,
  WEEKDAYS,
  type HeartbeatState,
  type Incident,
  type Monitor,
  type MonitorView,
  type WeeklyReportConfig,
} from './types';
import { downtimeInWindow, formatDateTime, formatDuration, formatPercent } from './utils';

const DAY = 86400;
const DEFAULT_DAY = 'monday';
const DEFAULT_HOUR = 9;
/** How long the hub keeps closed incidents. */
const HISTORY_DAYS = 90;
// Consecutive weeks differ by 7 days ± 1 hour of DST; the slack also absorbs a time zone change.
export const MIN_REPORT_GAP = 6 * DAY - 2 * 3600;

/** Seconds. start inclusive, end exclusive; previousStart..start is the week before. */
export type ReportWindow = { previousStart: number; start: number; end: number };

function weeklyAt(
  day: WeeklyReportConfig['day'] = DEFAULT_DAY,
  hour: number,
  timezone: string,
): HeartbeatSchedule {
  return { cron: `0 ${hour} * * ${WEEKDAYS.indexOf(day)}`, timezone };
}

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
  const send = weeklyAt(config.day, config.hour ?? DEFAULT_HOUR, timeZone);
  const midnight = weeklyAt(config.day, 0, timeZone);
  // The latest send time at or before now (the 8-day range always holds one).
  const [sendAt] = dueTimesAfter(send, now - 8 * DAY, now, 1);
  if (sendAt === undefined || now - sendAt >= DAY) return undefined;
  // The latest three local midnights of the send day's weekday, oldest first. The 16-day range
  // always holds them, and the last is the send day's own midnight even when daylight saving
  // makes the send time exactly 24 hours after it.
  const [previousStart, start, end] = dueTimesAfter(midnight, sendAt - 16 * DAY, sendAt, 3);
  if (previousStart === undefined || start === undefined || end === undefined) return undefined;
  return { previousStart, start, end };
}

/** The week's first day in the report zone, like "2026-12-14". */
export function weekKey({ start }: ReportWindow, timeZone: string): string {
  return formatDateTime(new Date(start * 1000), 'iso', timeZone).slice(0, 10);
}

export type ReportWeek = {
  key: string;
  window: ReportWindow;
  /** Only the newest week can say a monitor is down now. */
  latest: boolean;
  /** Whether the kept history covers the week before. */
  comparable: boolean;
};

/** Finished weeks the hub still has the history for, newest first. */
export function reportWeeks(
  day: WeeklyReportConfig['day'],
  timeZone: string,
  now: number,
): ReportWeek[] {
  const historyStart = now - HISTORY_DAYS * DAY;
  // Reaches back one more week for the oldest week's previousStart.
  const midnights = dueTimesAfter(
    weeklyAt(day, 0, timeZone),
    historyStart - 8 * DAY,
    now,
    Infinity,
  ).reverse();
  return midnights.flatMap((end, i): ReportWeek[] => {
    const start = midnights[i + 1];
    const previousStart = midnights[i + 2];
    if (start === undefined || previousStart === undefined || start < historyStart) return [];
    const window = { previousStart, start, end };
    return [
      {
        key: weekKey(window, timeZone),
        window,
        latest: i === 0,
        comparable: previousStart >= historyStart,
      },
    ];
  });
}

export type WeekStats = {
  /** null when the monitor has no data in the week (not started yet, or started after it ended). */
  uptimePercent: number | null;
  downtimeSec: number;
  /** Incidents that overlap the week. */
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
    return NO_DATA;
  }
  const clippedFrom = Math.max(from, startedAt);
  const span = to - clippedFrom;
  const downtimeSec = downtimeInWindow(list, clippedFrom, to);
  return {
    uptimePercent: (100 * (span - downtimeSec)) / span,
    downtimeSec,
    incidents: list.filter(
      ({ start, end }) =>
        start[0] !== undefined && Math.min(end ?? to, to) > Math.max(start[0], clippedFrom),
    ).length,
  };
}

function heartbeatWeek(state: HeartbeatState, start: number, end: number): HeartbeatWeek {
  const runs = state.runs ?? [];
  const misses = state.misses ?? [];
  const inWeek = (at: number) => at >= start && at < end;
  const coversWeek = (times: number[]) =>
    times.length < HEARTBEAT_RUN_HISTORY || (times[0] !== undefined && times[0] < start);
  const week = runs.filter(({ at }) => inWeek(at));
  const late = week.filter(({ outcome }) => outcome === 'late');
  return {
    ok: week.filter(({ outcome }) => outcome === 'ok').length,
    late: late.length,
    failed: week.filter(({ outcome }) => outcome === 'fail').length,
    missed: misses.filter(inWeek).length,
    maxLateSec: Math.max(0, ...late.map(({ lateSec }) => lateSec ?? 0)),
    complete: coversWeek(runs.map(({ at }) => at)) && coversWeek(misses),
  };
}

const NO_DATA: WeekStats = { uptimePercent: null, downtimeSec: 0, incidents: 0 };

export function buildWeeklyReport({
  window,
  monitors,
  states,
  latest = true,
  comparable = true,
}: Pick<ReportWeek, 'window'> &
  Partial<Pick<ReportWeek, 'latest' | 'comparable'>> & {
    monitors: Pick<Monitor, 'id' | 'name' | 'method'>[];
    states: Readonly<Record<string, Pick<MonitorView, 'startedAt' | 'incidents' | 'heartbeat'>>>;
  }): WeeklyReport {
  const rows = monitors.map((monitor): ReportRow => {
    const state = Object.hasOwn(states, monitor.id) ? states[monitor.id] : undefined;
    const { startedAt, incidents = [], heartbeat } = state ?? {};
    const last = incidents.at(-1);
    return {
      monitorId: monitor.id,
      name: monitor.name,
      downNow: latest && last !== undefined && last.end === undefined,
      previous: comparable
        ? weekStats(incidents, startedAt, window.previousStart, window.start)
        : NO_DATA,
      current: weekStats(incidents, startedAt, window.start, window.end),
      ...(monitor.method === 'HEARTBEAT' &&
        heartbeat && { heartbeat: heartbeatWeek(heartbeat, window.start, window.end) }),
    };
  });
  return { window, rows };
}

/** "Dec 7 – Dec 13": the first to the last day of the week, with the year when they differ. */
export function periodLabel({ start, end }: ReportWindow, timeZone: string): string {
  const first = formatDateTime(new Date(start * 1000), 'MMM d, yyyy', timeZone);
  const last = formatDateTime(new Date((end - 1) * 1000), 'MMM d, yyyy', timeZone);
  const firstComma = first.lastIndexOf(', ');
  const lastComma = last.lastIndexOf(', ');
  return first.slice(firstComma) === last.slice(lastComma)
    ? `${first.slice(0, firstComma)} – ${last.slice(0, lastComma)}`
    : `${first} – ${last}`;
}

function percent(value: number): string {
  return value === 100 ? '100%' : formatPercent(value, 2);
}

// Minutes are precise enough for a week, but a sub-minute outage must not read as "0m".
function duration(seconds: number): string {
  return formatDuration(seconds * 1000, seconds < 60 ? undefined : { minUnit: 'minutes' });
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function hasProblems({ downNow, current, heartbeat }: ReportRow): boolean {
  const badRuns = heartbeat ? heartbeat.late + heartbeat.failed + heartbeat.missed : 0;
  return downNow || current.downtimeSec > 0 || current.incidents > 0 || badRuns > 0;
}

function downtimeLine({ downNow, current }: ReportRow): string | undefined {
  const down =
    current.downtimeSec > 0 || current.incidents > 0
      ? `${duration(current.downtimeSec)} down over ${plural(current.incidents, 'incident')}`
      : undefined;
  if (!downNow) return down;
  return down ? `${down}, down now` : 'Down now';
}

function runsLine({ heartbeat }: ReportRow): string | undefined {
  if (!heartbeat) return undefined;
  const { ok, late, failed, missed, maxLateSec, complete } = heartbeat;
  const recorded = ok + late + failed + missed;
  if (!complete && recorded === 0) return "Run history doesn't reach back to this week";
  const total = complete
    ? plural(recorded, 'run')
    : `${plural(recorded, 'run')} recorded (history incomplete)`;
  const lateNote = late > 0 && maxLateSec > 0 ? ` (up to ${duration(maxLateSec)})` : '';
  return `${total}: ${late} late${lateNote}, ${missed} missed, ${failed} failed`;
}

type ReportMonitor = Pick<ReportRow, 'monitorId' | 'name'>;

type ReportProblem = ReportMonitor & {
  /** 'degraded' when only the job's runs went wrong. */
  severity: 'down' | 'degraded';
  uptime: string;
  /** Absent when the week before has no data. */
  weekBefore?: string;
  downtime?: string;
  runs?: string;
};

/** The report in words, for the emails and the status page to lay out. */
export type ReportSummary = {
  period: string;
  headline: string;
  problems: ReportProblem[];
  /** Monitors without problems; empty groups are left out. */
  groups: { label: string; monitors: ReportMonitor[] }[];
};

function describeProblem(row: ReportRow): ReportProblem {
  const { monitorId, name, current, previous } = row;
  const downtime = downtimeLine(row);
  const runs = runsLine(row);
  return {
    monitorId,
    name,
    severity: downtime ? 'down' : 'degraded',
    uptime: current.uptimePercent === null ? 'no data' : percent(current.uptimePercent),
    ...(previous.uptimePercent !== null && { weekBefore: percent(previous.uptimePercent) }),
    ...(downtime && { downtime }),
    ...(runs && { runs }),
  };
}

export function summarizeReport({ window, rows }: WeeklyReport, timeZone: string): ReportSummary {
  const problems: ReportProblem[] = [];
  const incomplete: ReportMonitor[] = [];
  const noData: ReportMonitor[] = [];
  const allGood: ReportMonitor[] = [];
  for (const row of rows) {
    const monitor = { monitorId: row.monitorId, name: row.name };
    if (hasProblems(row)) problems.push(describeProblem(row));
    else if (row.current.uptimePercent === null) noData.push(monitor);
    else if (row.heartbeat?.complete === false) incomplete.push(monitor);
    else allGood.push(monitor);
  }
  return {
    period: periodLabel(window, timeZone),
    headline:
      problems.length > 0
        ? `${problems.length} of ${plural(rows.length, 'monitor')} had problems`
        : 'No monitors had problems',
    problems,
    groups: [
      { label: 'Run history incomplete', monitors: incomplete },
      { label: 'No data', monitors: noData },
      { label: 'All good', monitors: allGood },
    ].filter(({ monitors }) => monitors.length > 0),
  };
}
