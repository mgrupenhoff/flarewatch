// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { StatusView } from '@flarewatch/shared';
import { routeTree } from '@/routeTree.gen';
import { createQueryClient } from '@/lib/query/client';
import { qk } from '@/lib/query/keys';
import type { Viewer } from '@/lib/operator.server';
import type { Snapshot } from '@/lib/public-view';
import { reportSettings } from '@/lib/report-settings';
import type { Session } from '@/lib/session';
import * as theme from '@/lib/theme-server';
import { restoreAfterEach } from '../helpers/config';

const sec = (iso: string) => Date.parse(iso) / 1000;
const NOW = '2026-12-22T17:00:00Z';
const STARTED = sec('2026-12-02T00:00:00Z');

restoreAfterEach(reportSettings, ['day', 'timeZone']);

const state: StatusView = {
  lastUpdate: sec(NOW),
  monitors: {
    api: {
      status: 'up',
      startedAt: STARTED,
      incidents: [
        // 15 minutes on Wednesday, December 16.
        { start: [sec('2026-12-16T10:00:00Z')], end: sec('2026-12-16T10:15:00Z'), error: ['x'] },
      ],
    },
    web: { status: 'up', startedAt: STARTED, incidents: [] },
  },
};

function snapshotWith(view: StatusView | null): Snapshot {
  return {
    monitors: [
      { id: 'api', name: 'Payments API', method: 'GET' },
      { id: 'web', name: 'Website', method: 'GET' },
      { id: 'new', name: 'New service', method: 'GET' },
    ],
    groups: {},
    state: view,
    maintenances: [],
    announcements: [],
  };
}

const closers: (() => void)[] = [];

async function openPage(
  path: string,
  { viewer = 'operator', view = state }: { viewer?: Viewer; view?: StatusView | null } = {},
) {
  vi.spyOn(theme, 'getThemePreferenceServerFn').mockResolvedValue('system');
  const session: Session = {
    viewer,
    name: viewer === 'visitor' ? null : 'ops',
    signedInAt: viewer === 'visitor' ? null : 1,
    canSignIn: true,
    passwordSignIn: true,
    providers: [],
    privateOnly: false,
  };
  const queryClient = createQueryClient();
  for (const key of [qk.operatorSnapshot, qk.memberSnapshot, qk.visitorSnapshot]) {
    queryClient.setQueryData(key, snapshotWith(view));
  }
  queryClient.setQueryData(qk.config, { subscribers: { enabled: false } });
  queryClient.setQueryData(qk.session, session);
  queryClient.setQueryData(qk.uiPrefs, { collapsedGroups: [] });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const ui = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
    { container: document },
  );
  closers.push(() => {
    ui.unmount();
    queryClient.clear();
  });
  return router;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await vi.advanceTimersByTimeAsync(50);
  });
const disabled = (name: string) => screen.getByRole('button', { name }).hasAttribute('disabled');

it('shows the latest finished week with its problems and groups', async () => {
  await openPage('/report');

  expect(screen.getByRole('heading', { name: 'Weekly report' })).toBeTruthy();
  expect(screen.getByText('Dec 14 – Dec 20')).toBeTruthy();
  expect(screen.getByText('1 of 3 monitors had problems')).toBeTruthy();
  expect(screen.getByText('15m down over 1 incident')).toBeTruthy();
  // 15 of the week's 10,080 minutes.
  expect(screen.getByText('99.85%')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Payments API' }).getAttribute('href')).toBe(
    '/monitors/api',
  );
  const good = within(screen.getByRole('region', { name: /All good/ }));
  const website = good.getByRole('link', { name: 'Website' });
  expect(website.getAttribute('href')).toBe('/monitors/web');
  expect(website.dataset.slot).toBe('badge');
  const noData = within(screen.getByRole('region', { name: /No data/ }));
  expect(noData.getByRole('link', { name: 'New service' })).toBeTruthy();
});

it('moves between the weeks that have data and stops at both ends', async () => {
  const router = await openPage('/report');
  expect(disabled('Next week')).toBe(true);

  await press('Previous week');
  expect(screen.getByText('Dec 7 – Dec 13')).toBeTruthy();
  expect(screen.getByText('No monitors had problems')).toBeTruthy();
  expect(router.state.location.search).toMatchObject({ week: '2026-12-07' });

  // Monitoring started on Wednesday, December 2.
  await press('Previous week');
  expect(screen.getByText('Nov 30 – Dec 6')).toBeTruthy();
  expect(disabled('Previous week')).toBe(true);

  await press('Next week');
  await press('Next week');
  expect(screen.getByText('Dec 14 – Dec 20')).toBeTruthy();
  expect(router.state.location.href).toBe('/report?week=2026-12-14');
});

