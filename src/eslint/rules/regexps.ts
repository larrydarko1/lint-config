/**
 * `no-unescaped-regexp`: a RegExp is built from a pattern the project wrote, or from text
 * escaped first. Text handed in as pattern can throw (`(`), widen the match (`.`, `*`) or
 * backtrack until the process hangs (`(a+)+$`).
 * Safe: a literal; another RegExp's `.source`; a template, `String.raw`, `+`, `?:`, `||`, `??` or
 * `&&` whose every piece is safe; a count in a quantifier's braces (`{${n}}`), which only says
 * how many; `RegExp.escape(…)`, and `escapeRegex(…)` on any object, by name; the escape written
 * out (`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`); `names.map(escaper).join('|')`; a function in
 * the same file whose every `return` is safe; a `const` bound to any of these.
 * `securityStandards()` turns it on for every family's code, outside its tests.
 */
import { AST_NODE_TYPES, TSESLint, type TSESTree } from '@typescript-eslint/utils';

import { type Node, propertyName, resolve } from './notify-bindings.ts';
import { dottedName, type Judge, unsafePart, unwrap, type Walk } from './safe-values.ts';

type FunctionNode = TSESTree.ArrowFunctionExpression | TSESTree.FunctionDeclaration | TSESTree.FunctionExpression;
type Construction = TSESTree.CallExpression | TSESTree.NewExpression;

/** Every character with a meaning in a pattern, so the ones an escape has to cover. */
const METACHARACTERS = ['\\', '^', '$', '.', '*', '+', '?', '(', ')', '[', ']', '{', '}', '|'];

/** A quantifier's braces holding counts, `\0` standing for an interpolation: `{3}`, `{\0,}`, `{1,\0}`. */
const QUANTIFIER = /(?<!\\)\{(?:\d+|\0)(?:,(?:\d+|\0)?)?\}/g;

const { DefinitionType } = TSESLint.Scope;

const noUnescapedRegexp: TSESLint.RuleModule<'unescaped'> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: { description: 'A RegExp is built from a pattern the project wrote, or from escaped text.' },
        schema: [],
        messages: {
            unescaped:
                // eslint-disable-next-line no-template-curly-in-string -- the message quotes the template a project writes.
                '`{{text}}` goes into a RegExp as pattern, not as text: a `(` in it throws, a `.` or `*` widens what the regex matches, and `(a+)+$` backtracks until the process hangs. Escape it: `RegExp.escape(…)`, or the project’s `escapeRegex(…)`. A pattern the project wrote can stay a literal, or a `const` bound to one, and a number can be a count: `{${length}}`.',
        },
    },
    create(context): TSESLint.RuleListener {
        const { sourceCode } = context;
        const constructions: Construction[] = [];
        const returns = new Map<FunctionNode, Node[]>();
        const following = new Set<FunctionNode>();

        const judge: Judge = (node, walk): Node | null => {
            switch (node.type) {
                case AST_NODE_TYPES.TemplateLiteral:
                    return walk(
                        uncounted(
                            node.quasis.map((quasi) => quasi.value.cooked),
                            node.expressions,
                        ),
                    );
                case AST_NODE_TYPES.TaggedTemplateExpression:
                    if (dottedName(unwrap(node.tag)) !== 'String.raw') return node;
                    return walk(
                        uncounted(
                            node.quasi.quasis.map((quasi) => quasi.value.raw),
                            node.quasi.expressions,
                        ),
                    );
                case AST_NODE_TYPES.MemberExpression:
                    // Another RegExp's pattern, checked where that RegExp was built.
                    return propertyName(node) === 'source' ? null : node;
                case AST_NODE_TYPES.CallExpression:
                    return escapes(node, walk) ? null : node;
                default:
                    return node;
            }
        };

        /** Whether a call's result is escaped: the escape written out, escaped names joined, or an escaping function's. */
        const escapes = (call: TSESTree.CallExpression, walk: Walk): boolean =>
            isEscape(call) || joinsEscaped(call, walk) || escaping(call.callee, walk);

        /** `names.map(RegExp.escape).join('|')`: every name escaped, joined by a separator that is safe itself. */
        const joinsEscaped = (call: TSESTree.CallExpression, walk: Walk): boolean => {
            const { callee } = call;
            if (callee.type !== AST_NODE_TYPES.MemberExpression || propertyName(callee) !== 'join') return false;
            const mapped = unwrap(callee.object);
            if (
                mapped.type !== AST_NODE_TYPES.CallExpression ||
                mapped.callee.type !== AST_NODE_TYPES.MemberExpression
            ) {
                return false;
            }
            const [mapper] = mapped.arguments;
            if (propertyName(mapped.callee) !== 'map' || mapper === undefined) return false;
            return escaping(mapper, walk) && walk(call.arguments) === null;
        };

        /** Whether a function returns escaped text: an escaper by name, or a function of this file whose every `return` is safe. */
        const escaping = (fn: Node, walk: Walk): boolean => {
            if (isEscaperName(dottedName(unwrap(fn)))) return true;
            const local = isFunctionNode(fn) ? fn : localFunction(fn);
            if (local === null || following.has(local)) return false;
            following.add(local);
            const bad = walk(returns.get(local) ?? []);
            following.delete(local);
            return bad === null;
        };

        /** The function a call runs, when this file declares it: `function f() {}` or `const f = () => …`. */
        const localFunction = (callee: Node): FunctionNode | null => {
            if (callee.type !== AST_NODE_TYPES.Identifier) return null;
            for (const def of resolve(context, callee)?.defs ?? []) {
                if (def.node.type === AST_NODE_TYPES.FunctionDeclaration) return def.node;
                if (def.type !== DefinitionType.Variable || def.parent.kind !== 'const') continue;
                const { init } = def.node;
                if (init?.type === AST_NODE_TYPES.ArrowFunctionExpression) return init;
                if (init?.type === AST_NODE_TYPES.FunctionExpression) return init;
            }
            return null;
        };

        const construction = (node: Construction): void => {
            if (node.callee.type !== AST_NODE_TYPES.Identifier || node.callee.name !== 'RegExp') return;
            // A local binding named RegExp is not the global one.
            if ((resolve(context, node.callee)?.defs.length ?? 0) > 0) return;
            constructions.push(node);
        };

        return {
            'NewExpression': construction,
            'CallExpression': construction,
            'ArrowFunctionExpression'(node): void {
                if (node.expression) returns.set(node, [node.body]);
            },
            'ReturnStatement'(node): void {
                const fn = sourceCode.getAncestors(node).findLast(isFunctionNode);
                if (fn === undefined || node.argument === null) return;
                returns.set(fn, [...(returns.get(fn) ?? []), node.argument]);
            },
            // Judged once every function's returns are known: a helper can be declared below its use.
            'Program:exit'(): void {
                for (const node of constructions) {
                    const [pattern] = node.arguments;
                    if (pattern === undefined) continue;
                    const part = unsafePart(sourceCode, pattern, judge);
                    if (part === null) continue;
                    const text = sourceCode.getText(part).replace(/\s+/g, ' ').slice(0, 60);
                    context.report({ node, messageId: 'unescaped', data: { text } });
                }
            },
        };
    },
};

