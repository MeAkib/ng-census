import { Node } from 'ts-morph';
import type { ArrayLiteralExpression, ObjectLiteralExpression } from 'ts-morph';
import { positionOfNode } from '../discover.js';
import type { ComponentInputBindingFlag, Finding, RouteMetrics } from '../types.js';

/**
 * Rules that read a route configuration.
 *
 * Routes are plain TypeScript arrays, so this needs no new parser — but it
 * does need care about what a single file can honestly know. Every rule here
 * reads only the route object in front of it. Where the truth lives in another
 * file, the rule either says nothing or says clearly that it is a guess; two
 * of them are documented heuristics, and neither is allowed near the CI gate.
 *
 * What it cannot see, by design:
 *
 * - a config assembled at runtime, or spread in from elsewhere. Those are
 *   counted as `dynamicRoutes` on the run, so partial coverage is visible
 *   rather than silent.
 * - whether `AuthGuard` is really a class. See `looksLikeAClass` below.
 */

export interface RouteRuleResult {
  metrics: RouteMetrics;
  findings: Finding[];
  /** Array entries that are not literal route objects, so cannot be read. */
  dynamicRoutes: number;
}

/** Properties that hold guards. Every one is an array of guards. */
const GUARD_PROPERTIES = ['canActivate', 'canActivateChild', 'canDeactivate', 'canMatch', 'canLoad'];

export function analyzeRoutes(
  array: ArrayLiteralExpression,
  file: string,
  isRootConfig: boolean,
  componentInputBinding: ComponentInputBindingFlag = 'unknown',
): RouteRuleResult {
  const findings: Finding[] = [];
  const counts = { routes: 0, guards: 0, eager: 0, lazy: 0, dynamic: 0 };
  let maxDepth = 0;

  function walk(routes: ArrayLiteralExpression, depth: number): void {
    maxDepth = Math.max(maxDepth, depth);

    for (const element of routes.getElements()) {
      if (!Node.isObjectLiteralExpression(element)) {
        // A spread, a variable, a function call: a route we cannot read.
        counts.dynamic += 1;
        continue;
      }

      counts.routes += 1;
      readRoute(element, depth);
    }
  }

  function readRoute(route: ObjectLiteralExpression, depth: number): void {
    const at = () => ({ file, ...positionOfNode(route) });
    const raw = stringProperty(route, 'path');
    // The root route's path is the empty string. Printing nothing for it makes
    // a finding read as though the route had no path at all.
    const path = raw === '' ? "''" : raw;

    checkLoading(route, at, path);
    checkGuards(route, at);
    checkCanLoad(route, at, path);
    checkResolvers(route, at);
    checkTitle(route, at, path);

    const children = propertyValue(route, 'children');
    if (children && Node.isArrayLiteralExpression(children)) {
      walk(children, depth + 1);
    }
  }

  /**
   * How the route brings in its component: eagerly, lazily, or through an
   * NgModule.
   */
  function checkLoading(
    route: ObjectLiteralExpression,
    at: () => { file: string; line: number; col: number },
    path: string | undefined,
  ): void {
    if (propertyValue(route, 'component')) {
      counts.eager += 1;
      findings.push({
        rule: 'eager-route',
        ...at(),
        detail: path === undefined ? 'component' : `${path}: component`,
      });
      return;
    }

    if (propertyValue(route, 'loadComponent')) {
      counts.lazy += 1;
      return;
    }

    const loadChildren = propertyValue(route, 'loadChildren');
    if (!loadChildren) return;

    counts.lazy += 1;

    // `loadChildren` is lazy either way. What is legacy is what it resolves
    // to: a module rather than routes. The import is in another file, so the
    // only honest signal is the name being taken out of it —
    // `.then(m => m.AdminModule)`. Exact enough: a symbol named `SomethingModule`
    // is an NgModule by universal Angular convention.
    if (/\bm?[A-Za-z0-9_$]*Module\b/.test(loadChildren.getText())) {
      findings.push({
        rule: 'ngmodule-lazy-load',
        ...at(),
        detail: path === undefined ? 'loadChildren' : `${path}: loadChildren`,
      });
    }
  }

  function checkGuards(
    route: ObjectLiteralExpression,
    at: () => { file: string; line: number; col: number },
  ): void {
    for (const property of GUARD_PROPERTIES) {
      const value = propertyValue(route, property);
      if (!value || !Node.isArrayLiteralExpression(value)) continue;

      for (const guard of value.getElements()) {
        counts.guards += 1;
        if (!looksLikeAClass(guard.getText())) continue;

        findings.push({
          rule: 'class-based-guard',
          file,
          ...positionOfNode(guard),
          detail: `${property}: ${guard.getText()}`,
        });
      }
    }
  }

  /**
   * `canLoad` was deprecated in v15.1 in favour of `canMatch`.
   *
   * They are not the same guard. `canLoad` only stops the bundle downloading;
   * `canMatch` decides whether the route matches at all, so the router can
   * fall through to another route — which is what people nearly always meant.
   */
  function checkCanLoad(
    route: ObjectLiteralExpression,
    at: () => { file: string; line: number; col: number },
    path: string | undefined,
  ): void {
    if (!propertyValue(route, 'canLoad')) return;

    findings.push({ rule: 'deprecated-can-load', ...at(), detail: path ?? 'canLoad' });
  }

  function checkResolvers(
    route: ObjectLiteralExpression,
    at: () => { file: string; line: number; col: number },
  ): void {
    const resolve = propertyValue(route, 'resolve');
    if (!resolve || !Node.isObjectLiteralExpression(resolve)) return;

    for (const property of resolve.getProperties()) {
      if (!Node.isPropertyAssignment(property)) continue;
      const value = property.getInitializer();
      if (!value || !looksLikeAClass(value.getText())) continue;

      findings.push({
        rule: 'class-based-resolver',
        file,
        ...positionOfNode(value),
        detail: `${property.getName()}: ${value.getText()}`,
      });
    }
  }

  /**
   * A route that renders a page and sets no `title` leaves the browser tab and
   * the screen reader announcing whatever the last page set.
   *
   * Only routes that render are checked. A redirect, or a pathless layout
   * route holding children, has nothing to title.
   */
  function checkTitle(
    route: ObjectLiteralExpression,
    at: () => { file: string; line: number; col: number },
    path: string | undefined,
  ): void {
    const renders = propertyValue(route, 'component') ?? propertyValue(route, 'loadComponent');
    if (!renders) return;
    if (propertyValue(route, 'title')) return;

    findings.push({ rule: 'missing-title', ...at(), detail: path ?? '(no path)' });
  }

  walk(array, 1);

  // Route state can be handed straight to component inputs since v16, which
  // removes the router dependency from every component that only wanted an
  // id. It is one argument, and it is off unless asked for.
  if (isRootConfig && componentInputBinding === 'off') {
    findings.push({
      rule: 'missing-component-input-binding',
      file,
      ...positionOfNode(array),
      detail: 'withComponentInputBinding() not enabled',
    });
  }

  // A wildcard belongs in the root configuration, and only there. A lazy child
  // config with a `**` would swallow paths meant for its siblings.
  if (isRootConfig && !hasWildcard(array)) {
    findings.push({
      rule: 'missing-wildcard',
      file,
      ...positionOfNode(array),
      detail: 'no ** route',
    });
  }

  return {
    metrics: {
      routeCount: counts.routes,
      routeDepth: maxDepth,
      guardCount: counts.guards,
      eagerRoutes: counts.eager,
      lazyRoutes: counts.lazy,
      componentInputBinding,
    },
    findings,
    dynamicRoutes: counts.dynamic,
  };
}

