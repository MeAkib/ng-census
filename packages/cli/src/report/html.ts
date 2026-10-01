import type { AnalysisResult, ComponentEntity, Entity, Finding } from '@ng-census/core';
import { LTS_END_DATES, TOOL_VERSION } from '@ng-census/core';
import {
  attentionWeight,
  componentsOf,
  routesOf,
  totalRouteMetric,
  displayName,
  isOnPush,
  isStandalone,
  modernControlFlowRatio,
  percentage,
  sumMetric,
  usesModernDi,
} from './interpret.js';

/**
 * The HTML report.
 *
 * One file with two parts: a page for people, and the full run as JSON for
 * tools. The page is plain HTML styled with Tailwind utility classes; the data
 * sits in a `<script type="application/json">` block, which browsers never
 * execute.
 *
 * Styling comes from Tailwind's browser build, loaded from a CDN. That was a
 * deliberate choice over an embedded stylesheet, and it has a cost worth
 * knowing: the report needs an internet connection to be styled. Offline, or
 * on a network that blocks outside scripts, it shows as plain unstyled HTML —
 * still complete and readable, just not pretty. The version is pinned exactly,
 * so a report generated today looks the same when opened next year.
 *
 * Two rules from PRODUCT.md shape how it looks, and both read as missing
 * features until you know why:
 *
 * **No score, anywhere.** Not a grade, not a total, not a letter. The moment a
 * single number exists someone is asked to raise it, and raising a number is
 * always easier than fixing anything.
 *
 * **Meters are not coloured by how good the number is.** A red bar at 38%
 * OnPush asserts that 38% is failing — a judgement this tool does not make.
 * Every meter uses one neutral accent. The status colours are reserved for the
 * one fact here that is external and dated: the Angular LTS deadline.
 */

/**
 * Tailwind's in-browser build, pinned to an exact version.
 *
 * Pinned, not `@4`: a floating version would restyle every old report the day
 * Tailwind ships a change, and "the same input gives the same output" is the
 * whole promise of this tool.
 */
export const TAILWIND_CDN = 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.3';

/** The `id` of the embedded JSON block, for tools that read the report. */
export const DATA_ELEMENT_ID = 'ng-census-data';

/** Findings listed per rule before the list is cut short. */
const MAX_FINDINGS_PER_RULE = 150;

/** Rows in the attention table. */
const ATTENTION_ROWS = 15;

/**
 * Rules whose counts are the migration burndown, in reading order, with the
 * modern form each one converts to. Anything not here is still listed under
 * "Every finding"; this table is what a migration actually burns down.
 */
const BURNDOWN_RULES: ReadonlyArray<{ rule: string; label: string; modern: string }> = [
  { rule: 'legacy-control-flow', label: 'Legacy control flow', modern: '@if / @for / @switch' },
  { rule: 'constructor-di', label: 'Constructor injection', modern: 'inject()' },
  { rule: 'decorator-input', label: '@Input() decorator', modern: 'input()' },
  { rule: 'decorator-output', label: '@Output() decorator', modern: 'output()' },
  { rule: 'ngmodule-component', label: 'Declared standalone: false', modern: 'standalone' },
  { rule: 'manual-subscribe', label: 'Manual .subscribe()', modern: 'async pipe or toSignal()' },
  { rule: 'destroy-subject', label: 'ngOnDestroy teardown Subject', modern: 'takeUntilDestroyed()' },
  { rule: 'behaviorsubject-state', label: 'BehaviorSubject as state', modern: 'signal()' },
  { rule: 'missing-onpush', label: 'No OnPush and no signals', modern: 'OnPush, zoneless-ready' },
  { rule: 'empty-lifecycle-hook', label: 'Empty lifecycle hook', modern: 'delete it' },
  { rule: 'empty-constructor', label: 'Empty constructor', modern: 'delete it' },
  { rule: 'loop-without-track', label: '*ngFor without trackBy', modern: '@for with track' },
  { rule: 'loop-tracked-by-index', label: '@for tracked by $index', modern: 'track by identity' },
  { rule: 'method-call-in-template', label: 'Method call in a binding', modern: 'a signal or a field' },
  { rule: 'inner-html-binding', label: '[innerHTML] binding', modern: 'a sanitized alternative' },
  { rule: 'eager-route', label: 'Eagerly loaded route', modern: 'loadComponent' },
  { rule: 'ngmodule-lazy-load', label: 'Route loading an NgModule', modern: 'loadChildren to routes' },
  { rule: 'class-based-guard', label: 'Class-based guard', modern: 'CanActivateFn' },
  { rule: 'class-based-resolver', label: 'Class-based resolver', modern: 'ResolveFn' },
  { rule: 'missing-title', label: 'Route with no title', modern: 'title on the route' },
  { rule: 'missing-wildcard', label: 'Root config with no ** route', modern: "a '**' route" },
  { rule: 'deprecated-can-load', label: 'canLoad guard', modern: 'canMatch' },
  {
    rule: 'missing-component-input-binding',
    label: 'Route state not bound to inputs',
    modern: 'withComponentInputBinding()',
  },
  {
    rule: 'activated-route-params',
    label: 'Reading params from ActivatedRoute',
    modern: 'an input() bound by the router',
  },
];