it('jumps to a week picked from the list of weeks with data', async () => {
  const router = await openPage('/report');
  const picker = screen.getByRole('combobox', { name: 'Week' });
  expect(within(picker).getByText('Dec 14 – Dec 20')).toBeTruthy();

  await act(async () => {
    fireEvent.click(picker);
    await vi.advanceTimersByTimeAsync(50);
  });
  const options = screen.getAllByRole('option');
  expect(options.map((option) => option.textContent)).toEqual([
    'Dec 14 – Dec 20',
    'Dec 7 – Dec 13',
    'Nov 30 – Dec 6',
  ]);

  await act(async () => {
    fireEvent.pointerDown(options[2]!);
    fireEvent.click(options[2]!);
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(router.state.location.href).toBe('/report?week=2026-11-30');
  expect(within(picker).getByText('Nov 30 – Dec 6')).toBeTruthy();
  expect(disabled('Previous week')).toBe(true);
});

it('names the latest week in the URL without adding a history entry', async () => {
  const router = await openPage('/');
  await act(async () => {
    await router.navigate({ to: '/report' });
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(router.state.location.href).toBe('/report?week=2026-12-14');

  await act(async () => {
    router.history.back();
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(router.state.location.pathname).toBe('/');
});

it.each(['2026-12-15', '2030-01-07', '2020-01-06', 'nonsense'])(
  'falls back to the latest week for week=%s',
  async (week) => {
    const router = await openPage(`/report?week=${week}`);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(router.state.location.href).toBe('/report?week=2026-12-14');
    expect(screen.getByText('Dec 14 – Dec 20')).toBeTruthy();
    expect(disabled('Next week')).toBe(true);
  },
);

it("follows the report's own day and zone, not the page's", async () => {
  reportSettings.day = 'wednesday';
  reportSettings.timeZone = 'Pacific/Auckland';
  // It is already Wednesday, December 23 in Auckland, so that week has just ended.
  await openPage('/report?week=2026-12-16');
  expect(screen.getByText('Dec 16 – Dec 22')).toBeTruthy();
  expect(disabled('Next week')).toBe(true);
});

it.each([
  ['no hub state', null],
  ['no finished week of data', { lastUpdate: sec(NOW), monitors: {} }],
])('shows an empty state with %s', async (_name, view) => {
  await openPage('/report', { view });
  expect(screen.getByText('No report yet')).toBeTruthy();
});

it.each<[Viewer, string]>([
  ['member', '/report'],
  ['visitor', '/report'],
  ['operator', '/report?view=visitor'],
])('sends a %s at %s to the home page, without a Report link', async (viewer, path) => {
  const router = await openPage(path, { viewer });
  expect(router.state.location.pathname).toBe('/');
  expect(screen.getByRole('link', { name: 'History' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Report' })).toBeNull();
});

it('links to the report from the header for the operator', async () => {
  await openPage('/');
  const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
  expect(nav.getByRole('link', { name: 'Report' }).getAttribute('href')).toBe('/report');
});

const emailOutcome = () => screen.getByRole('status', { name: 'Email result' }).textContent;

it('emails the week being viewed and forgets the outcome on another week', async () => {
  const fetch = vi.fn(async (_input: string, _init?: RequestInit) =>
    Response.json({ sent: 1, failed: 0 }),
  );
  vi.stubGlobal('fetch', fetch);
  await openPage('/report');

  await press('Email this report');
  expect(fetch).toHaveBeenCalledWith('/api/admin/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week: '2026-12-14' }),
  });
  expect(emailOutcome()).toBe('Sent');

  await press('Previous week');
  expect(emailOutcome()).toBe('');
});

it('waits for the answer before sending again', async () => {
  let answer!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
  );
  await openPage('/report');
  await press('Email this report');
  expect(disabled('Email this report')).toBe(true);
  await act(async () => {
    answer(Response.json({ sent: 1, failed: 0 }));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(disabled('Email this report')).toBe(false);
});

it.each([
  [200, { sent: 1, failed: 2 }, '2 of 3 emails failed'],
  [200, { sent: 0, failed: 1 }, 'Failed to send'],
  [400, { error: 'No email channel is set up.' }, 'No email channel is set up.'],
])('shows what went wrong on a %i', async (status, body, message) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body, { status })),
  );
  await openPage('/report');
  await press('Email this report');
  expect(emailOutcome()).toBe(message);
});
