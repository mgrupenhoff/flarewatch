import { createLogger, getErrorMessage, withTimeout, type EmailAlert } from '@flarewatch/shared';
import { formatEmailAlert } from './templates/resend';
import { buildTemplateContext, summaryContext, type NotificationContext } from './webhook';

const log = createLogger('AlertEmail');

export const DEFAULT_EMAIL_MARGIN_MS = 5_000;

export type AlertEmailMessage = {
  from: string;
  to: string[];
  subject: string;
  text: string;
};

/** An email's subject and plain text body. */
export type ReportMessage = { subject: string; text: string };

export type AlertEmailBinding = {
  send(message: AlertEmailMessage): Promise<unknown>;
};

const MISSING_BINDING =
  'ALERT_EMAIL binding is missing: add [[send_email]] name = "ALERT_EMAIL" to services/worker/wrangler.toml';

export function sendAlertEmail(
  binding: AlertEmailBinding | undefined,
  entry: EmailAlert,
  contexts: NotificationContext[],
  timeoutMs?: number,
): Promise<boolean> {
  const ctx = contexts.length > 1 ? summaryContext(contexts) : contexts[0]!;
  const message = formatEmailAlert(buildTemplateContext(ctx));
  return deliver(binding, entry, message, timeoutMs, { kind: 'alert', monitors: contexts.length });
}

/** The weekly report, already formatted, to one email channel. */
export function sendReportEmail(
  binding: AlertEmailBinding | undefined,
  entry: EmailAlert,
  message: ReportMessage,
  timeoutMs?: number,
): Promise<boolean> {
  return deliver(binding, entry, message, timeoutMs, { kind: 'report' });
}

async function deliver(
  binding: AlertEmailBinding | undefined,
  entry: EmailAlert,
  { subject, text }: ReportMessage,
  timeoutMs: number | undefined,
  logFields: { kind: 'alert'; monitors: number } | { kind: 'report' },
): Promise<boolean> {
  if (!binding) {
    log.error(MISSING_BINDING);
    return false;
  }
  try {
    const sending = binding.send({ from: entry.from, to: [entry.to], subject, text });
    await (timeoutMs !== undefined ? withTimeout(sending, timeoutMs) : sending);
    log.info('Sent', logFields);
    return true;
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : undefined;
    const cause = getErrorMessage(error)
      .replaceAll(entry.to, '<recipient>')
      .replaceAll(entry.from, '<sender>');
    log.error('Error', { ...(code ? { code } : {}), error: cause });
    return false;
  }
}