// ------------------------------------------------------------ class sets ---
//
// Repeated class lists live here, once, instead of being copied into every
// element. Change the look of every table by changing one line.

const CARD = 'mb-5 rounded-xl border border-line bg-surface p-5';
const H2 = 'mb-3 text-lg font-semibold tracking-tight';
const LEDE = 'mb-4 max-w-prose text-ink-2';
const NOTE = 'text-sm text-muted';
const TABLE = 'w-full border-collapse text-sm';
const TH_COL = 'border-b border-line px-3 py-2 text-left font-semibold whitespace-nowrap text-ink-2';
const TH_ROW = 'border-b border-line px-3 py-2 text-left font-medium';
const TD = 'border-b border-line px-3 py-2 text-ink-2';
const NUM = 'text-right tabular-nums';
const MONO = 'font-mono text-[0.9em]';

export function renderHtml(result: AnalysisResult, projectRoot: string): string {
  const components = componentsOf(result);
  const major = result.run.angularMajor;
  const title = `ng-census · ${lastSegment(projectRoot)}`;

  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(title)}</title>`,
    `<script src="${TAILWIND_CDN}"></script>`,
    `<style type="text/tailwindcss">${THEME}</style>`,
    `</head>`,
    `<body class="bg-page px-4 text-[15px] leading-relaxed text-ink antialiased">`,
    `<main class="mx-auto max-w-6xl py-10">`,
    renderHeader(result, projectRoot, components),
    result.entities.length === 0 ? renderEmpty(result) : renderBody(result, components, major),
    renderFooter(result),
    `</main>`,
    renderData(result),
    `</body>`,
    `</html>`,
    ``,
  ].join('\n');
}

function renderBody(
  result: AnalysisResult,
  components: ComponentEntity[],
  major: number | null,
): string {
  // Each section decides for itself whether it has anything to say. A project
  // of route configs and no components still gets a report.
  const hasComponents = components.length > 0;

  return [
    hasComponents ? renderHero(components, major) : '',
    renderDeadline(result),
    renderBurndown(result.entities, components),
    hasComponents ? renderAttention(components, major) : '',
    renderRoutes(result),
    hasComponents ? renderByFolder(components, major) : '',
    renderFindings(result.entities),
  ].join('\n');
}

// ------------------------------------------------------------------ data ---

/**
 * The full run, as JSON, inside the page.
 *
 * `type="application/json"` means the browser stores it and never runs it. A
 * tool reads it back with:
 *
 *   JSON.parse(document.getElementById('ng-census-data').textContent)
 *
 * The one danger is the text `</script>` inside the data — a file path from
 * the analyzed repository could contain it, and it would end the block early
 * and turn the rest into live markup. Escaping every `<`, `>` and `&` as a
 * `\u` sequence rules that out, and `JSON.parse` turns them back unchanged.
 */
function renderData(result: AnalysisResult): string {
  const json = JSON.stringify(result)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `<script type="application/json" id="${DATA_ELEMENT_ID}">${json}</script>`;
}

// ---------------------------------------------------------------- header ---

function renderHeader(
  result: AnalysisResult,
  projectRoot: string,
  components: ComponentEntity[],
): string {
  const { run } = result;
  const facts = [
    run.angularVersion ? `Angular ${escapeHtml(run.angularVersion)}` : 'Angular version unknown',
    run.scope ? escapeHtml(run.scope) : null,
    `${components.length} ${plural(components.length, 'component', 'components')}`,
    `${run.filesAnalyzed} ${plural(run.filesAnalyzed, 'file', 'files')} read`,
  ].filter((fact): fact is string => fact !== null);

  const when = [
    escapeHtml(formatDate(run.timestamp)),
    run.commit ? `commit ${escapeHtml(run.commit.slice(0, 7))}` : null,
    run.branch ? escapeHtml(run.branch) : null,
  ].filter((part): part is string => part !== null);

  return [
    `<header class="mb-7 border-b border-line pb-6">`,
    `<p class="text-xs tracking-widest text-muted uppercase">ng-census report</p>`,
    `<h1 class="mt-1 mb-2 text-3xl font-bold tracking-tight">${escapeHtml(lastSegment(projectRoot))}</h1>`,
    `<p class="text-ink-2">${facts.join(' · ')}</p>`,
    `<p class="${NOTE}">${when.join(' · ')}</p>`,
    run.angularMajorSource === 'assumed' ? renderAssumedVersionNote(run.capabilityMajor) : '',
    `</header>`,
  ].join('\n');
}

function renderAssumedVersionNote(assumed: number): string {
  return note(
    'warning',
    'The Angular version could not be detected',
    `Version-gated numbers were computed as if this project were on Angular ${assumed}. ` +
      `Run npm install in the project so @angular/core can be read, then run the report again.`,
  );
}

// ------------------------------------------------------------------ hero ---

/**
 * One hero figure, and only one.
 *
 * The migration burndown is the number this tool exists to produce, so it gets
 * the large type. The other three are stat tiles beside it, not competitors.
 */
function renderHero(components: ComponentEntity[], major: number | null): string {
  const controlFlow = modernControlFlowRatio(components);

  const hero =
    controlFlow === null
      ? [
          `<p class="text-6xl leading-none font-semibold tracking-tighter">${components.length}</p>`,
          `<p class="mt-1 mb-3 text-lg text-ink-2">components measured</p>`,
          `<p class="max-w-sm ${NOTE}">No control flow blocks were found to compare, so there is no migration ratio yet.</p>`,
        ].join('\n')
      : [
          `<p class="text-6xl leading-none font-semibold tracking-tighter">${formatPercent(controlFlow)}</p>`,
          `<p class="mt-1 mb-3 text-lg text-ink-2">of control flow is modern</p>`,
          `<p class="max-w-sm ${NOTE}">Counted over blocks, not components. A component with one `,
          `<code class="${MONO}">@if</code> and nine <code class="${MONO}">*ngIf</code> is 10% done, not 100%.</p>`,
          `<div class="mt-4 max-w-sm">${meter(controlFlow)}</div>`,
        ].join('\n');

  const tiles = [
    tile('OnPush', components, isOnPush),
    tile('Standalone', components, (c) => isStandalone(c, major)),
    tile('inject() only', components, usesModernDi),
  ].join('\n');

  return [
    `<section class="${CARD} grid items-start gap-7 md:grid-cols-[1.1fr_1fr]">`,
    `<div>${hero}</div>`,
    `<div class="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3.5">${tiles}</div>`,
    `</section>`,
  ].join('\n');
}

function tile(
  label: string,
  components: ComponentEntity[],
  predicate: (c: ComponentEntity) => boolean,
): string {
  const ratio = percentage(components, predicate);
  const count = components.filter(predicate).length;

  return [
    `<div class="rounded-lg border border-line p-3">`,
    `<p class="text-sm text-ink-2">${escapeHtml(label)}</p>`,
    `<p class="mb-2 text-2xl font-semibold tracking-tight">${formatPercent(ratio)}</p>`,
    meter(ratio),
    `<p class="mt-1.5 text-xs text-muted tabular-nums">${count} of ${components.length}</p>`,
    `</div>`,
  ].join('\n');
}

/**
 * A meter, in one neutral accent.
 *
 * Deliberately not coloured by value — see the note at the top of this file.
 * The width is an inline style because it is data, not design: Tailwind's
 * browser build can only style classes it has seen, and a width class per
 * percentage would be a hundred of them.
 */
function meter(ratio: number): string {
  const percent = Math.round(ratio * 100);
  return (
    `<div class="h-1.5 overflow-hidden rounded-full bg-track" role="img" aria-label="${percent} percent">` +
    `<div class="h-full rounded-full bg-accent" style="width:${percent}%"></div></div>`
  );
}

// -------------------------------------------------------------- deadline ---

/**
 * The migration deadline.
 *
 * The one place the status colours are used, because it is the one fact on the
 * page that is external, dated and not a judgement: Angular's published LTS
 * end date. Everything else here is a count.
 */
function renderDeadline(result: AnalysisResult): string {
  const major = result.run.angularMajor;
  if (major === null) return '';

  const ends = LTS_END_DATES[major];
  if (!ends) return '';

  const days = daysUntil(ends);
  if (days === null) return '';

  if (days < 0) {
    return note(
      'critical',
      `Angular ${major} support ended on ${ends}`,
      'Security fixes have stopped for this major version.',
    );
  }

  const months = Math.round(days / 30);
  return note(
    days < 180 ? 'serious' : 'good',
    `Angular ${major} support ends ${ends}`,
    `${days} days away, about ${months} ${plural(months, 'month', 'months')}. ` +
      `This date is published by the Angular team, not calculated here.`,
  );
}

// ------------------------------------------------------------- burndown ---

function renderBurndown(entities: readonly Entity[], components: ComponentEntity[]): string {
  const counts = countFindingsByRule(entities);

  const rows = BURNDOWN_RULES.map(({ rule, label, modern }) => {
    const entry = counts.get(rule);
    if (!entry || entry.total === 0) return '';
    return (
      `<tr><th scope="row" class="${TH_ROW}">${escapeHtml(label)}</th>` +
      `<td class="${TD} ${NUM}">${entry.total}</td>` +
      `<td class="${TD} ${NUM}">${entry.files.size}</td>` +
      `<td class="${TD}"><code class="${MONO}">${escapeHtml(modern)}</code></td></tr>`
    );
  }).join('\n');

  if (rows.trim() === '') {
    return section(
      'What is left to migrate',
      `<p class="text-ink-2">Nothing from the legacy catalogue was found. ` +
        `Every rule in <code class="${MONO}">RULES.md</code> section 2 came back empty.</p>`,
    );
  }

  const trackable = sumMetric(components, (c) => c.metrics.legacyControlFlow);

  return section(
    'What is left to migrate',
    [
      `<p class="${LEDE}">Every row is a count of real occurrences with a file and a line behind
       it, listed in full further down. There is no total and no score: these are separate
       decisions, and adding them together would only invite someone to be asked to lower
       the sum.</p>`,
      tableWrap(
        `<table class="${TABLE}">` +
          `<thead><tr><th scope="col" class="${TH_COL}">Pattern</th>` +
          `<th scope="col" class="${TH_COL} ${NUM}">Occurrences</th>` +
          `<th scope="col" class="${TH_COL} ${NUM}">Files</th>` +
          `<th scope="col" class="${TH_COL}">Modern form</th></tr></thead>` +
          `<tbody>${rows}</tbody></table>`,
      ),
      trackable === null
        ? ''
        : `<p class="mt-3 ${NOTE}">Angular ships schematics for several of these, and they do the
           migration better than any edit by hand. What a schematic cannot tell you is how much is
           left, or whether new legacy code arrived after it ran.</p>`,
    ].join('\n'),
  );
}

// ------------------------------------------------------------ attention ---

function renderAttention(components: ComponentEntity[], major: number | null): string {
  const ranked = [...components]
    .sort((a, b) => attentionWeight(b) - attentionWeight(a))
    .slice(0, ATTENTION_ROWS);

  const rows = ranked
    .map((c) => {
      const m = c.metrics;
      return (
        `<tr>` +
        `<th scope="row" class="${TH_ROW}"><span class="block">${escapeHtml(displayName(c))}</span>` +
        `<span class="block font-mono text-xs font-normal break-all text-muted">${escapeHtml(c.filePath)}</span></th>` +
        `<td class="${TD} ${NUM}">${cell(m.injectedDeps)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.classLoc)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.templateLoc)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.legacyControlFlow)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.subscribeCalls)}</td>` +
        `<td class="${TD}">${isOnPush(c) ? 'OnPush' : '—'}</td>` +
        `<td class="${TD}">${isStandalone(c, major) ? 'yes' : 'no'}</td>` +
        `</tr>`
      );
    })
    .join('\n');

  const head = ['Component', 'Deps', 'Class', 'Template', 'Legacy', 'Subs', 'Change detection', 'Standalone']
    .map((label, i) => `<th scope="col" class="${TH_COL}${i >= 1 && i <= 5 ? ` ${NUM}` : ''}">${label}</th>`)
    .join('');

  return section(
    'Worth opening first',
    [
      `<p class="${LEDE}">Ordered by a rough weight over dependencies, size, subscriptions and
       legacy blocks. The weight is never shown as a number and never stored, so that nobody can
       be asked to improve it — it only decides the order of these rows.</p>`,
      tableWrap(`<table class="${TABLE}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`),
      `<p class="mt-3 ${NOTE}">A dash means the metric could not be measured — usually a template
       that failed to open. It never means zero.</p>`,
    ].join('\n'),
  );
}

