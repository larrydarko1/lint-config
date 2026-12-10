/**
 * `catch-reports`: every caught failure in the app reaches the user or the caller. Judged
 * from the catch body alone, following calls into helpers declared in the same file, a
 * component's own methods called through `this` among them. A result that comes back
 * `{ success: false }` is a caught failure too, judged on its failure branch.
 */
import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';

import { isPlaceholderReason } from '../../gates/lib/swallowed-errors.ts';
import { isNotify, isTranslation, type Node, propertyName, resolve, thisField } from './notify-bindings.ts';

/** Calls that record the failure in a collection the caller reads (a batch's rejected list). */
const RECORDING_METHODS = new Set(['push', 'unshift', 'add', 'set']);
/** A schema's own result: Zod's `safeParse`/`safeParseAsync`, and its `spa` alias. */
const SCHEMA_PARSE = /^(safeParse(Async)?|spa)$/;
/** What writes an Angular signal: `this.error.set(…)`, `this.errors.update(…)`. */
const SIGNAL_WRITES = new Set(['set', 'update']);
/** React hooks whose second element writes state the component renders: `setError`, `dispatch`. */
const STATE_HOOKS = new Set(['useState', 'useReducer']);

const { DefinitionType } = TSESLint.Scope;

/**
 * A caught failure is shown (`notify`, a ref or a field the template reads, a React state
 * setter, a signal on the Angular component, an `emit`),
 * passed on (`throw`, a returned value, a rejecting callback, a list the caller reads), or
 * silenced on purpose with a reason. An empty catch gives it in a comment inside, where
 * `no-empty` and the error-handling gate already ask for it; any other catch gives it in a
 * disable comment. Logging is none of these: the user still sees nothing happen.
 */
