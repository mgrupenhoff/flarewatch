import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconMail } from '@tabler/icons-react';
import { getErrorMessage } from '@flarewatch/shared';
import { Button } from '@/components/ui/button';
import { emailReport, type ReportDelivery } from '@/lib/email-report';
import { reportError } from '@/lib/query/request';
import { cn } from '@/lib/utils';

function outcomeText({ sent, failed }: ReportDelivery): string {
  if (failed === 0) return 'Sent';
  return sent === 0 ? 'Failed to send' : `${failed} of ${sent + failed} emails failed`;
}

/** Key it by week, so another week starts without this one's outcome. */
export function EmailReport({ week }: { week: string }) {
  const queryClient = useQueryClient();
  const { isPending, data, error, mutate } = useMutation({
    mutationFn: () => emailReport(week),
    onError: (failure) => reportError(queryClient, failure),
  });

  return (
    <div>
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        aria-busy={isPending}
        onClick={() => mutate()}
      >
        <IconMail data-icon="inline-start" aria-hidden="true" className="size-4" />
        Email this report
      </Button>
      <span role="status" aria-label="Email result" className="text-xs">
        {data && (
          <span
            className={cn(
              'ml-2',
              data.failed > 0 ? 'text-status-down-text' : 'text-muted-foreground',
            )}
          >
            {outcomeText(data)}
          </span>
        )}
        {error && <span className="ml-2 text-status-down-text">{getErrorMessage(error)}</span>}
      </span>
    </div>
  );
}