// --------------------------------------------------------------- routes ---

/**
 * One row per route configuration.
 *
 * Eager against lazy is the number worth acting on: an eager route puts its
 * component into the bundle every visitor downloads, whether they ever go
 * there or not.
 */
function renderRoutes(result: AnalysisResult): string {
  const routes = routesOf(result);
  if (routes.length === 0) return '';

  const rows = routes
    .slice()
    .sort((a, b) => (b.metrics.eagerRoutes ?? 0) - (a.metrics.eagerRoutes ?? 0))
    .map((route) => {
      const m = route.metrics;
      return (
        `<tr><th scope="row" class="${TH_ROW}"><span class="block">${escapeHtml(route.className)}</span>` +
        `<span class="block font-mono text-xs font-normal break-all text-muted">${escapeHtml(route.filePath)}</span></th>` +
        `<td class="${TD} ${NUM}">${cell(m.routeCount)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.eagerRoutes)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.lazyRoutes)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.routeDepth)}</td>` +
        `<td class="${TD} ${NUM}">${cell(m.guardCount)}</td></tr>`
      );
    })
    .join('\n');

  const head = ['Configuration', 'Routes', 'Eager', 'Lazy', 'Depth', 'Guards']
    .map((label, i) => `<th scope="col" class="${TH_COL}${i > 0 ? ` ${NUM}` : ''}">${label}</th>`)
    .join('');

  const dynamic = result.run.dynamicRoutes;
  const totals = `${totalRouteMetric(routes, (m) => m.eagerRoutes)} of ` +
    `${totalRouteMetric(routes, (m) => m.routeCount)} routes load eagerly`;

  return section(
    'Routes',
    [
      `<p class="${LEDE}">${totals}. An eagerly loaded route puts its component in the bundle
       every visitor downloads, whether they go there or not.</p>`,
      tableWrap(`<table class="${TABLE}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`),
      dynamic > 0
        ? `<p class="mt-3 ${NOTE}">${dynamic} route ${plural(dynamic, 'entry', 'entries')} could not be
           read, because they are built at runtime rather than written out. They are not counted in
           any number above.</p>`
        : '',
    ].join('\n'),
  );
}