export const catchReports: TSESLint.RuleModule<'silent' | 'silentResult'> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: { description: 'A caught failure is shown to the user or passed on, never only logged or dropped.' },
        schema: [],
        messages: {
            silent: 'This catch neither shows the failure nor passes it on, so the user sees nothing happen. Show it where they are looking — `notify.error(t(…))`, or state the screen renders (a Vue ref, a React `setError`, `set` on an Angular signal) — or `throw`/`return` it to a caller that does. If dropping it is safe, say why: in an empty catch, a comment inside it (`catch { /* the file was already gone */ }`); otherwise `// eslint-disable-next-line larry/catch-reports -- <reason>` above it. A log line alone is for you, not for them.',
            silentResult:
                'This result came back failed, and this branch neither shows the failure nor passes it on, so the user sees nothing happen. Show it where they are looking — `notify.error(…)`, or state the screen renders (a Vue ref, a React `setError`, `set` on an Angular signal) — or `return` it to a caller that does. If dropping it is safe, put `// eslint-disable-next-line larry/catch-reports -- <reason>` above the `if`. A log line alone is for you, not for them.',
        },
    },
    create(context): TSESLint.RuleListener {
        /** Same-file helpers already judged, so a recursive one ends. */
        const helpers = new Map<Node, boolean>();

        /**
         * A result the code was handed: awaited from a call that answers with one, or a parameter
         * it was passed as. A schema's `safeParse` has a `success` too, and is neither.
         */
        const isResult = (identifier: TSESTree.Identifier): boolean => {
            const def = resolve(context, identifier)?.defs[0];
            if (def === undefined) return false;
            if (def.type === DefinitionType.Parameter) return true;
            const { node } = def;
            if (node.type !== AST_NODE_TYPES.VariableDeclarator) return false;
            if (node.init?.type !== AST_NODE_TYPES.AwaitExpression) return false;
            const awaited = node.init.argument;
            if (awaited.type !== AST_NODE_TYPES.CallExpression) return true;
            const { callee } = awaited;
            return callee.type !== AST_NODE_TYPES.MemberExpression || !SCHEMA_PARSE.test(propertyName(callee) ?? '');
        };

        /**
         * A helper is held to more. What it returns goes back to a catch that may drop it,
         * its parameters are not the caller's, and a ref or state it writes is as likely `loading`
         * as a message: only a notice, an emit, a throw or a translated message counts. Its own
         * catch blocks answer its own failures, not the caller's.
         */
        const reports = (root: Node, inHelper = false): boolean => {
            let found = false;
            walk(root, inHelper, (node) => {
                if (!found) found = signals(node, root, inHelper);
            });
            return found;
        };

        const signals = (node: Node, root: Node, inHelper: boolean): boolean => {
            if (node.type === AST_NODE_TYPES.ThrowStatement) return !caughtWithin(node, root);
            if (node.type === AST_NODE_TYPES.ReturnStatement) {
                return !inHelper && node.argument !== null && !isUndefined(node.argument);
            }
            if (node.type === AST_NODE_TYPES.AssignmentExpression) {
                if (node.left.type !== AST_NODE_TYPES.MemberExpression) return false;
                return !inHelper || containsTranslation(node.right);
            }
            if (node.type === AST_NODE_TYPES.CallExpression) return callReports(node, inHelper);
            return false;
        };

        const callReports = (call: TSESTree.CallExpression, inHelper: boolean): boolean => {
            const { callee } = call;
            if (callee.type === AST_NODE_TYPES.MemberExpression) {
                if (isNotify(context, callee.object)) return true;
                const own = thisMethodBody(callee);
                if (own !== null) return helperReports(own);
                const method = propertyName(callee);
                // A signal on the component, which its template reads.
                if (method !== null && SIGNAL_WRITES.has(method) && isField(callee.object)) {
                    return !inHelper || call.arguments.some(containsTranslation);
                }
                if (inHelper || method === null || !RECORDING_METHODS.has(method)) return false;
                return declaredOutside(callee.object, call);
            }
            if (callee.type !== AST_NODE_TYPES.Identifier) return false;
            const variable = resolve(context, callee);
            const def = variable?.defs[0];
            if (def === undefined) return false;
            if (def.type === DefinitionType.Parameter) return !inHelper;
            if (isEmit(def.node)) return true;
            if (isStateSetter(def)) return !inHelper || call.arguments.some(containsTranslation);
            const helper = helperBody(def.node);
            return helper !== null && helperReports(helper);
        };

        const containsTranslation = (value: Node): boolean => {
            let found = false;
            walk(value, false, (node) => {
                if (!found) found = isTranslation(context, node);
            });
            return found;
        };

        const helperReports = (body: Node): boolean => {
            const known = helpers.get(body);
            if (known !== undefined) return known;
            helpers.set(body, false);
            const result = reports(body, true);
            helpers.set(body, result);
            return result;
        };

        /** Whether `target` is bound outside the catch that `at` sits in: state the caller reads. */
        const declaredOutside = (target: Node, at: Node): boolean => {
            const root = rootIdentifier(target);
            if (root === null) return false;
            const def = resolve(context, root)?.defs[0];
            if (def === undefined) return false;
            const handler = enclosingHandler(at);
            return handler === null || !contains(handler, def.name);
        };

        /** An empty block whose comment says why the failure is dropped. `/* ignore *\/` says nothing. */
        const explainedEmpty = (block: TSESTree.BlockStatement): boolean => {
            if (block.body.length > 0) return false;
            const reason = context.sourceCode
                .getCommentsInside(block)
                .filter((comment) => !/^\s*eslint/.test(comment.value))
                .map((comment) => comment.value)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
            return !isPlaceholderReason(reason);
        };

        const handles = (fn: TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression): boolean => {
            const { body } = fn;
            if (body.type === AST_NODE_TYPES.BlockStatement) return explainedEmpty(body) || reports(body);
            // An expression body returns its value, unless the expression is a call made for what it does.
            if (isCall(body)) return reports(body);
            return !isUndefined(body);
        };

        return {
            CatchClause(node): void {
                if (explainedEmpty(node.body) || reports(node.body)) return;
                context.report({ loc: { start: node.loc.start, end: node.body.loc.start }, messageId: 'silent' });
            },
            CallExpression(node): void {
                if (node.callee.type !== AST_NODE_TYPES.MemberExpression) return;
                const handler = failureHandler(propertyName(node.callee), node.arguments);
                if (handler === undefined || !isFunction(handler) || handles(handler)) return;
                context.report({ loc: { start: handler.loc.start, end: handler.body.loc.start }, messageId: 'silent' });
            },
            // A failure that comes back as `{ success: false, error }` (IPC, a Tauri bridge) is caught already.
            IfStatement(node): void {
                const test = successTest(node.test);
                if (test === null || !isResult(test.result)) return;
                const path = test.failed ? [node.consequent] : failurePath(node);
                const [only] = path;
                if (path.length === 1 && only?.type === AST_NODE_TYPES.BlockStatement && explainedEmpty(only)) return;
                if (path.some((statement) => reports(statement))) return;
                context.report({ node: node.test, messageId: 'silentResult' });
            },
        };
    },
};

