/** Which category a module's top-level statement belongs to, for `declaration-order`. */
import ts from 'typescript';

import { isFnLike } from './load-time.ts';

/** How a profile sorts a statement, given the file's schemas (`schemaNames`). */
export type Classify = (s: ts.Statement, schemas: ReadonlySet<string>) => string;

/** What turns a schema into a value: the result is data, not a schema. */
const PARSES = new Set(['parse', 'safeParse', 'parseAsync', 'safeParseAsync']);

const MACROS = new Set(['defineProps', 'defineEmits', 'defineModel', 'defineSlots', 'defineExpose', 'withDefaults']);

/** `vi.hoisted` belongs to the mock block: the factory reads its spies and Vitest hoists both. */
const MOCK_CALLS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'hoisted']);
const HOOK_CALLS = new Set(['beforeEach', 'afterEach', 'beforeAll', 'afterAll']);
const TEST_CALLS = new Set(['describe', 'it', 'test']);

/** A statement's category by its AST shape. A Zod schema counts as a type; SCREAMING_SNAKE as a constant even when computed. */
export function classify(stmt: ts.Statement, schemas: ReadonlySet<string>): string {
    if (ts.isImportDeclaration(stmt) || ts.isImportEqualsDeclaration(stmt)) return 'imports';
    if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier !== undefined) return 'imports';
    if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) return 'types';
    if (ts.isClassDeclaration(stmt)) return 'classes';
    if (ts.isEnumDeclaration(stmt)) return 'constants';

    const modifiers = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const exported = (modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

    if (ts.isFunctionDeclaration(stmt)) return exported ? 'exported-fns' : 'private-fns';

    if (ts.isVariableStatement(stmt)) {
        const decls = stmt.declarationList.declarations;
        if (decls.some((d) => MACROS.has(callName(d.initializer) ?? ''))) return 'contract';
        if (decls.some((d) => isFnLike(d.initializer))) return exported ? 'exported-fns' : 'private-fns';
        const isConst = (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0;
        // A Zod schema sits beside its `z.infer` type.
        if (isConst && decls.some((d) => isSchema(d, schemas) || d.name.getText().endsWith('Schema'))) return 'types';
        if (!isConst) return 'state';
        // A reactive container or an explicit mutable holder is state whatever it is named.
        const REACTIVE = new Set([
            'ref',
            'shallowRef',
            'reactive',
            'shallowReactive',
            'computed',
            'customRef',
            'useTemplateRef',
        ]);
        if (decls.some((d) => REACTIVE.has(callName(d.initializer) ?? ''))) return 'state';
        // SCREAMING_SNAKE is config even when computed.
        const allShouty = decls.every((d) => ts.isIdentifier(d.name) && /^[A-Z][A-Z0-9_]*$/.test(d.name.text));
        if (allShouty) return 'constants';
        if (decls.every((d) => isConstantInit(d.initializer))) return 'constants';
        return 'state';
    }

    if (ts.isExpressionStatement(stmt)) {
        if (MACROS.has(callName(stmt.expression) ?? '')) return 'contract';
        return 'side-effects';
    }
    return 'side-effects';
}

/** The file's Zod schemas: built from `z`, or from a schema declared above (`Base.extend({…})`). */
export function schemaNames(stmts: ts.Statement[]): Set<string> {
    const schemas = new Set<string>();
    for (const stmt of stmts) {
        if (!ts.isVariableStatement(stmt) || (stmt.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
        for (const d of stmt.declarationList.declarations) {
            if (ts.isIdentifier(d.name) && isSchema(d, schemas)) schemas.add(d.name.text);
        }
    }
    return schemas;
}

export function classifyTest(stmt: ts.Statement): string {
    if (ts.isImportDeclaration(stmt) || ts.isImportEqualsDeclaration(stmt)) return 'imports';
    if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier !== undefined) return 'imports';
    if (ts.isFunctionDeclaration(stmt)) return 'helpers';
    // Types, enums and fake classes sit above the mocks that use them.
    if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) return 'types';
    if (ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) return 'types';

    if (ts.isVariableStatement(stmt)) {
        const decls = stmt.declarationList.declarations;
        if (decls.some((d) => MOCK_CALLS.has(callName(d.initializer) ?? ''))) return 'mocks';
        if (decls.some((d) => isFnLike(d.initializer))) return 'helpers';
        // Everything else a suite declares is fixture data.
        return 'constants';
    }

    if (ts.isExpressionStatement(stmt)) {
        const call = callName(stmt.expression);
        const root = rootIdentifier(stmt.expression);
        if (root === 'vi' && MOCK_CALLS.has(call ?? '')) return 'mocks';
        if (HOOK_CALLS.has(call ?? '')) return 'hooks';
        // `describe.each([...])('…')` roots at `describe` but has no callName —
        // its callee is itself a call — so the root is what identifies it.
        if (TEST_CALLS.has(root ?? '')) return 'tests';
        // Anything else running at load — `vi.useFakeTimers()`, `expect.extend()`,
        // `enableAutoUnmount(afterEach)` — is setup, and setup precedes the tests.
        return 'hooks';
    }
    return 'hooks';
}

/** A literal-ish initializer: safe to call "constant" rather than "state". */
function isConstantInit(n: ts.Node | undefined): boolean {
    if (n === undefined) return false;
    if (ts.isAsExpression(n)) return isConstantInit(n.expression);
    if (ts.isLiteralExpression(n) || ts.isNumericLiteral(n) || ts.isStringLiteral(n)) return true;
    if (
        n.kind === ts.SyntaxKind.TrueKeyword ||
        n.kind === ts.SyntaxKind.FalseKeyword ||
        n.kind === ts.SyntaxKind.NullKeyword
    ) {
        return true;
    }
    if (ts.isNoSubstitutionTemplateLiteral(n) || ts.isRegularExpressionLiteral(n)) return true;
    if (ts.isPrefixUnaryExpression(n)) return isConstantInit(n.operand);
    if (ts.isArrayLiteralExpression(n)) return n.elements.every(isConstantInit);
    if (ts.isObjectLiteralExpression(n)) {
        return n.properties.every((p) => ts.isPropertyAssignment(p) && isConstantInit(p.initializer));
    }
    if (
        ts.isNewExpression(n) &&
        ts.isIdentifier(n.expression) &&
        ['Set', 'Map', 'RegExp'].includes(n.expression.text)
    ) {
        return (n.arguments ?? []).every(isConstantInit);
    }
    return false;
}

/** The identifier a call/property chain is rooted at: `z.object({}).strict()` → `z`. */
function rootIdentifier(n: ts.Node | undefined): string | null {
    let e = n;
    while (e !== undefined) {
        if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
        else if (ts.isCallExpression(e) || ts.isPropertyAccessExpression(e)) e = e.expression;
        else break;
    }
    return e !== undefined && ts.isIdentifier(e) ? e.text : null;
}

function callName(n: ts.Node | undefined): string | null {
    let e = n;
    if (e !== undefined && ts.isAsExpression(e)) e = e.expression;
    if (e !== undefined && ts.isCallExpression(e)) {
        if (ts.isIdentifier(e.expression)) return e.expression.text;
        if (ts.isPropertyAccessExpression(e.expression)) return e.expression.name.text;
    }
    return null;
}

function isSchema(d: ts.VariableDeclaration, schemas: ReadonlySet<string>): boolean {
    const root = rootIdentifier(d.initializer);
    if (root === null || PARSES.has(callName(d.initializer) ?? '')) return false;
    return root === 'z' || schemas.has(root);
}
