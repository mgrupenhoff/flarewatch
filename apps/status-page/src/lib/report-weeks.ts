import type { StatusView } from '@flarewatch/shared';
import { reportWeeks, type ReportWeek } from '@flarewatch/shared/weekly-report';
import { reportSettings } from './report-settings';

/** The weeks the Report page offers, newest first. */
export function availableWeeks(state: StatusView, nowMs: number): ReportWeek[] {
  // A week from before monitoring began would read as a week without problems.
  const firstStart = Math.min(
    ...Object.values(state.monitors).map(({ startedAt }) => startedAt ?? Infinity),
  );
  return reportWeeks(reportSettings.day, reportSettings.timeZone, Math.floor(nowMs / 1000)).filter(
    ({ window }) => window.end > firstStart,
  );
}