// -------------------------------------------------------------- folders ---

/**
 * Progress per top-level folder.
 *
 * In a multi-project workspace this is the per-application view without
 * needing four separate runs. Aggregated to a folder, never to a person:
 * per-developer attribution turns a diagnostic into surveillance, and the
 * moment that view exists engineers stop trusting the numbers.
 */
function renderByFolder(components: ComponentEntity[], major: number | null): string {
  const groups = new Map<string, ComponentEntity[]>();

  for (const component of components) {
    const parts = component.filePath.split('/');
    const key = parts.length > 2 ? parts.slice(0, 2).join('/') : (parts[0] ?? '.');
    const bucket = groups.get(key);
    if (bucket) bucket.push(component);
    else groups.set(key, [component]);
  }

  if (groups.size < 2) return '';

  const rows = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([folder, group]) => {
      const controlFlow = modernControlFlowRatio(group);
      return (
        `<tr><th scope="row" class="${TH_ROW}"><code class="${MONO}">${escapeHtml(folder)}</code></th>` +
        `<td class="${TD} ${NUM}">${group.length}</td>` +
        `<td class="${TD} ${NUM}">${controlFlow === null ? '—' : formatPercent(controlFlow)}</td>` +
        `<td class="${TD} ${NUM}">${formatPercent(percentage(group, isOnPush))}</td>` +
        `<td class="${TD} ${NUM}">${formatPercent(percentage(group, (c) => isStandalone(c, major)))}</td>` +
        `</tr>`
      );
    })
    .join('\n');

  const head = ['Folder', 'Components', 'Modern control flow', 'OnPush', 'Standalone']
    .map((label, i) => `<th scope="col" class="${TH_COL}${i > 0 ? ` ${NUM}` : ''}">${label}</th>`)
    .join('');

  return section(
    'By folder',
    tableWrap(`<table class="${TABLE}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`),
  );
}

