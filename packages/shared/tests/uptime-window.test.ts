import { describe, expect, it } from 'vite-plus/test';
import { downtimeInWindow, formatDateTime, formatDuration } from '../src/utils';

describe('downtimeInWindow', () => {
  it('counts only the overlap with the window', () => {
    expect(downtimeInWindow([{ start: [50], end: 150, error: ['x'] }], 100, 200)).toBe(50);
  });

  it('treats an open incident as running to the window end', () => {
    expect(downtimeInWindow([{ start: [150], error: ['x'] }], 100, 200)).toBe(50);
  });

  it('ignores incidents outside the window', () => {
    expect(downtimeInWindow([{ start: [0], end: 90, error: ['x'] }], 100, 200)).toBe(0);
  });

  it('counts overlapping incidents once', () => {
    const incidents = [
      { start: [110], end: 150, error: ['x'] },
      { start: [130], end: 170, error: ['y'] },
    ];
    expect(downtimeInWindow(incidents, 100, 200)).toBe(60);
  });

  it('skips incidents with no start', () => {
    expect(downtimeInWindow([{ start: [], end: 150, error: [] }], 100, 200)).toBe(0);
  });
});

describe('formatDateTime', () => {
  it('formats MMM d', () => {
    expect(formatDateTime(new Date(Date.UTC(2026, 11, 7, 12)), 'MMM d', 'UTC')).toBe('Dec 7');
  });
});

describe('formatDuration', () => {
  it('formats seconds', () => {
    expect(formatDuration(5000)).toBe('5s');
    expect(formatDuration(45000)).toBe('45s');
  });

  it('formats minutes and seconds', () => {
    expect(formatDuration(90000)).toBe('1m 30s');
    expect(formatDuration(125000)).toBe('2m 5s');
  });

  it('keeps a zero secondary unit unpadded', () => {
    expect(formatDuration(240000)).toBe('4m 0s');
    expect(formatDuration(7200000)).toBe('2h 0m');
    expect(formatDuration(3660000)).toBe('1h 1m');
  });

  it('formats hours and minutes', () => {
    expect(formatDuration(4320000)).toBe('1h 12m');
  });

  it('formats days and hours', () => {
    expect(formatDuration(90000000)).toBe('1d 1h');
    expect(formatDuration(86400000)).toBe('1d 0h');
  });

  it('handles zero and negative values', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(-1000)).toBe('0m');
  });

  it('respects minUnit option', () => {
    expect(formatDuration(30000, { minUnit: 'minutes' })).toBe('0m');
    expect(formatDuration(90000, { minUnit: 'minutes' })).toBe('1m');
  });
});
