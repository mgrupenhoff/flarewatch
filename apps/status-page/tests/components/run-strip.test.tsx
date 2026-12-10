// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vite-plus/test';

import { RunStrip } from '../../src/components/run-strip';
import { formatUtcShort, type HeartbeatSchedule } from '@flarewatch/shared';

describe('RunStrip', () => {
  it('labels a failed run cell with its time and outcome', () => {
    const { container } = render(
      <RunStrip
        heartbeat={{
          phase: 'up',
          lastRunSec: 1234,
          lastResult: 'fail',
          nowSec: 1234,
          runs: [{ at: 1234, outcome: 'fail' }],
        }}
        schedule={{ periodSeconds: 3600 }}
        graceSeconds={0}
      />,
    );

    const failCell = container.querySelector('[role="group"] [aria-label*="Failed at"]');
    expect(failCell).toBeTruthy();
    expect(failCell!.getAttribute('aria-label')).toContain(formatUtcShort(1234));
  });

  it('opens the run detail on tap', async () => {
    const { container } = render(
      <RunStrip
        heartbeat={{
          phase: 'up',
          lastRunSec: 1234,
          lastResult: 'fail',
          nowSec: 1234,
          runs: [{ at: 1234, outcome: 'fail' }],
        }}
        schedule={{ periodSeconds: 3600 }}
        graceSeconds={0}
      />,
    );

    const failCell = container.querySelector<HTMLElement>(
      '[role="group"] [aria-label*="Failed at"]',
    );
    fireEvent.click(failCell!);

    expect(await screen.findByText(`Failed at ${formatUtcShort(1234)}`)).toBeTruthy();
  });

  it('labels a late run using its cron schedule', () => {
    const schedule: HeartbeatSchedule = {
      cron: '0 10 * * 3',
      timezone: 'America/Los_Angeles',
    };
    const firstOk = Date.parse('2026-01-07T18:00:00Z') / 1000;
    // Next due is Wed 2026-01-14 10:00 PST (18:00Z); plus 1h grace + 30m late = 19:30Z.
    const lateAt = Date.parse('2026-01-14T19:30:00Z') / 1000;
    const { container } = render(
      <RunStrip
        heartbeat={{
          phase: 'up',
          lastRunSec: lateAt,
          lastResult: 'success',
          nowSec: lateAt + 60,
          runs: [
            { at: firstOk, outcome: 'ok' },
            { at: lateAt, outcome: 'late' },
          ],
        }}
        schedule={schedule}
        graceSeconds={3600}
      />,
    );

    const lateCell = container.querySelector('[role="group"] [aria-label*="Received 30m 0s late"]');
    expect(lateCell).toBeTruthy();
  });
});
