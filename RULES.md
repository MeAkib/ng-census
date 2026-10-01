# Rule Catalog

Companion to `PLAN.md`. Every rule needs an exact definition, or tests cannot be
written and two people will disagree about the number.

Every rule emits a `Finding` with `file`, `line`, `col`. Counts are derived.

---

## 1. Component rules (v1)

### 1.1 Class rules

| id | Counts | Detection |
|---|---|---|
| `injectedDeps` | Constructor params + `inject()` calls | Sum both |
| `inputs` | `@Input()` + `input()` + `input.required()` + `model()` | Sum. See accessors below |
| `outputs` | `@Output()` + `output()` | Sum |
| `subscribeCalls` | `.subscribe(` occurrences | Call expression text ends in `subscribe` |
| `signalApiCalls` | `signal` `computed` `effect` `linkedSignal` `toSignal` | Count call sites |
| `lifecycleHooks` | Implemented hooks | Method name in known list |
| `emptyLifecycleHooks` | Hooks whose body has no statements | Also counted in `lifecycleHooks`. See below |
| `emptyConstructors` | Constructors with no parameters and no statements | See below |
| `publicMethods` | Not `private`/`protected` | Exclude lifecycle hooks |
| `classLoc` | Lines in class body | Opening brace to closing brace. See below |

#### Inputs and outputs declared as accessors

`@Input() set value(v) {}` is a `SetAccessorDeclaration`, not a
`PropertyDeclaration`. Walking only properties misses it — and reports zero
inputs for the oldest input style there is, which flatters the burndown of
exactly the code this tool exists to find.

Properties, get accessors and set accessors are all walked. A decorated
get/set pair counts **once**, by property name.

#### `activatedRouteReads` — route state a component reads for itself

```ts
private route = inject(ActivatedRoute);
id = this.route.snapshot.paramMap.get('id');
```

Counts reads of `params`, `paramMap`, `queryParams`, `queryParamMap` and
`data`, through a field initialised with `inject(ActivatedRoute)` or a
constructor parameter typed as one. The `snapshot` form counts the same as the
observable form, and neither is double counted.

The modern form is an input the router sets, which removes the router
dependency from the component altogether:

```ts
// provideRouter(routes, withComponentInputBinding())
readonly id = input<string>();
```

**Only reads of route state count.** A component that injects `ActivatedRoute`
to navigate relative to itself — `router.navigate(['..'], { relativeTo })` — is
doing something input binding cannot replace, and is not flagged.

`fragment` is not counted: it is not bound.

Finding: `activated-route-params`. It is debt on a newly added component; it
does not gate changes to existing ones.

#### Empty hooks and empty constructors

Older Angular CLI versions generated `constructor() {}` and an empty
`ngOnInit(): void {}` in every component. That scaffolding is all over the code
AI tools learned from, and agents still write it by habit.

- **Empty means no statements.** `ngOnInit() { // TODO }` is empty: a comment
  does not run.
- **A constructor needs both**: no parameters *and* no statements.
  `constructor(private http: HttpClient) {}` has an empty body but is not dead
  code — its parameters are the injection, and `constructor-di` reports it.
- **`constructor() { super(); }` is not counted.** It is usually redundant, but
  whether it is depends on the parent class, which is another file. The rule
  does not guess.
- **`lifecycleHooks` still includes empty hooks.** Taking them out would change
  what a stored metric means and break every existing baseline. The empty ones
  are counted separately instead.

Findings: `empty-lifecycle-hook` (detail: the hook name) and
`empty-constructor`.

#### `classLoc` measures the body, not the declaration

From the class body's opening brace to its closing brace.

A class declaration node *starts at its decorator*, so measuring the
declaration folds the whole `@Component({...})` block into the number. For an
inline template that counts the template twice — once in `classLoc` and once in
`templateLoc` — and pushes inline-template components up the attention list for
a reason that has nothing to do with their class.

