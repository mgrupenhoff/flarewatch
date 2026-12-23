import type { ReportSummary } from '@flarewatch/shared/weekly-report';
import { escapeHtml } from './escape-html';
import { singleLine } from './templates/format';

type Look = { light: string; dark: string };

function card(light: [bg: string, border: string], dark: [bg: string, border: string]): Look {
  const css = ([bg, border]: [string, string]) =>
    `background-color:${bg};border:1px solid ${border}`;
  return { light: css(light), dark: css(dark) };
}

// The theme of apps/status-page/src/styles.css as hex, since mail apps don't read oklch.
// Mail apps that drop the style block still get the inline light theme.
const LOOKS = {
  page: { light: 'background-color:#ffffff', dark: 'background-color:#0a0a0a' },
  text: { light: 'color:#0a0a0a', dark: 'color:#fafafa' },
  muted: { light: 'color:#737373', dark: 'color:#a1a1a1' },
  pill: card(['#f5f5f5', '#e5e5e5'], ['#262626', '#262626']),
  button: card(['#ffffff', '#e5e5e5'], ['#171717', '#3a3a3a']),
  operational: card(['#ecfdf5', '#a4f4cf'], ['#071411', '#004f3b']),
  degraded: card(['#fffbeb', '#fee685'], ['#1c0f07', '#973c00']),
  down: card(['#fef2f2', '#ffc9c9'], ['#1c090a', '#82181a']),
  operationalText: { light: 'color:#007e54', dark: 'color:#00bc7d' },
  degradedText: { light: 'color:#ab5900', dark: 'color:#fe9a00' },
} satisfies Record<string, Look>;

const FONT =
  "font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function look(names: (keyof typeof LOOKS)[], css = ''): string {
  const inline = [...names.map((name) => LOOKS[name].light), css].filter(Boolean).join(';');
  return `class="${names.join(' ')}" style="${inline}"`;
}

const DARK_RULES = Object.entries(LOOKS)
  .map(([name, { dark }]) => `.${name}{${dark.replaceAll(/;|$/g, ' !important;')}}`)
  .join('');

/** A full-width block; tables because some mail apps ignore padding and radius on a div. */
function block(tone: 'operational' | 'degraded' | 'down', content: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:0 0 12px"><tr><td ${look([tone], 'border-radius:10px;padding:14px 16px')}>${content}</td></tr></table>`;
}

function nameHtml(name: string): string {
  return escapeHtml(singleLine(name));
}

function problemHtml(problem: ReportSummary['problems'][number]): string {
  const { name, severity, uptime, weekBefore, downtime, runs } = problem;
  const comparison = weekBefore
    ? ` <span ${look(['muted'], 'font-size:13px')}>· week before ${escapeHtml(weekBefore)}</span>`
    : '';
  const details = [downtime, runs].flatMap((line) =>
    line
      ? [`<div ${look(['text'], 'font-size:14px;margin-top:4px')}>${escapeHtml(line)}</div>`]
      : [],
  );
  return block(
    severity,
    `<div ${look(['text'], 'font-size:15px;font-weight:600')}>${nameHtml(name)}</div>` +
      `<div style="margin-top:4px"><span ${look(['text'], 'font-size:20px;font-weight:600')}>${escapeHtml(uptime)}</span> <span ${look(['muted'], 'font-size:13px')}>uptime</span>${comparison}</div>` +
      details.join(''),
  );
}

function groupHtml({ label, monitors }: ReportSummary['groups'][number]): string {
  const pills = monitors.map(
    ({ name }) =>
      `<span ${look(['pill', 'text'], 'display:inline-block;border-radius:12px;padding:2px 10px;margin:0 4px 6px 0;font-size:12px;line-height:18px')}>${nameHtml(name)}</span>`,
  );
  return (
    `<div ${look(['text'], 'font-size:14px;font-weight:600;margin:20px 0 8px')}>${escapeHtml(label)} <span ${look(['muted'], 'font-weight:400')}>(${monitors.length})</span></div>` +
    `<div>${pills.join(' ')}</div>`
  );
}

/** The weekly report laid out like the status page's Report page. */
export function reportHtml(
  { period, headline, problems, groups }: ReportSummary,
  reportUrl?: string,
): string {
  const tone = problems.length > 0 ? 'degraded' : 'operational';
  const button = reportUrl
    ? `<div style="margin-top:24px"><a href="${escapeHtml(reportUrl)}" ${look(['button', 'text'], 'display:inline-block;border-radius:8px;padding:8px 14px;font-size:14px;font-weight:500;text-decoration:none')}>View report</a></div>`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Weekly report</title>
<style>:root{color-scheme:light dark}@media (prefers-color-scheme:dark){${DARK_RULES}}</style>
</head>
<body ${look(['page'], 'margin:0;padding:0')}>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${look(['page'], FONT)}><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left"><tr><td>
<h1 ${look(['text'], 'font-size:22px;line-height:1.3;margin:0')}>Weekly report</h1>
<div ${look(['muted'], 'font-size:14px;margin:2px 0 16px')}>${escapeHtml(period)}</div>
${block(tone, `<span ${look([`${tone}Text`], 'font-size:16px;font-weight:600')}>${escapeHtml(headline)}</span>`)}
${problems.map(problemHtml).join('\n')}
${groups.map(groupHtml).join('\n')}
${button}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
}