export const regexpRules = { 'no-unescaped-regexp': noUnescapedRegexp };

function isFunctionNode(node: Node): node is FunctionNode {
    return (
        node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
        node.type === AST_NODE_TYPES.FunctionDeclaration ||
        node.type === AST_NODE_TYPES.FunctionExpression
    );
}

/**
 * The interpolations of a pattern that are not a quantifier's count. A count is a number, so it
 * cannot add alternation or backtracking: `^[0-9a-f]{${length}}$`.
 */
function uncounted(texts: readonly (string | null)[], expressions: readonly Node[]): Node[] {
    // A tagged template's text is null where it holds an escape JavaScript has no meaning for.
    const known = texts.filter((text) => text !== null);
    if (known.length < texts.length) return [...expressions];
    // Each interpolation becomes a `\0`; a NUL the pattern already held is not a count, so it goes.
    const skeleton = known.map((text) => text.replaceAll('\0', ' ')).join('\0');
    const counts = new Set<number>();
    for (const match of skeleton.matchAll(QUANTIFIER)) {
        const before = skeleton.slice(0, match.index).split('\0').length - 1;
        const inside = match[0].split('\0').length - 1;
        for (let hole = before; hole < before + inside; hole += 1) counts.add(hole);
    }
    return expressions.filter((expression) => !counts.has(expressions.indexOf(expression)));
}

/** `text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`, or `replaceAll`: the escape written out. */
function isEscape(call: TSESTree.CallExpression): boolean {
    const { callee } = call;
    const [pattern, replacement] = call.arguments;
    if (callee.type !== AST_NODE_TYPES.MemberExpression) return false;
    const method = propertyName(callee);
    if (method !== 'replace' && method !== 'replaceAll') return false;
    if (pattern?.type !== AST_NODE_TYPES.Literal || !('regex' in pattern) || !pattern.regex.flags.includes('g')) {
        return false;
    }
    if (staticText(replacement) !== '\\$&') return false;
    const members = classMembers(pattern.regex.pattern);
    return members !== null && METACHARACTERS.every((character) => members.has(character));
}

/** Escapers trusted by name: the language's own, and `escapeRegex`, the name projects give theirs, on any object. */
function isEscaperName(name: string | null): boolean {
    return name === 'RegExp.escape' || name?.split('.').at(-1) === 'escapeRegex';
}

/** A string written out whole: `'\\$&'`, `` `\\$&` `` or `` String.raw`\$&` ``; null for any other value. */
function staticText(node: Node | undefined): string | null {
    switch (node?.type) {
        case AST_NODE_TYPES.Literal:
            return typeof node.value === 'string' ? node.value : null;
        case AST_NODE_TYPES.TemplateLiteral:
            return node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? null) : null;
        case AST_NODE_TYPES.TaggedTemplateExpression:
            if (dottedName(unwrap(node.tag)) !== 'String.raw' || node.quasi.expressions.length > 0) return null;
            return node.quasi.quasis[0]?.value.raw ?? null;
        default:
            return null;
    }
}

/** The characters a pattern that is one `[…]` class matches, read off its source; null for any other pattern. */
function classMembers(source: string): Set<string> | null {
    if (!source.startsWith('[') || source.startsWith('[^') || !source.endsWith(']')) return null;
    const body = source.slice(1, -1);
    const members = new Set<string>();
    for (let index = 0; index < body.length; index += 1) {
        const character = body.charAt(index);
        if (character === ']') return null;
        if (character === '\\') index += 1;
        members.add(body.charAt(index));
    }
    return members;
}
