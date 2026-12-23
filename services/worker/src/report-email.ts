import type { EmailAlert, WorkerConfig } from '@flarewatch/shared';
import { buildWeeklyReport, reportWeeks } from '@flarewatch/shared/weekly-report';
import { getHub, type Env } from './env';
import { reportChannels, sendWeeklyReports } from './notifications/weekly-report';

function refuse(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * Emails one finished week to the operator's email channels, for the Report page's button. It
 * skips the hub's weekly guard, so the scheduled report still goes out.
 */
export async function handleReportEmail(
  request: Request,
  env: Env,
  config: WorkerConfig,
  emails: EmailAlert[],
): Promise<Response> {
  const { monitors, notification } = config;
  const timeZone = notification?.timeZone ?? 'UTC';
  const now = Math.floor(Date.now() / 1000);
  const key = new URL(request.url).searchParams.get('week');
  const week = reportWeeks(notification?.weeklyReport?.day, timeZone, now).find(
    (candidate) => candidate.key === key,
  );
  if (!week) return refuse('Unknown week', 404);
  if (!env.ALERT_EMAIL) return refuse('The monitor worker has no ALERT_EMAIL binding.', 400);

  const channels = reportChannels(emails, monitors);
  if (channels.length === 0) {
    return refuse('No email channel gets any of the monitors. Check notification.email.', 400);
  }

  const view = await getHub(env).view();
  const report = buildWeeklyReport({
    ...week,
    monitors,
    states: view.monitors,
  });
  const delivery = await sendWeeklyReports(
    env.ALERT_EMAIL,
    channels,
    report,
    timeZone,
    env.PUBLIC_ORIGIN,
  );
  return Response.json(delivery);
}
