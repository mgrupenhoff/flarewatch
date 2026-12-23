import { createFileRoute, redirect } from '@tanstack/react-router';
import { ReportPage } from '@/components/routes/report-page';
import { isWeekKey } from '@/lib/email-report';
import { snapshotQuery, loadQuery } from '@/lib/query/monitors.queries';
import { audienceOf } from '@/lib/session';

interface ReportSearch {
  /** The week's first day. The loader fills in the latest week when it is absent or unavailable. */
  week?: string | undefined;
}

export const Route = createFileRoute('/report')({
  validateSearch: ({ week }): ReportSearch => ({
    week: isWeekKey(week) ? week : undefined,
  }),
  beforeLoad: ({ context, search }) => {
    if (audienceOf(context.session, search.view) !== 'operator') throw redirect({ to: '/' });
  },
  loaderDeps: ({ search }) => ({ week: search.week }),
  loader: async ({ context, deps }) => {
    const { state } = await loadQuery(context.queryClient, snapshotQuery('operator'));
    const loaderNowMs = Date.now();
    // Loaded on demand to keep croner out of the entry chunk.
    const { availableWeeks } = await import('@/lib/report-weeks');
    const weeks = state ? availableWeeks(state, loaderNowMs) : [];
    const [latest] = weeks;
    if (latest && !weeks.some(({ key }) => key === deps.week)) {
      throw redirect({ to: '/report', search: { week: latest.key }, replace: true });
    }
    return { loaderNowMs };
  },
  component: ReportPage,
});
