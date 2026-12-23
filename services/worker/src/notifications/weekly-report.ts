import { createLogger, type EmailAlert, type Monitor } from '@flarewatch/shared';
import {
  summarizeReport,
  weekKey,
  type ReportSummary,
  type WeeklyReport,
} from '@flarewatch/shared/weekly-report';
import { DeliveryQueue, OPERATOR_CONCURRENCY } from './delivery-queue';
import {
  DEFAULT_EMAIL_MARGIN_MS,
  sendReportEmail,
  type AlertEmailBinding,
  type EmailContent,
} from './email';
import { singleLine } from './templates/format';
import { routes } from './webhook';
import { reportHtml } from './weekly-report-html';

const log = createLogger('WeeklyReport');

function reportText(
  { period, headline, problems, groups }: ReportSummary,
  reportUrl?: string,
): string {
  const problemSections = problems.map(({ name, uptime, weekBefore, downtime, runs }) => {
    const comparison = weekBefore ? ` (week before: ${weekBefore})` : '';
    const lines = [`Uptime ${uptime}${comparison}`, downtime, runs];
    return [singleLine(name), ...lines.flatMap((line) => (line ? [`  ${line}`] : []))].join('\n');
  });
  const lists = groups.map(
    ({ label, monitors }) => `${label}: ${monitors.map(({ name }) => singleLine(name)).join(', ')}`,
  );
  return [
    `${period}: ${headline}.`,
    ...problemSections,
    lists.join('\n'),
    reportUrl ? `View report: ${reportUrl}` : '',
  ]
    .filter((section) => section !== '')
    .join('\n\n');
}

/** The week's page on the status page, or undefined without a usable PUBLIC_ORIGIN. */
function reportPageUrl(week: string, origin: string | undefined): string | undefined {
  const base = origin ? URL.parse(origin) : null;
  if (base?.protocol !== 'https:' && base?.protocol !== 'http:') return undefined;
  const url = new URL('/report', base.origin);
  url.searchParams.set('week', week);
  return url.href;
}

/** The report for one email channel, or undefined when the channel routes none of its monitors. */
export function formatWeeklyReport(
  report: WeeklyReport,
  channel: { monitors?: string[] },
  timeZone: string,
  origin?: string,
): EmailContent | undefined {
  const rows = report.rows.filter((row) => routes(channel, row.monitorId));
  if (rows.length === 0) return undefined;
  const summary = summarizeReport({ ...report, rows }, timeZone);
  const reportUrl = reportPageUrl(weekKey(report.window, timeZone), origin);
  return {
    subject: `📊 FlareWatch weekly report: ${summary.period}`,
    text: reportText(summary, reportUrl),
    html: reportHtml(summary, reportUrl),
  };
}

/** The email channels that get at least one of the monitors. */
export function reportChannels(emails: EmailAlert[], monitors: Monitor[]): EmailAlert[] {
  return emails.filter((email) => monitors.some(({ id }) => routes(email, id)));
}

/** A failed send isn't retried: the hub has already recorded a scheduled week as sent. */
export async function sendWeeklyReports(
  binding: AlertEmailBinding,
  emails: EmailAlert[],
  report: WeeklyReport,
  timeZone: string,
  origin?: string,
): Promise<{ sent: number; failed: number }> {
  const queue = new DeliveryQueue(() => OPERATOR_CONCURRENCY);
  let sent = 0;
  let failed = 0;
  const deliveries: Promise<void>[] = [];
  for (const email of emails) {
    const message = formatWeeklyReport(report, email, timeZone, origin);
    if (!message) continue;
    deliveries.push(
      queue.add(`email:${email.to.toLowerCase()}`, async () => {
        if (await sendReportEmail(binding, email, message, DEFAULT_EMAIL_MARGIN_MS)) sent++;
        else failed++;
      }),
    );
  }
  if (deliveries.length === 0) return { sent, failed };
  queue.pump();
  await Promise.all(deliveries);
  log.info('Delivery complete', { sent, failed });
  return { sent, failed };
}
