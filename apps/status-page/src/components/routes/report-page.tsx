import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { IconChevronLeft, IconChevronRight, IconReport } from '@tabler/icons-react';
import {
  buildWeeklyReport,
  periodLabel,
  summarizeReport,
  type ReportSummary,
} from '@flarewatch/shared/weekly-report';
import { EmailReport } from '@/components/email-report';
import { StaleDataNotice } from '@/components/stale-data-notice';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PAGE_CONTAINER_CLASSES } from '@/lib/constants';
import { useNow } from '@/lib/hooks/use-now';
import { usePageHydrated } from '@/lib/hooks/use-page-hydration';
import { snapshotQuery } from '@/lib/query/monitors.queries';
import { reportSettings } from '@/lib/report-settings';
import { availableWeeks } from '@/lib/report-weeks';

const reportRoute = getRouteApi('/report');

export function ReportPage() {
  usePageHydrated();
  const {
    data: { monitors, state },
  } = useSuspenseQuery(snapshotQuery('operator'));
  const { loaderNowMs } = reportRoute.useLoaderData();
  const lastUpdate = state?.lastUpdate ?? 0;
  const nowMs = useNow({ serverTime: loaderNowMs, lastUpdate });
  const { week: selected } = reportRoute.useSearch();
  const navigate = reportRoute.useNavigate();

  const weeks = state ? availableWeeks(state, nowMs) : [];
  const index = Math.max(
    0,
    weeks.findIndex(({ key }) => key === selected),
  );
  const week = weeks[index];

  if (!state || !week) {
    return (
      <div className={PAGE_CONTAINER_CLASSES}>
        <h1 className="mb-4 text-2xl font-bold text-foreground">Weekly report</h1>
        <EmptyState
          icon={IconReport}
          title="No report yet"
          description="The first report appears once a full week has ended."
        />
      </div>
    );
  }

  const report = buildWeeklyReport({
    ...week,
    monitors,
    states: state.monitors,
  });
  const summary = summarizeReport(report, reportSettings.timeZone);

  function showWeek(key: string | undefined) {
    void navigate({ search: (prev) => ({ ...prev, week: key }) });
  }

  return (
    <div className={PAGE_CONTAINER_CLASSES}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Weekly report</h1>
          <div className="mt-2 flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label="Previous week"
              disabled={index === weeks.length - 1}
              onClick={() => showWeek(weeks[index + 1]?.key)}
            >
              <IconChevronLeft aria-hidden="true" className="size-4" />
            </Button>
            <Select value={week.key} onValueChange={(key) => showWeek(key ?? undefined)}>
              <SelectTrigger size="sm" aria-label="Week" className="min-w-40">
                <SelectValue>{summary.period}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {weeks.map(({ key, window }) => (
                  <SelectItem key={key} value={key}>
                    {periodLabel(window, reportSettings.timeZone)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              aria-label="Next week"
              disabled={index === 0}
              onClick={() => showWeek(weeks[index - 1]?.key)}
            >
              <IconChevronRight aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
        <EmailReport key={week.key} week={week.key} />
      </div>

      <StaleDataNotice lastUpdate={lastUpdate} nowMs={nowMs} />
      <ReportBody summary={summary} />
    </div>
  );
}

function ReportBody({ summary: { headline, problems, groups } }: { summary: ReportSummary }) {
  const good = problems.length === 0;
  return (
    <div className="space-y-3">
      <Card size="flush" variant={good ? 'operational' : 'degraded'}>
        <p
          className={`px-4 py-3 text-base font-semibold ${good ? 'text-status-operational-text' : 'text-status-degraded-text'}`}
        >
          {headline}
        </p>
      </Card>
      {problems.map((problem) => (
        <ProblemCard key={problem.monitorId} problem={problem} />
      ))}
      {groups.map(({ label, monitors }) => (
        <section key={label} aria-label={label} className="pt-3">
          <h2 className="mb-2 text-sm font-semibold text-foreground">
            {label}{' '}
            <span className="font-normal text-muted-foreground">{`(${monitors.length})`}</span>
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {monitors.map(({ monitorId, name }) => (
              <Badge
                key={monitorId}
                variant="outline"
                render={<Link to="/monitors/$monitorId" params={{ monitorId }} />}
              >
                {name}
              </Badge>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ProblemCard({ problem }: { problem: ReportSummary['problems'][number] }) {
  const { monitorId, name, severity, uptime, weekBefore, downtime, runs } = problem;
  return (
    <Card size="flush" variant={severity}>
      <div className="px-4 py-3">
        <h2 className="font-semibold text-foreground">
          <Link to="/monitors/$monitorId" params={{ monitorId }} className="hover:underline">
            {name}
          </Link>
        </h2>
        <p className="mt-1 tabular-nums text-muted-foreground">
          <span className="text-xl font-semibold text-foreground">{uptime}</span>
          {' uptime'}
          {weekBefore && ` · week before ${weekBefore}`}
        </p>
        {downtime && <p className="mt-1 text-foreground">{downtime}</p>}
        {runs && <p className="mt-1 text-foreground">{runs}</p>}
      </div>
    </Card>
  );
}
