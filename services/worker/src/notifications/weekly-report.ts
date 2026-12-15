import {
  createLogger,
  formatDateTime,
  formatDuration,
  formatPercent,
  type EmailAlert,
} from '@flarewatch/shared';
import type { ReportRow, ReportWindow, WeeklyReport } from '../hub/weekly-report';
import {
  DEFAULT_EMAIL_MARGIN_MS,
  sendReportEmail,
  type AlertEmailBinding,
  type ReportMessage,
} from './email';
import { singleLine, stripControlChars } from './templates/format';
import { routes } from './webhook';

const log = createLogger('WeeklyReport');

/** "Dec 7 – Dec 13": the first to the last day of the week, with the year when they differ. */
function periodLabel({ start, end }: ReportWindow, timeZone: string): string {
  const day = (seconds: number, pattern: 'MMM d' | 'MMM d, yyyy') =>
    formatDateTime(new Date(seconds * 1000), pattern, timeZone);
  // 'iso' starts with the four-digit year.
  const year = (seconds: number) =>
    formatDateTime(new Date(seconds * 1000), 'iso', timeZone).slice(0, 4);
  const last = end - 1;
  const sameYear = year(start) === year(last);
  const pattern = sameYear ? 'MMM d' : 'MMM d, yyyy';
  return `${day(start, pattern)} – ${day(last, pattern)}`;
}

function percent(value: number | null): string {
  if (value === null) return 'no data';
  return value === 100 ? '100%' : formatPercent(value, 2);
}

function duration(seconds: number): string {
  return formatDuration(seconds * 1000, { minUnit: 'minutes' });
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
  const total = complete ? plural(ok + late + failed + missed, 'run') : 'last 90 runs';
  const lateNote = late > 0 && maxLateSec > 0 ? ` (up to ${duration(maxLateSec)})` : '';
  return `${total}: ${late} late${lateNote}, ${missed} missed, ${failed} failed`;
}

function problemLines(row: ReportRow): string[] {
  const lines = [
    `Uptime ${percent(row.current.uptimePercent)} (week before: ${percent(row.previous.uptimePercent)})`,
    downtimeLine(row),
    runsLine(row),
  ];
  return [singleLine(row.name), ...lines.filter((line) => line !== undefined).map((l) => `  ${l}`)];
}

function summaryLine(period: string, problems: number, total: number): string {
  return problems > 0
    ? `${period}: ${problems} of ${total} monitors had problems.`
    : `${period}: no monitor had problems. All good!`;
}

/** The report for one email channel, or undefined when the channel routes none of its monitors. */
export function formatWeeklyReport(
  report: WeeklyReport,
  channel: { monitors?: string[] },
  timeZone: string,
): ReportMessage | undefined {
  const rows = report.rows.filter((row) => routes(channel, row.monitorId));
  if (rows.length === 0) return undefined;
  const period = periodLabel(report.window, timeZone);
  const flagged = rows.map((row) => ({ row, problem: hasProblems(row) }));
  const problems = flagged.filter(({ problem }) => problem).map(({ row }) => row);
  const allGood = flagged.filter(({ problem }) => !problem).map(({ row }) => row);
  const sections = [
    summaryLine(period, problems.length, rows.length),
    ...problems.map((row) => problemLines(row).join('\n')),
    ...(allGood.length > 0
      ? [`All good: ${allGood.map((row) => singleLine(row.name)).join(', ')}`]
      : []),
  ];
  return {
    subject: `📊 FlareWatch weekly report: ${period}`,
    text: stripControlChars(sections.join('\n\n')),
  };
}

/**
 * Sends the report to each email channel that routes any of its monitors. A failed or skipped
 * send isn't retried: the hub has already recorded the week as sent.
 */
export async function sendWeeklyReports(
  binding: AlertEmailBinding | undefined,
  emails: EmailAlert[],
  report: WeeklyReport,
  timeZone: string,
  canSend: () => boolean,
): Promise<void> {
  for (const email of emails) {
    const message = formatWeeklyReport(report, email, timeZone);
    if (!message) continue;
    if (!canSend()) {
      log.warn('Skipping weekly report: no subrequests left');
      return;
    }
    await sendReportEmail(binding, email, message, DEFAULT_EMAIL_MARGIN_MS);
  }
}