/**
 * `r.success` and its negations, as the result tested and whether the branch is the failure:
 * `!r.success`, `r.success === false` and `r.success !== true` are; `r.success` is not.
 */
function successTest(test: TSESTree.Expression): { result: TSESTree.Identifier; failed: boolean } | null {
    if (test.type === AST_NODE_TYPES.UnaryExpression && test.operator === '!') {
        const inner = successTest(test.argument);
        return inner === null ? null : { result: inner.result, failed: !inner.failed };
    }
    if (test.type === AST_NODE_TYPES.BinaryExpression && (test.operator === '===' || test.operator === '!==')) {
        const [member, literal] = isBoolean(test.right) ? [test.left, test.right] : [test.right, test.left];
        if (!isBoolean(literal)) return null;
        const inner = successTest(member);
        if (inner === null) return null;
        // `=== false` and `!== true` ask whether it failed.
        const failed = literal.value !== (test.operator === '===');
        return { result: inner.result, failed: inner.failed !== failed };
    }
    if (test.type !== AST_NODE_TYPES.MemberExpression || propertyName(test) !== 'success') return null;
    if (test.object.type !== AST_NODE_TYPES.Identifier) return null;
    return { result: test.object, failed: false };
}

/**
 * Where a failed result goes when the `if` tests for success: its `else`; or, when the
 * success branch always leaves, the statements after the `if`. With neither, nothing.
 */
function failurePath(node: TSESTree.IfStatement): Node[] {
    if (node.alternate !== null) return [node.alternate];
    if (!exits(node.consequent)) return [];
    const { parent } = node;
    if (parent.type !== AST_NODE_TYPES.BlockStatement && parent.type !== AST_NODE_TYPES.Program) return [];
    return parent.body.slice(parent.body.indexOf(node) + 1);
}

/** Whether a statement, or the last statement of a block, always leaves the function. */
function exits(statement: TSESTree.Statement): boolean {
    if (statement.type === AST_NODE_TYPES.BlockStatement) {
        const last = statement.body.at(-1);
        return last !== undefined && exits(last);
    }
    return statement.type === AST_NODE_TYPES.ReturnStatement || statement.type === AST_NODE_TYPES.ThrowStatement;
}

const isBoolean = (node: Node): node is TSESTree.BooleanLiteral =>
    node.type === AST_NODE_TYPES.Literal && typeof node.value === 'boolean';

/** `.catch(onFailed)`, or `.then(onDone, onFailed)`, whose second argument is a `.catch`. */
function failureHandler(method: string | null, args: TSESTree.CallExpressionArgument[]): Node | undefined {
    if (method === 'catch') return args[0];
    if (method === 'then') return args[1];
    return undefined;
}

/** `const emit = defineEmits<…>()`. */
function isEmit(node: Node): boolean {
    if (node.type !== AST_NODE_TYPES.VariableDeclarator || node.init?.type !== AST_NODE_TYPES.CallExpression) {
        return false;
    }
    const { callee } = node.init;
    return callee.type === AST_NODE_TYPES.Identifier && callee.name === 'defineEmits';
}

/** `setError` in `const [error, setError] = useState(…)`, or `React.useState`, or a reducer's `dispatch`. */
function isStateSetter(def: TSESLint.Scope.Definition): boolean {
    const { node, name } = def;
    if (node.type !== AST_NODE_TYPES.VariableDeclarator || node.id.type !== AST_NODE_TYPES.ArrayPattern) return false;
    if (node.init?.type !== AST_NODE_TYPES.CallExpression || node.id.elements[1] !== name) return false;
    const { callee } = node.init;
    if (callee.type === AST_NODE_TYPES.Identifier) return STATE_HOOKS.has(callee.name);
    return callee.type === AST_NODE_TYPES.MemberExpression && STATE_HOOKS.has(propertyName(callee) ?? '');
}