// ------------------------------------------------------------- findings ---

function renderFindings(entities: readonly Entity[]): string {
  const byRule = new Map<string, Finding[]>();

  for (const entity of entities) {
    for (const finding of entity.findings) {
      const bucket = byRule.get(finding.rule);
      if (bucket) bucket.push(finding);
      else byRule.set(finding.rule, [finding]);
    }
  }

  if (byRule.size === 0) return '';

  const blocks = [...byRule.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([rule, findings], index) => {
      const shown = findings.slice(0, MAX_FINDINGS_PER_RULE);
      const hidden = findings.length - shown.length;

      const items = shown
        .map(
          (f) =>
            `<li class="mb-1 break-inside-avoid text-[0.82rem] text-ink-2">` +
            `<code class="${MONO}">${escapeHtml(f.file)}:${f.line}:${f.col}</code>` +
            (f.detail ? ` <span class="text-muted">${escapeHtml(f.detail)}</span>` : '') +
            `</li>`,
        )
        .join('\n');

      return [
        // The largest group opens by default. A page of closed rows looks like
        // an index rather than a work list, and the reader has to guess that
        // clicking does anything.
        `<details class="border-t border-line py-2.5 first:border-t-0"${index === 0 ? ' open' : ''}>`,
        // No flex here: a flex <summary> loses the browser's ▸ marker, and then
        // nothing tells the reader the row opens.
        `<summary class="cursor-pointer font-medium">`,
        `<code class="${MONO}">${escapeHtml(rule)}</code>`,
        `<span class="ml-2 text-sm text-muted tabular-nums">${findings.length}</span></summary>`,
        `<ul class="mt-2.5 gap-7 md:columns-2">${items}</ul>`,
        hidden > 0
          ? `<p class="mt-2 ${NOTE}">and ${hidden} more — every one is in the JSON embedded in this file.</p>`
          : '',
        `</details>`,
      ].join('\n');
    })
    .join('\n');

  return section(
    'Every finding',
    [
      `<p class="${LEDE}">Each one has a file, a line and a column, so an editor or an agent can go
       straight to it. Select a rule to see where it occurs.</p>`,
      blocks,
    ].join('\n'),
  );
}