### 1.2 Decorator rules — raw values only

Per invariant I1, store what was seen, not what it means.

| id | Possible values |
|---|---|
| `changeDetectionFlag` | `"OnPush"` \| `"Default"` \| `"absent"` |
| `standaloneFlag` | `"true"` \| `"false"` \| `"absent"` |
| `templateKind` | `"inline"` \| `"external"` \| `"missing"` |

`isOnPush` and `isStandalone` are computed later at query time, using
`angularMajor`.

**Implementation note:** `changeDetection: ChangeDetectionStrategy.OnPush`
arrives as a property-access expression, not a literal. Match on the identifier
text, not on a string value.

### 1.3 Template rules

| id | Counts | Note |
|---|---|---|
| `templateLoc` | Non-empty lines | Trim first |
| `templateMaxDepth` | Deepest element nesting | Root elements are depth 1 |
| `elementCount` | All elements | |
| `bindingCount` | `BoundAttribute` + `BoundEvent` + `BoundText` | |
| `methodCallsInTemplate` | Call expressions in bindings | See heuristic below |
| `asyncPipes` | `async` pipe uses | |
| `legacyControlFlow` | `*ngIf` `*ngFor` `*ngSwitch` | |
| `modernControlFlow` | `@if` `@for` `@switch` | Requires v17 |
| `deferBlocks` | `@defer` | Requires v17 |
| `loopsWithoutTrack` | `*ngFor` without `trackBy` | See note below |
| `loopsTrackedByIndex` | `@for (... ; track $index)` | Requires v17 |
| `innerHtmlBindings` | `[innerHTML]` | Security signal |

#### `legacyControlFlow` — exact membership

Counts the primary attribute only: `*ngFor="let x of xs"` desugars to `ngFor`
plus `ngForOf`, and counting both double-counts every loop.

Members: `*ngIf`, `*ngFor`, and the `[ngSwitch]` binding, which attaches to a
real element rather than desugaring into a `Template` node and so is found
among that element's inputs.

`*ngSwitchCase` and `*ngSwitchDefault` emit a finding but are **not counted**.
They are branches of a switch, and the modern counter does not count `@case` or
`@default` either — only the enclosing `@switch`. Counting the branches would
score a three-case switch as 4 legacy against 1 modern, and a project halfway
through its switch migration would read as barely started.

**Not members:** `*ngTemplateOutlet` and `*ngPlural`. Both are structural
directives, but neither has an `@`-block replacement. Including them would
inflate a burndown that could never reach zero. This metric measures migration
progress; a pattern with nowhere to migrate to is not part of it.

#### `loopsWithoutTrack` and `loopsTrackedByIndex` are two different rules

`@for` **always** has a track expression — the compiler rejects one without —
so an absence rule can never fire on it. `loopsWithoutTrack` is therefore an
`*ngFor`-only measure.

The equivalent `@for` defect is `track $index`, which defeats identity tracking
at exactly the moment it mattered: when the list reorders. It gets its own
counter so the two never merge into one number whose meaning depends on which
syntax the file happened to use.

#### `methodCallsInTemplate` heuristic

This one needs care and will look like a bug later, so document it in code.

`user()` reading a signal is **fine**. `getUser()` calling a method is the
**problem** — it re-runs on every change detection cycle.

**v1 approach:** if the called name matches a field declared with
`signal` / `computed` / `input`, skip it. Otherwise count it.

Imperfect. Accepted for v1. A signal received from elsewhere — a parameter, or
a field assigned rather than initialised, such as `readonly user =
inject(Store).user` — is miscounted as a method call.

**This is why `methodCallsInTemplate` is reported but never gated.** An
imprecise metric is fine on a dashboard, where a human reads it in context. In
a build gate a false positive is a wall with no door: the developer cannot make
the number go down without deleting correct code.