/** The body of a function declared in this file: `function f() {}` or `const f = () => {}`. */
function helperBody(node: Node): Node | null {
    if (node.type === AST_NODE_TYPES.FunctionDeclaration) return node.body;
    if (node.type === AST_NODE_TYPES.VariableDeclarator && node.init !== null && isFunction(node.init)) {
        return node.init.body;
    }
    return null;
}

/** The body of the method `this.name()` calls, in the class the call sits in: `fail() {}` or `fail = () => {}`. */
function thisMethodBody(member: TSESTree.MemberExpression): Node | null {
    if (member.object.type !== AST_NODE_TYPES.ThisExpression) return null;
    const name = propertyName(member);
    for (let node: Node | undefined = member.parent; node !== undefined; node = node.parent) {
        if (node.type !== AST_NODE_TYPES.ClassBody) continue;
        const element = node.body.find(
            (candidate) =>
                (candidate.type === AST_NODE_TYPES.MethodDefinition ||
                    candidate.type === AST_NODE_TYPES.PropertyDefinition) &&
                !candidate.computed &&
                candidate.key.type === AST_NODE_TYPES.Identifier &&
                candidate.key.name === name,
        );
        const value = element !== undefined && 'value' in element ? element.value : null;
        return value !== null && isFunction(value) ? value.body : null;
    }
    return null;
}

/** The catch body or `.catch` handler `node` sits in, stopping at the nearest one. */
function enclosingHandler(node: Node): Node | null {
    for (let current: Node | undefined = node.parent; current !== undefined; current = current.parent) {
        if (current.type === AST_NODE_TYPES.CatchClause) return current;
        if (isFunction(current)) return current;
    }
    return null;
}

/** Whether a `try` between `node` and `root` catches what `node` throws. */
function caughtWithin(node: Node, root: Node): boolean {
    for (
        let child = node, parent = node.parent;
        parent !== undefined && child !== root;
        child = parent, parent = parent.parent
    ) {
        if (parent.type === AST_NODE_TYPES.TryStatement && parent.handler !== null && parent.block === child) {
            return true;
        }
    }
    return false;
}

function rootIdentifier(node: Node): TSESTree.Identifier | null {
    if (node.type === AST_NODE_TYPES.Identifier) return node;
    if (node.type === AST_NODE_TYPES.MemberExpression) return rootIdentifier(node.object);
    return null;
}

const isField = (node: Node): boolean => node.type === AST_NODE_TYPES.MemberExpression && thisField(node) !== null;

const contains = (outer: Node, inner: Node): boolean =>
    outer.range[0] <= inner.range[0] && inner.range[1] <= outer.range[1];

const isFunction = (node: Node): node is TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression =>
    node.type === AST_NODE_TYPES.ArrowFunctionExpression || node.type === AST_NODE_TYPES.FunctionExpression;

const isCall = (node: Node): boolean =>
    node.type === AST_NODE_TYPES.CallExpression ||
    node.type === AST_NODE_TYPES.AwaitExpression ||
    node.type === AST_NODE_TYPES.ChainExpression ||
    node.type === AST_NODE_TYPES.AssignmentExpression;

/** `undefined` and `void x`: a value that says nothing to the caller. */
const isUndefined = (node: Node): boolean =>
    (node.type === AST_NODE_TYPES.Identifier && node.name === 'undefined') ||
    (node.type === AST_NODE_TYPES.UnaryExpression && node.operator === 'void');

/**
 * Every node under `root`, not entering a nested function: what it does runs later, if at
 * all. With `skipCatches`, not entering a catch block either.
 */
function walk(root: Node, skipCatches: boolean, visit: (node: Node) => void): void {
    const stack: Node[] = [root];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
        visit(node);
        const skipped = (child: Node): boolean =>
            isFunctionNode(child) || (skipCatches && child.type === AST_NODE_TYPES.CatchClause);
        stack.push(...children(node).filter((child) => !skipped(child)));
    }
}

const children = (node: Node): Node[] =>
    Object.entries(node)
        .filter(([key]) => key !== 'parent')
        .flatMap(([, value]: [string, unknown]): unknown[] => (isArray(value) ? value : [value]))
        .filter(isNode);

const isArray = (value: unknown): value is unknown[] => Array.isArray(value);

const isNode = (value: unknown): value is Node =>
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'range' in value;

const isFunctionNode = (node: Node): boolean => isFunction(node) || node.type === AST_NODE_TYPES.FunctionDeclaration;
