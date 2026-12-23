import { isJsonObject } from '@flarewatch/shared';
import { requestOk } from './query/request';

/** How many email channels got the report. */
export type ReportDelivery = { sent: number; failed: number };

export function isReportDelivery(value: unknown): value is ReportDelivery {
  return isJsonObject(value) && typeof value.sent === 'number' && typeof value.failed === 'number';
}

export function isWeekKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Emails the week to the operator's email channels. The error carries the server's reason. */
export async function emailReport(week: string): Promise<ReportDelivery> {
  const response = await requestOk('/api/admin/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!isReportDelivery(body)) throw new Error('Unexpected response shape');
  return body;
}