**Event handlers are excluded.** `(click)="save()"` is not counted. The rule
exists to catch calls that re-run on every change detection cycle, and an event
handler runs only when the event fires. Counting handlers would swamp the
metric with the one case that is always correct. Concretely: only a binding's
`value` is walked, never a `BoundEvent`'s `handler`.

#### Template AST node types to handle

`Element`, `Template`, `BoundAttribute`, `BoundEvent`, `BoundText`,
`Interpolation`, `IfBlock`, `ForLoopBlock`, `SwitchBlock`, `DeferredBlock`,
`LetDeclaration`.

**Unknown node handling** — never throw:

```ts
default:
  unknownNodeTypes.add(node.constructor.name);
```

Output:

```
⚠ 2 unknown template node types: SignalFormBlock, OtherBlock
  Tool may be older than this project's Angular version.
```

Turns a crash into a warning, and a silent undercount into a visible one.
`--strict` makes it fail for CI.

### Template resolution

Reading a component's own template is the one place v1 opens a second file.
That is not a breach of the single-file rule: the template *is* the component,
not a reference to another entity. Nothing follows an import or resolves a
selector.

| Situation | Result |
|---|---|
| `template:` inline | Parsed. Findings report the `.ts` file, at the literal's real line |
| `templateUrl:` resolving to a file | Parsed. Findings report the `.html` file |
| `templateUrl:` pointing at a missing file | `templateResolved: false`, all template metrics `null` |
| Template present but unparseable | `templateResolved: false`, all template metrics `null` |

Never `0` for an unread template. Zero would claim the template was read and
found empty, which silently improves the numbers of every component whose
template failed to open.

---

## 2. Legacy pattern catalog (the AI-drift rules)

The most valuable set. Each detects a pattern an AI writes out of habit because
it dominates pre-2023 training data.

| Rule | Detects | Modern form | Entity |
|---|---|---|---|
| `legacy-control-flow` | `*ngIf` `*ngFor` `*ngSwitch` | `@if` `@for` `@switch` | component |
| `constructor-di` | DI via constructor params | `inject()` | component, service |
| `decorator-input` | `@Input()` `@Output()` | `input()` `output()` | component |
| `ngmodule-component` | `standalone: false` | standalone | component |
| `manual-subscribe` | `.subscribe()` in class | `async` pipe or `toSignal` | component, service |
| `destroy-subject` | `ngOnDestroy` + `Subject` teardown | `takeUntilDestroyed()` | component, service |
| `behaviorsubject-state` | `BehaviorSubject` field | `signal()` | component, service |
| `missing-onpush` | No OnPush, no signals | OnPush / zoneless-ready | component |
| `empty-lifecycle-hook` | `ngOnInit() {}` and other hooks with no statements | delete it | component, service |
| `empty-constructor` | `constructor() {}` with no parameters | delete it | component, service |
| `activated-route-params` | Reading params or data from `ActivatedRoute` | an `input()` the router sets | component |
| `deprecated-can-load` | `canLoad` guard | `canMatch` | route |
| `missing-component-input-binding` | Root router setup without input binding | `withComponentInputBinding()` | route |
| `class-based-guard` | Guard as class | `CanActivateFn` | route |
| `class-based-resolver` | Resolver as class | `ResolveFn` | route |
| `eager-route` | `component:` in route config | `loadComponent:` | route |
| `ngmodule-lazy-load` | `loadChildren` returning a module | `loadComponent` | route |

### Honest limitation

Angular ships official migration schematics for several of these (control flow,
standalone, inject, signal inputs). **The tool's value is not doing the
migration** — the schematic does it better.

The value is two things schematics cannot do:

1. **Measuring how much is left** — the burndown
2. **Catching new legacy code added after the migration ran** — the drift check

Verify current schematic command names before writing docs.

---

## 3. Route rules

Route configs are plain TypeScript arrays, so `ts-morph` reads them directly.
No new parser is needed. The care goes into being honest about what one file
can know.

### What counts as a route configuration

One entity per configuration, not per route. Three shapes are recognised,
which is what real Angular code writes:

```ts
export const routes: Routes = [ ... ]          // a typed constant
provideRouter([ ... ])                          // inline at the root
RouterModule.forRoot([ ... ]) / forChild([ ... ])
```

The entity id is `<file>::<name>`, where the name is the variable or the call.
A file with two `forChild` calls numbers the second `forChild#2`, because two
equal ids would be one entity to every later step.

A config reached only through a variable imported from another file is not
found. That is the single-file rule, not an oversight.

### Metrics

| id | Counts |
|---|---|
| `routeCount` | Route objects in the config, including nested ones |
| `routeDepth` | Deepest `children` nesting. The top level is 1 |
| `guardCount` | Entries across `canActivate`, `canActivateChild`, `canDeactivate`, `canMatch`, `canLoad` |
| `eagerRoutes` | Routes with `component:` |
| `lazyRoutes` | Routes with `loadComponent:` or `loadChildren:` |

### Findings

| id | Fires on | Does not fire on |
|---|---|---|
| `eager-route` | `component:` — the component is in the initial bundle whether it is visited or not | `loadComponent:`, `loadChildren:`, a redirect, a pathless layout route |
| `ngmodule-lazy-load` | `loadChildren` whose expression names something ending in `Module` | `loadChildren` resolving to routes |
| `class-based-guard` | A guard written as an identifier starting with a capital letter | `authGuard`, an inline arrow function |
| `class-based-resolver` | A resolver value starting with a capital letter | a functional `ResolveFn` |
| `missing-title` | A route that renders (`component` or `loadComponent`) and sets no `title` | a redirect, or a layout route that only holds `children` |
| `missing-wildcard` | A **root** config with no `path: '**'` | a child config — a `**` there would swallow its siblings' paths |
| `deprecated-can-load` | `canLoad:` on a route | `canMatch:` |
| `missing-component-input-binding` | A **root** config that does not enable binding route state to component inputs | a child config, or one whose setup we cannot see |

### Binding route state to component inputs

Since v16 the router can hand path parameters, matrix parameters, query
parameters, static route data and resolver results straight to a routed
component as inputs. A component that only wanted an id then needs no router
dependency at all.

It is off unless asked for, in one of two ways:

```ts
provideRouter(routes, withComponentInputBinding())
RouterModule.forRoot(routes, { bindToComponentInputs: true })
```

`componentInputBinding` records what was seen, raw and three-valued per
invariant I1:

| Value | Means |
|---|---|
| `on` | the setup asks for it |
| `off` | a root setup that does not |
| `unknown` | we cannot see the setup — a `Routes` constant handed to `provideRouter` in another file, or a `forChild` call, which has no such option |

`missing-component-input-binding` fires only on `off`. An unknown is never
reported as missing: that would be a guess about a file we did not open.

The matching component-side rule is `activated-route-params` in section 1.

### `canLoad` and `canMatch`

`canLoad` was deprecated in v15.1. The two are not the same guard: `canLoad`
only prevents the bundle downloading, while `canMatch` decides whether the
route matches at all, so the router can fall through to another route — which
is nearly always what was meant.

### The one heuristic, and what follows from it

Telling a class guard from a functional one needs the file it is imported
from, and single-file analysis does not open it. Angular's own convention
carries the rule: `AuthGuard` is a class, `authGuard` is a function.

Because it can be wrong, **`class-based-guard` and `class-based-resolver` are
reported but never gate a build**, and `guardCount` is not a guarded metric. A
false positive in CI is a wall with no door.

`ngmodule-lazy-load` reads the same way — a symbol named `AdminModule` is an
NgModule by universal convention — but it is only reported too.

### What gates CI

`eagerRoutes` only. A route turning from lazy to eager is exact, only happens
when someone changes how it loads, and the way to fix it is the way you wanted
it anyway. It is also debt on a newly added configuration, as is
`activatedRouteReads` on a newly added component.