// ---------------------------------------------------------------- empty ---

function renderEmpty(result: AnalysisResult): string {
  const { filesScanned, filesAnalyzed } = result.run;
  const code = (text: string) => `<code class="${MONO}">${text}</code>`;

  if (filesScanned === 0) {
    return section(
      'No files were read',
      `<p class="${LEDE}">Nothing was read, so this report says nothing about your components.
       Check that the path is the project root. These folders are skipped:
       ${['node_modules', 'dist', 'out-tsc', 'coverage', '.angular', '.nx', 'bazel-out'].map(code).join(', ')},
       and anything beginning with a dot.</p>`,
    );
  }

  if (filesAnalyzed === 0) {
    return section(
      'Everything was filtered out',
      `<p class="${LEDE}">${filesScanned} files were found, then a filter removed all of them.
       Check ${code('--filter')} and any ${code('.ng-censusrc')} in the project.</p>`,
    );
  }

  return section(
    'No components found',
    `<p class="${LEDE}">${filesAnalyzed} files were read and none declared ${code('@Component')}.</p>`,
  );
}

// --------------------------------------------------------------- footer ---

function renderFooter(result: AnalysisResult): string {
  const p = 'mb-2 max-w-prose';
  return [
    `<footer class="border-t border-line pt-5 text-sm text-muted">`,
    `<p class="${p}">Produced by ng-census ${escapeHtml(TOOL_VERSION)} from a single run. The same
     codebase always produces the same numbers — there is no model and no sampling anywhere in the
     tool.</p>`,
    `<p class="${p}">A dash means a metric could not be measured on this Angular version, or that a
     template could not be read. It never means zero.</p>`,
    `<p class="${p}">The full run is embedded in this file as JSON, in the element with id
     <code class="${MONO}">${DATA_ELEMENT_ID}</code>. Every metric is defined in
     <code class="${MONO}">RULES.md</code>.</p>`,
    `<p class="${p}">Run id ${escapeHtml(result.run.id)}</p>`,
    `</footer>`,
  ].join('\n');
}

