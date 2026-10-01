import { Node, SyntaxKind } from 'ts-morph';
import type {
  ArrayLiteralExpression,
  ClassDeclaration,
  Decorator,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph';
import type {
  ChangeDetectionFlag,
  ComponentInputBindingFlag,
  StandaloneFlag,
  TemplateKind,
} from './types.js';

/**
 * Finding Angular entities in a source file.
 *
 * Everything here is deliberately single-file: nothing resolves an import or
 * opens a second file. That constraint is what keeps analysis parallelizable
 * and cacheable by mtime, which the MCP server depends on.
 */

export interface DiscoveredComponent {
  classDecl: ClassDeclaration;
  className: string;
  selector: string | undefined;
  changeDetectionFlag: ChangeDetectionFlag;
  standaloneFlag: StandaloneFlag;
  templateKind: TemplateKind;
  /** Raw value of templateUrl, unresolved. Resolution happens in step 4. */
  templateUrl: string | undefined;
  /** Inline template source, if `template:` was used. */
  inlineTemplate: string | undefined;
  /**
   * Line in the .ts file where the inline template literal begins.
   *
   * Without it, every finding inside an inline template reports line 1 of a
   * string the reader cannot navigate to.
   */
  inlineTemplateLine: number | undefined;
  /**
   * Where `@Component(` starts.
   *
   * Rules about what the decorator says — `standalone: false`, no OnPush —
   * are decided in analyze.ts, where the class metrics are also known. They
   * still need somewhere to point the developer.
   */
  decoratorPosition: { line: number; col: number };
}

/** Decorator names we recognise, mapped to the kind of entity they mark. */
const ENTITY_DECORATORS = new Set(['Component', 'Injectable', 'Directive', 'Pipe']);

/**
 * Find every class in the file carrying an @Component decorator.
 *
 * Classes with no decorator, or with a decorator we do not recognise, are
 * skipped silently. That is correct: a plain class is not an Angular entity.
 */
export function findComponents(sourceFile: SourceFile): DiscoveredComponent[] {
  const found: DiscoveredComponent[] = [];

  for (const classDecl of sourceFile.getClasses()) {
    const decorator = getEntityDecorator(classDecl, 'Component');
    if (!decorator) continue;

    const config = getDecoratorConfig(decorator);
    found.push({
      classDecl,
      className: classDecl.getName() ?? '(anonymous)',
      selector: readStringProperty(config, 'selector'),
      changeDetectionFlag: readChangeDetection(config),
      standaloneFlag: readStandalone(config),
      templateKind: readTemplateKind(config),
      templateUrl: readStringProperty(config, 'templateUrl'),
      inlineTemplate: readStringProperty(config, 'template'),
      inlineTemplateLine: readPropertyStartLine(config, 'template'),
      decoratorPosition: positionOfNode(decorator),
    });
  }

  return found;
}

/** True if this file contains any Angular entity at all. Cheap pre-filter. */
export function hasAngularEntity(sourceFile: SourceFile): boolean {
  return sourceFile
    .getClasses()
    .some((c) => c.getDecorators().some((d) => ENTITY_DECORATORS.has(decoratorName(d))));
}

function getEntityDecorator(classDecl: ClassDeclaration, name: string): Decorator | undefined {
  return classDecl.getDecorators().find((d) => decoratorName(d) === name);
}

/**
 * The decorator's bare name.
 *
 * Handles both `@Component({...})` and the namespaced `@core.Component({...})`
 * form, which appears in generated code.
 */
function decoratorName(decorator: Decorator): string {
  const full = decorator.getName();
  const dot = full.lastIndexOf('.');
  return dot === -1 ? full : full.slice(dot + 1);
}

/** The object literal passed to the decorator, if there is one. */
function getDecoratorConfig(decorator: Decorator): ObjectLiteralExpression | undefined {
  const [firstArg] = decorator.getArguments();
  if (!firstArg) return undefined;
  return Node.isObjectLiteralExpression(firstArg) ? firstArg : undefined;
}

/**
 * Read a property whose value is a string literal.
 *
 * Returns undefined for computed or variable values. That is deliberate: a
 * `selector: SELECTORS.foo` cannot be resolved without opening another file,
 * and guessing would be worse than reporting nothing.
 */
function readStringProperty(
  config: ObjectLiteralExpression | undefined,
  name: string,
): string | undefined {
  const initializer = getPropertyInitializer(config, name);
  if (!initializer) return undefined;

  if (Node.isStringLiteral(initializer) || Node.isNoSubstitutionTemplateLiteral(initializer)) {
    return initializer.getLiteralValue();
  }
  return undefined;
}

function getPropertyInitializer(config: ObjectLiteralExpression | undefined, name: string) {
  const prop = config?.getProperty(name);
  if (!prop || !Node.isPropertyAssignment(prop)) return undefined;
  return prop.getInitializer();
}

/**
 * Read `changeDetection` as a raw flag.
 *
 * The value arrives as a property access expression
 * (`ChangeDetectionStrategy.OnPush`), not a string, so we match on the
 * trailing identifier rather than a literal value.
 */
function readChangeDetection(config: ObjectLiteralExpression | undefined): ChangeDetectionFlag {
  const initializer = getPropertyInitializer(config, 'changeDetection');
  if (!initializer) return 'absent';

  const text = initializer.getText();
  if (text.endsWith('OnPush')) return 'OnPush';
  if (text.endsWith('Default')) return 'Default';
  return 'absent';
}

/**
 * Read `standalone` as a raw flag.
 *
 * "absent" must survive into the output untouched. From v19 standalone is the
 * default, so absence means standalone on modern projects and non-standalone
 * on older ones. Only the run's angularMajor can settle which, and that
 * decision belongs at read time, not here.
 */
function readStandalone(config: ObjectLiteralExpression | undefined): StandaloneFlag {
  const initializer = getPropertyInitializer(config, 'standalone');
  if (!initializer) return 'absent';

  const kind = initializer.getKind();
  if (kind === SyntaxKind.TrueKeyword) return 'true';
  if (kind === SyntaxKind.FalseKeyword) return 'false';
  return 'absent';
}

/**
 * Line the property's value starts on, so positions inside an inline template
 * can be translated back into the component file.
 */
function readPropertyStartLine(
  config: ObjectLiteralExpression | undefined,
  name: string,
): number | undefined {
  const initializer = getPropertyInitializer(config, name);
  return initializer?.getStartLineNumber();
}

function readTemplateKind(config: ObjectLiteralExpression | undefined): TemplateKind {
  if (getPropertyInitializer(config, 'template')) return 'inline';
  if (getPropertyInitializer(config, 'templateUrl')) return 'external';
  return 'missing';
}

/**
 * A route configuration found in a file: the array, and what we know about it.
 */
export interface DiscoveredRoutes {
  /** The array literal itself. */
  array: ArrayLiteralExpression;
  /** The name to identify it by: the variable, or the call it was passed to. */
  name: string;
  /**
   * True when this array is the application's root configuration — passed
   * straight to `provideRouter()` or `RouterModule.forRoot()` in this file.
   *
   * Only the root configuration needs a `**` wildcard, so the rule that checks
   * for one must know the difference. A `Routes` const declared here and
   * passed to `provideRouter` in another file cannot be told apart from a
   * child config without opening that file, so it counts as not-root: saying
   * nothing is better than a warning that might be wrong.
   */
  isRoot: boolean;
  /**
   * Whether this router setup binds route state to component inputs.
   *
   * Read from the same call the routes were passed to:
   * `provideRouter(routes, withComponentInputBinding())` or
   * `RouterModule.forRoot(routes, { bindToComponentInputs: true })`. A config
   * not passed to either in this file is `"unknown"` — saying "off" would be a
   * guess about a file we did not open.
   */
  componentInputBinding: ComponentInputBindingFlag;
  position: { line: number; col: number };
}

/** Calls whose first argument is the application's root route configuration. */
const ROOT_ROUTER_CALLS = new Set(['provideRouter', 'forRoot']);

/** Calls whose first argument is a route configuration of any kind. */
const ROUTER_CALLS = new Set([...ROOT_ROUTER_CALLS, 'forChild']);

/**
 * Find every route configuration in a file.
 *
 * Three shapes are recognised, which is what real Angular code uses:
 *
 *   export const routes: Routes = [...]           // a typed constant
 *   provideRouter([...])                          // inline at the root
 *   RouterModule.forRoot([...]) / forChild([...]) // the NgModule form
 *
 * A config reached only through a variable from another file is not found, and
 * that is deliberate: opening that file is what the single-file rule forbids.
 * Routes built at runtime are not found either — the `dynamicRoutes` count in
 * the run object exists so that gap is visible rather than silent.
 */
export function findRouteConfigs(sourceFile: SourceFile): DiscoveredRoutes[] {
  const found: DiscoveredRoutes[] = [];
  const seen = new Set<ArrayLiteralExpression>();
  const used = new Map<string, number>();

  const add = (
    array: ArrayLiteralExpression,
    name: string,
    isRoot: boolean,
    componentInputBinding: ComponentInputBindingFlag,
  ): void => {
    if (seen.has(array)) return;
    seen.add(array);

    // Names become entity ids, and two ids that are equal are one entity to
    // every later step. A file with two `forChild([...])` calls would collide,
    // so the second one is `forChild#2`. Numbered by source order, which is
    // stable as long as the file is not reordered.
    const count = (used.get(name) ?? 0) + 1;
    used.set(name, count);

    found.push({
      array,
      name: count === 1 ? name : `${name}#${count}`,
      isRoot,
      componentInputBinding,
      position: positionOfNode(array),
    });
  };

  // provideRouter([...]), RouterModule.forRoot([...]), .forChild([...])
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const name = Node.isPropertyAccessExpression(callee)
      ? callee.getName()
      : Node.isIdentifier(callee)
        ? callee.getText()
        : '';
    if (!ROUTER_CALLS.has(name)) continue;

    const [first, ...rest] = call.getArguments();
    const isRoot = ROOT_ROUTER_CALLS.has(name);

    // Only a root call can turn input binding on, so only a root call can be
    // seen to have left it off. `forChild` has no such option, and "unknown"
    // is the honest answer there.
    const binding: ComponentInputBindingFlag = isRoot
      ? readComponentInputBinding(rest.map((argument) => argument.getText()))
      : 'unknown';

    if (first && Node.isArrayLiteralExpression(first)) {
      add(first, name, isRoot, binding);
      continue;
    }

    // provideRouter(routes) — the array is declared above in the same file.
    if (first && Node.isIdentifier(first)) {
      const declared = findArrayVariable(sourceFile, first.getText());
      if (declared) add(declared, first.getText(), isRoot, binding);
    }
  }

  // const routes: Routes = [...]
  for (const declaration of sourceFile.getVariableDeclarations()) {
    const initializer = declaration.getInitializer();
    if (!initializer || !Node.isArrayLiteralExpression(initializer)) continue;
    if (!isRouteType(declaration.getTypeNode()?.getText())) continue;

    add(initializer, declaration.getName(), false, 'unknown');
  }

  return found;
}