`routeCount`, `routeDepth` and `guardCount` grow with legitimate work and are
reported only.

### Coverage limitation

Array entries that are not literal route objects — a spread, a variable, a
function call — cannot be read. They are counted in `run.dynamicRoutes` and
named in the terminal and the report, so partial coverage is visible instead
of silent. Same principle as `unknownNodeTypes`.

### To verify

Class-based guards were deprecated around v15, but the exact removal version
is unconfirmed. Check the Angular deprecation guide before the rule's message
text claims one.

## 4. Service rules (v1.2 — tier 1)

Single-file, mostly mechanical. Most existing class rules work unchanged —
`injectedDeps`, `publicMethods`, `classLoc` are the same code run on
`@Injectable` classes.

| id | Detects |
|---|---|
| `constructor-di` | Constructor params instead of `inject()` |
| `missing-provided-in` | `@Injectable()` with no `providedIn` |
| `subject-state` | `BehaviorSubject` field instead of `signal()` |
| `public-subject` | `Subject` exposed publicly |
| `getvalue-call` | `.getValue()` on a `BehaviorSubject` |
| `http-no-shareReplay` | Repeated identical HTTP call, no cache |
| `serviceLoc` | Class size |
| `publicMethods` | API surface size |
| `injectedDeps` | Dependency count |

---

## 5. Symbol table rules (v1.5 — tier 2)

One pass over the project collecting **declarations only**:

```ts
interface SymbolTable {
  components: Map<selector, filePath>;
  services:   Map<className, filePath>;
  routes:     Map<path, targetClassName>;
}
```

Unlocks cross-file rules without full reference resolution:

| id | Detects |
|---|---|
| `route-target-missing` | Route points to a component that does not exist |
| `unknown-injection` | Service injected by name that is not declared |
| `unknown-selector` | Selector used in a template but not declared |

Still one pass, still fast.

---

## 6. Graph rules (v2 — tier 3)

Listed to keep them out of earlier versions.

- Dead components, pipes, directives (declared but never used)
- Unused `@Input`/`@Output` members
- Unreachable routes
- Module and feature import cycles
- Layer boundary violations
- Deep imports bypassing barrels

Requires the two-pass architecture described in `PLAN.md` section 8.

---

## 7. Version gates

Return `null`, never `0`, when below the minimum.

```ts
export function capabilities(major: number) {
  return {
    signals:             major >= 16,
    takeUntilDestroyed:  major >= 16,
    controlFlowBlocks:   major >= 17,  // @if / @for / @switch
    deferBlocks:         major >= 17,
    signalInputs:        major >= 17,  // input() / output()
    letSyntax:           major >= 18,  // @let
    standaloneByDefault: major >= 19,
    signalForms:         major >= 22,  // stabilized in v22
  };
}

export const MIN_SUPPORTED = 17;
export const BUNDLED_COMPILER_MAJOR = 22;
```

| Rule | Min major | Below that |
|---|---|---|
| `signalApiCalls` | 16 | `null` |
| `modernControlFlow` | 17 | `null` |
| `deferBlocks` | 17 | `null` |
| Signal inputs inside `inputs` | 17 | Count decorators only |
| Signal Forms rules | 22 | `null` |

### Version detection

Read from the **target project**, not from our own dependencies:

```ts
const v = require('./node_modules/@angular/core/package.json').version;
```

Store `angularVersion`, `angularMajor`, and `compilerSource`
(`"bundled"` \| `"project-local"`) in the run object. When results look strange,
you need to know which parser produced them.

### To verify

Exact Signal Forms API names for v22. Search results confirmed Signal Forms,
asynchronous signals, and Angular Aria stabilized in v22, but the specific
symbol names are unconfirmed.

---

## 7.5 The drift gate

`check` compares a run against a baseline and reports **regressions only**.
A gate that also lists improvements buries the one line worth acting on.

### Guarded metrics