/**
 * Is there a catch-all route at the top level of this config?
 *
 * Only a path that is exactly two asterisks catches everything. Since v21.1 a
 * wildcard segment may sit inside a longer path, with segments before and
 * after it, and such a route matches one shape of URL rather than every
 * unmatched one — so it is not the catch-all a root config needs.
 */
function hasWildcard(array: ArrayLiteralExpression): boolean {
  return array
    .getElements()
    .some((element) => Node.isObjectLiteralExpression(element) && stringProperty(element, 'path') === '**');
}

/**
 * Does this look like a class rather than a function?
 *
 * **A heuristic, and the only one in this file.** Deciding it properly means
 * opening the file the guard is imported from, which single-file analysis does
 * not do. Angular's own convention carries it: functional guards are written
 * `authGuard`, classes are written `AuthGuard`. An inline arrow function is
 * obviously not a class.
 *
 * Because it can be wrong, `class-based-guard` and `class-based-resolver` are
 * reported but never gate a build. A false positive in CI is a wall with no
 * door.
 */
function looksLikeAClass(text: string): boolean {
  return /^[A-Z][A-Za-z0-9_$]*$/.test(text.trim());
}

function propertyValue(object: ObjectLiteralExpression, name: string) {
  const property = object.getProperty(name);
  if (!property || !Node.isPropertyAssignment(property)) return undefined;
  return property.getInitializer();
}

function stringProperty(object: ObjectLiteralExpression, name: string): string | undefined {
  const value = propertyValue(object, name);
  if (!value) return undefined;
  if (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value)) {
    return value.getLiteralValue();
  }
  return undefined;
}