/**
 * Did the router setup ask for route state to be bound to component inputs?
 *
 * Both spellings count: `withComponentInputBinding()` for `provideRouter`, and
 * `bindToComponentInputs: true` in `RouterModule.forRoot`'s options. Reading
 * the argument text is enough — these are written literally, and a config
 * built somewhere else stays `"unknown"` rather than being guessed at.
 */
function readComponentInputBinding(args: string[]): ComponentInputBindingFlag {
  const text = args.join(' ');
  if (text.includes('withComponentInputBinding')) return 'on';
  if (/bindToComponentInputs\s*:\s*true/.test(text)) return 'on';
  return 'off';
}

/** `Routes`, `Route[]`, and their namespaced spellings. */
function isRouteType(text: string | undefined): boolean {
  if (!text) return false;
  const bare = text.replace(/^.*\./, '').replace(/\s/g, '');
  return bare === 'Routes' || bare === 'Route[]' || bare === 'Array<Route>';
}

function findArrayVariable(
  sourceFile: SourceFile,
  name: string,
): ArrayLiteralExpression | undefined {
  for (const declaration of sourceFile.getVariableDeclarations()) {
    if (declaration.getName() !== name) continue;
    const initializer = declaration.getInitializer();
    if (initializer && Node.isArrayLiteralExpression(initializer)) return initializer;
  }
  return undefined;
}

/** 1-based line and column where a node starts. */
export function positionOfNode(node: Node): { line: number; col: number } {
  const sourceFile = node.getSourceFile();
  const { line, column } = sourceFile.getLineAndColumnAtPos(node.getStart());
  return { line, col: column };
}
