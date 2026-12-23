import { describe, expect, it } from 'vite-plus/test';
import type { ReportRow, WeekStats, WeeklyReport } from '@flarewatch/shared/weekly-report';
import { formatWeeklyReport } from '../../src/notifications/weekly-report';

const DAY = 86400;
const start = Date.UTC(2026, 11, 7) / 1000;
const quiet: WeekStats = { uptimePercent: 100, downtimeSec: 0, incidents: 0 };

function row(monitorId: string, name: string, extra: Partial<ReportRow> = {}): ReportRow {
  return { monitorId, name, downNow: false, previous: quiet, current: quiet, ...extra };
}

function email(rows: ReportRow[], origin?: string) {
  const report: WeeklyReport = {
    window: { previousStart: start - 7 * DAY, start, end: start + 7 * DAY },
    rows,
  };
  const message = formatWeeklyReport(report, {}, 'UTC', origin);
  if (!message?.html) throw new Error('no html');
  return { ...message, html: message.html };
}

const outage = { current: { uptimePercent: 99.85, downtimeSec: 900, incidents: 2 } };

describe('weekly report html', () => {
  it('shows monitor names as text on one line', () => {
    const { html } = email([
      row('api', `<img src=x onerror=alert(1)>\n"A" & 'B'`, outage),
      row('web', '<b>x</b>'),
    ]);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>x');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &quot;A&quot; &amp; &#39;B&#39;');
  });

  it('shows the same facts as the text', () => {
    const { html, text } = email([
      row('api', 'API', outage),
      row('backup', 'Nightly backup', {
        heartbeat: { ok: 5, late: 1, failed: 0, missed: 0, maxLateSec: 720, complete: true },
      }),
      row('web', 'Website'),
      row('docs', 'Docs', { current: { ...quiet, uptimePercent: null } }),
    ]);
    for (const fact of [
      'Dec 7 – Dec 13',
      '2 of 4 monitors had problems',
      'API',
      '99.85%',
      '15m down over 2 incidents',
      'Nightly backup',
      '6 runs: 1 late (up to 12m), 0 missed, 0 failed',
      'No data',
      'Docs',
      'All good',
      'Website',
    ]) {
      expect(html).toContain(fact);
      expect(text).toContain(fact);
    }
  });

  it('links to the page of the reported week', () => {
    const url = 'https://status.example.com/report?week=2026-12-07';
    const { html, text } = email([row('web', 'Web')], 'https://status.example.com');
    expect(html).toContain(`href="${url}"`);
    expect(text.endsWith(`\n\nView report: ${url}`)).toBe(true);
  });

  it('keeps credentials in the origin out of the link', () => {
    const { html, text } = email([row('web', 'Web')], 'https://user:secret@status.example.com');
    expect(html + text).not.toContain('secret');
    expect(text).toContain('https://status.example.com/report?week=2026-12-07');
  });

  it.each([undefined, '', 'status.example.com', 'ftp://status.example.com'])(
    'has no link for the origin %j',
    (origin) => {
      const { html, text } = email([row('web', 'Web')], origin);
      expect(html).not.toContain('href=');
      expect(text).not.toContain('View report');
    },
  );
});
