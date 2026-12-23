import type { WeeklyReportConfig } from '@flarewatch/shared';

export type ReportSettings = Pick<WeeklyReportConfig, 'day'> & { timeZone: string };

declare const __REPORT_SETTINGS__: ReportSettings;

/** Only the week's day and zone ship to the browser: the worker config also holds addresses and targets. */
export const reportSettings: ReportSettings = __REPORT_SETTINGS__;
