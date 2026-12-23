import { createFileRoute } from '@tanstack/react-router';
import { isJsonObject } from '@flarewatch/shared';
import { jsonError, readBody } from '@/lib/admin-http';
import { isWeekKey } from '@/lib/email-report';
import { emailWeeklyReport } from '@/lib/monitor-worker';

export const Route = createFileRoute('/api/admin/report')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        try {
          const body = await readBody(request);
          if (!isJsonObject(body) || !isWeekKey(body.week) || Object.keys(body).length !== 1) {
            return jsonError('Send { "week": "<the week\'s first day, YYYY-MM-DD>" }', 400);
          }
          const answer = await emailWeeklyReport(body.week);
          return 'error' in answer ? jsonError(answer.error, answer.status) : Response.json(answer);
        } catch (error) {
          console.error('Error emailing the report:', error);
          return jsonError('Internal server error', 500);
        }
      },
    },
  },
});