// ----------------------------------------------------------- small bits ---

function section(heading: string, body: string): string {
  return `<section class="${CARD}"><h2 class="${H2}">${escapeHtml(heading)}</h2>\n${body}\n</section>`;
}

/** Wide tables scroll sideways on a phone instead of squeezing to two words a line. */
function tableWrap(table: string): string {
  return `<div class="-mx-1 overflow-x-auto px-1">${table.replace(TABLE, `${TABLE} min-w-lg`)}</div>`;
}

type NoteLevel = 'good' | 'warning' | 'serious' | 'critical';

/** Full class names, written out, so Tailwind's browser build can find them. */
const NOTE_BORDER: Readonly<Record<NoteLevel, string>> = {
  good: 'border-l-good',
  warning: 'border-l-warning',
  serious: 'border-l-serious',
  critical: 'border-l-critical',
};

function note(level: NoteLevel, heading: string, body: string): string {
  // The heading carries the meaning; the colour only reinforces it. A status
  // colour never speaks alone.
  return [
    `<aside class="mb-5 rounded-md border border-l-4 border-line ${NOTE_BORDER[level]} bg-surface px-3.5 py-3">`,
    `<p class="font-semibold">${escapeHtml(heading)}</p>`,
    `<p class="text-sm text-ink-2">${escapeHtml(body)}</p>`,
    `</aside>`,
  ].join('\n');
}

function countFindingsByRule(
  entities: readonly Entity[],
): Map<string, { total: number; files: Set<string> }> {
  const counts = new Map<string, { total: number; files: Set<string> }>();

  for (const entity of entities) {
    for (const finding of entity.findings) {
      const entry = counts.get(finding.rule) ?? { total: 0, files: new Set<string>() };
      entry.total += 1;
      entry.files.add(finding.file);
      counts.set(finding.rule, entry);
    }
  }

  return counts;
}

function cell(value: number | null): string {
  return value === null ? '—' : String(value);
}

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function lastSegment(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function daysUntil(isoDate: string): number | null {
  const target = new Date(`${isoDate}T00:00:00Z`).getTime();
  if (Number.isNaN(target)) return null;
  return Math.round((target - Date.now()) / 86_400_000);
}

/**
 * Escape text that came from the analyzed codebase.
 *
 * File paths, class names and finding details come from whatever is in the
 * repository. A component named `<img onerror=...>` must not become markup in
 * a file someone opens in a browser. Everything interpolated into the page
 * goes through here.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The palette, as Tailwind theme colours.
 *
 * This is the only CSS left in the report, and it is data rather than rules:
 * nine colour names and their values. Each becomes a class (`bg-surface`,
 * `text-ink-2`, `border-line`), and the dark values swap in automatically
 * when the reader's system is in dark mode, so no element needs a `dark:`
 * class of its own.
 */
const THEME = `
@theme inline {
  --color-page: var(--page);
  --color-surface: var(--surface);
  --color-ink: var(--ink);
  --color-ink-2: var(--ink-2);
  --color-muted: var(--muted);
  --color-line: var(--line);
  --color-accent: var(--accent);
  --color-track: var(--track);
  --color-good: #0ca30c;
  --color-warning: #fab219;
  --color-serious: #ec835a;
  --color-critical: #d03b3b;
}
:root {
  color-scheme: light;
  --page: #f9f9f7; --surface: #fcfcfb; --ink: #0b0b0b; --ink-2: #52514e;
  --muted: #898781; --line: #e1e0d9; --accent: #2a78d6; --track: #dce8f7;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #0d0d0d; --surface: #1a1a19; --ink: #ffffff; --ink-2: #c3c2b7;
    --muted: #898781; --line: #2c2c2a; --accent: #3987e5; --track: #24303d;
  }
}
`;
