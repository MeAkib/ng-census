import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { analyzeProject, compareToBaseline, createBaseline } from '@ng-census/core';
import type { AnalysisResult, Entity, RouteMetrics } from '@ng-census/core';

/**
 * Route rules.
 *
 * Route configs are plain TypeScript arrays, so the interesting part is not
 * parsing them — it is being honest about what one file can know. Half of
 * these tests are about rules staying silent.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ROUTES = join(here, '..', '..', 'fixtures', 'v22-routes');

let cached: AnalysisResult | undefined;
async function run(): Promise<AnalysisResult> {
  cached ??= await analyzeProject({ projectRoot: ROUTES });
  return cached;
}

async function config(name: string): Promise<Entity> {
  const { entities } = await run();
  const match = entities.find((e) => e.kind === 'route' && e.id.endsWith(`::${name}`));
  assert.ok(match, `expected a route config named ${name}`);
  return match;
}

async function metricsOf(name: string): Promise<RouteMetrics> {
  return (await config(name)).metrics as RouteMetrics;
}

async function rulesOf(name: string): Promise<string[]> {
  return (await config(name)).findings.map((f) => f.rule);
}

describe('finding route configs', () => {
  test('reads all three shapes real Angular code uses', async () => {
    const { entities } = await run();
    const ids = entities.filter((e) => e.kind === 'route').map((e) => e.id).sort();

    assert.deepEqual(ids, [
      'src/app/app.config.ts::provideRouter', // inline in provideRouter()
      'src/app/dynamic.routes.ts::dynamicRoutes', // a typed const
      'src/app/feature.routes.ts::featureRoutes', // a typed const
    ]);
  });

  test('routes are entities like components, told apart by kind', async () => {
    const { entities } = await run();
    // Invariant I4: one generic array, a `kind` discriminant, no top-level
    // `components` key. This is the first time a second kind uses it.
    assert.ok(entities.some((e) => e.kind === 'route'));
    assert.ok(entities.every((e) => e.id.includes('::')));
  });

  test('counts entries it cannot read, instead of ignoring them', async () => {
    const result = await run();
    // Two spreads in dynamic.routes.ts. Silence here would look exactly like a
    // project with no dynamic routes.
    assert.equal(result.run.dynamicRoutes, 2);
  });
});

describe('route metrics', () => {
  test('counts routes, depth, guards, and eager against lazy', async () => {
    const m = await metricsOf('provideRouter');

    assert.equal(m.routeCount, 7); // including the nested one
    assert.equal(m.routeDepth, 2); // reports > monthly
    assert.equal(m.guardCount, 2); // both guards, whatever kind they are
    assert.equal(m.eagerRoutes, 2); // component:
    assert.equal(m.lazyRoutes, 3); // loadComponent: and loadChildren:
  });
});

describe('what the route rules report', () => {
  test('flags a route whose component is in the initial bundle', async () => {
    const entity = await config('provideRouter');
    const eager = entity.findings.filter((f) => f.rule === 'eager-route');

    assert.equal(eager.length, 2);
    assert.ok(eager.every((f) => f.line > 0 && f.col > 0));
    assert.ok(eager.some((f) => f.detail === 'about: component'));
  });

  test('flags loadChildren that resolves to an NgModule', async () => {
    const entity = await config('provideRouter');
    const found = entity.findings.filter((f) => f.rule === 'ngmodule-lazy-load');

    // Lazy either way; what is legacy is loading a module rather than routes.
    assert.equal(found.length, 1);
    assert.equal(found[0]?.detail, 'admin: loadChildren');
  });

  test('flags a class guard and a class resolver, not their functional forms', async () => {
    const entity = await config('provideRouter');

    // canActivate: [LegacyGuard, adminGuard] — one of each.
    const guards = entity.findings.filter((f) => f.rule === 'class-based-guard');
    assert.equal(guards.length, 1);
    assert.equal(guards[0]?.detail, 'canActivate: LegacyGuard');

    const resolvers = entity.findings.filter((f) => f.rule === 'class-based-resolver');
    assert.equal(resolvers.length, 1);
    assert.equal(resolvers[0]?.detail, 'user: UserResolver');
  });

  test('flags a page with no title, and nothing that has no page', async () => {
    const entity = await config('provideRouter');
    const missing = entity.findings.filter((f) => f.rule === 'missing-title');

    // Only `about`. The redirect and the pathless layout route render
    // nothing, so they have nothing to title.
    assert.deepEqual(missing.map((f) => f.detail), ['about']);
  });

  test('asks the root config for a wildcard, and never a child config', async () => {
    assert.ok((await rulesOf('provideRouter')).includes('missing-wildcard'));

    // A ** in a child config swallows paths meant for its siblings.
    assert.ok(!(await rulesOf('featureRoutes')).includes('missing-wildcard'));
  });

  test('a fully modern config reports nothing at all', async () => {
    // Lazy, titled, functional guard, no wildcard asked of a child config.
    assert.deepEqual(await rulesOf('featureRoutes'), []);
  });
});

describe('routes in the CI gate', () => {
  test('a new config arriving with eager routes is debt', async () => {
    const result = await run();
    const baseline = createBaseline(result);
    baseline.entities = baseline.entities.filter((e) => !e.id.endsWith('::provideRouter'));

    const report = compareToBaseline(baseline, result);
    assert.ok(report.newEntityDebt.some((d) => d.metric === 'eagerRoutes' && d.value === 2));
  });

  test('an existing config turning a lazy route eager is a regression', async () => {
    const result = await run();
    const baseline = createBaseline(result);
    const target = baseline.entities.find((e) => e.id.endsWith('::provideRouter'));
    assert.ok(target);
    target.metrics['eagerRoutes'] = 1;

    const report = compareToBaseline(baseline, result);
    assert.ok(report.regressions.some((r) => r.metric === 'eagerRoutes'));
  });

  test('a heuristic never fails a build', async () => {
    const result = await run();
    const baseline = createBaseline(result);
    const target = baseline.entities.find((e) => e.id.endsWith('::provideRouter'));
    assert.ok(target);

    // Telling a class guard from a functional one without opening the imported
    // file is a naming convention, not a fact. Reported, never gated.
    target.metrics['guardCount'] = 0;
    const report = compareToBaseline(baseline, result);
    assert.equal(report.regressions.filter((r) => r.metric === 'guardCount').length, 0);
  });

  test('component metrics and route metrics never collide', async () => {
    const result = await run();
    const baseline = createBaseline(result);

    // Both kinds live in one array with one set of guarded metric names. A
    // component has no eagerRoutes, and must not be compared as if it did.
    const report = compareToBaseline(baseline, result);
    assert.equal(report.regressions.length, 0);
    assert.equal(report.newEntityDebt.length, 0);
  });
});