A metric has to pass three tests before the build may fail on it:

1. **Exact.** No heuristic. A developer who sees the failure must be able to fix
   it.
2. **Not a target.** Section 8 below is not advice the gate may ignore — a CI
   gate is the strongest possible way to hand an agent a target.
3. **Only moves when someone makes it worse.**

What passes:

| Metric | Direction |
|---|---|
| `legacyControlFlow`, `loopsWithoutTrack`, `loopsTrackedByIndex` | lower is better |
| `innerHtmlBindings`, `subscribeCalls` | lower is better |
| `changeDetectionFlag` | losing `OnPush` is a regression |
| `standaloneFlag` | losing `true` is a regression |

What is reported but **not** gated, and why:

| Metric | Why not |
|---|---|
| `injectedDeps` | Test 2. Told to lower it, an agent hides nine services behind one facade |
| `methodCallsInTemplate` | Test 1. The signal heuristic above is imperfect |
| `modernControlFlow`, `asyncPipes`, `signalApiCalls` | Test 3. Deleting a dead `@if`, or replacing an `async` pipe with a signal, lowers these — both are improvements |
| `elementCount`, `publicMethods`, `classLoc`, `templateLoc` | Test 3. A component legitimately grows, and gating growth teaches people to split files to beat the gate |

### Debt on a new entity

An entity that did not exist at the baseline cannot regress — it has nothing to
be compared against — yet a freshly generated component full of `*ngIf` is
precisely the drift this tool exists to catch. So new entities are checked
against a **separate, shorter list**: only patterns from the catalogue in
section 2, which are wrong on arrival whatever the rest of the codebase does.

`legacyControlFlow`, `loopsWithoutTrack`, `loopsTrackedByIndex`,
`innerHtmlBindings`, `subscribeCalls`, `emptyLifecycleHooks`,
`emptyConstructors`, plus `standalone: false` and an explicit
`changeDetection: Default`.

The two empty-code metrics are debt on a **new** file but do not yet gate
changes to existing ones. They pass all three tests — exact, not gameable into
worse design, and they only rise when someone adds one — but an existing
codebase may hold hundreds of old scaffolds, and failing builds over code
nobody touched would get the gate switched off before it caught anything. Move
them to `GUARDED_METRICS` once the backlog is cleared.

**Not the guarded list.** Reusing it would fail the build on `injectedDeps: 1`
— on every component anyone adds, including a textbook-modern one that uses
`inject()` exactly as intended. Only an *explicit* backwards flag counts:
`absent` is the normal state of modern code, since standalone is the default
from v19 and OnPush never is.

### Three rules the comparison must keep

**1. `null` on either side is skipped.** A metric that was `null` and is now a
number was not measurable before, usually because the baseline predates the
rule. That is new information, not a regression. Treating `null` as `0` would
flag every component in the repo the first time a rule ships — the gate would
cry wolf exactly once, and then be switched off forever.

**2. New entities are reported separately.** A brand-new component cannot
regress; it has nothing to be compared against. But a freshly generated
component full of `*ngIf` is precisely the drift this tool exists to catch.
Without a `newEntityDebt` category the gate passes every AI-written file on the
grounds that it is new — which would defeat the entire product thesis in
`PRODUCT.md` section 1.

**3. The baseline copies metrics, never references them.** Aliasing the live
metrics object means anything mutating the result afterwards rewrites the
baseline too, and the comparison can never report a change.

---

## 8. Anti-gaming notes

Two rules that protect the catalog's usefulness.

**Never expose metrics as targets to an agent.** Told to "reduce injected
dependencies," an agent will hide nine services behind one facade — better
score, worse design. Agents optimize literally and instantly.

**Never attribute findings to individual developers.** No "complexity increase
by author." The moment that view exists, the tool is understood as surveillance,
engineers stop trusting it, and a diagnostic becomes a political weapon.
Aggregate to module or team only.

Keep all metrics descriptive, never prescriptive.
