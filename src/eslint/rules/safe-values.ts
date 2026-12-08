/**
 * The walk a rule runs to tell whether a value is safe: it is when every piece it is built from
 * is, and a `const` is followed to what it holds. The rule judges the pieces only it knows: which
 * calls, templates and properties give its kind of value.
 */
import { AST_NODE_TYPES, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';

import { type Node } from './notify-bindings.ts';

/** The first unsafe piece among `parts`, judged like the value they came from; null when none is. */
export type Walk = (parts: readonly Node[]) => Node | null;

/** A rule's verdict on a piece the shared walk leaves to it: null when it is safe, else the piece to name. */
export type Judge = (node: Node, walk: Walk) => Node | null;

const { DefinitionType } = TSESLint.Scope;

/**
 * The first piece of `value` not known to be safe, or null when every piece is.
 *
 * @param seen The consts followed to get here, so two bound to each other still end.
 */
export function unsafePart(
    sourceCode: Readonly<TSESLint.SourceCode>,
    value: Node,
    judge: Judge,
    seen: ReadonlySet<Node> = new Set(),
): Node | null {
    const walk: Walk = (parts): Node | null => {
        for (const part of parts) {
            const bad = unsafePart(sourceCode, part, judge, seen);
            if (bad !== null) return bad;
        }
        return null;
    };
    const node = unwrap(value);

    switch (node.type) {
        case AST_NODE_TYPES.Literal:
        case AST_NODE_TYPES.UnaryExpression:
        case AST_NODE_TYPES.UpdateExpression:
            return null;
        case AST_NODE_TYPES.BinaryExpression:
            // Only `+` can make a string; every other operator makes a number or a boolean.
            return node.operator === '+' ? walk([node.left, node.right]) : null;
        case AST_NODE_TYPES.LogicalExpression:
            return walk([node.left, node.right]);
        case AST_NODE_TYPES.ConditionalExpression:
            return walk([node.consequent, node.alternate]);
        case AST_NODE_TYPES.SequenceExpression:
            return walk(node.expressions.slice(-1));
        case AST_NODE_TYPES.AwaitExpression:
            return walk([node.argument]);
        case AST_NODE_TYPES.Identifier:
            return constPart(sourceCode, node, judge, seen);
        default:
            return judge(node, walk);
    }
}

/** `escapeHtml`, `DOMPurify.sanitize`, `this.renderInline`; null when a step is computed or called. */
export function dottedName(node: Node): string | null {
    if (node.type === AST_NODE_TYPES.Identifier) return node.name;
    if (node.type === AST_NODE_TYPES.ThisExpression) return 'this';
    if (node.type !== AST_NODE_TYPES.MemberExpression || node.computed) return null;
    if (node.property.type !== AST_NODE_TYPES.Identifier) return null;
    const object = dottedName(unwrap(node.object));
    return object === null ? null : `${object}.${node.property.name}`;
}

/** The value under any type assertion, non-null mark or optional chain. */
export function unwrap(node: Node): Node {
    let inner = node;
    while (
        inner.type === AST_NODE_TYPES.TSAsExpression ||
        inner.type === AST_NODE_TYPES.TSNonNullExpression ||
        inner.type === AST_NODE_TYPES.TSSatisfiesExpression ||
        inner.type === AST_NODE_TYPES.TSTypeAssertion ||
        inner.type === AST_NODE_TYPES.ChainExpression
    ) {
        inner = inner.expression;
    }
    return inner;
}

/** What a `const` holds, judged like the value itself; the name itself when it is bound any other way. */
function constPart(
    sourceCode: Readonly<TSESLint.SourceCode>,
    name: TSESTree.Identifier,
    judge: Judge,
    seen: ReadonlySet<Node>,
): Node | null {
    const variable = ASTUtils.findVariable(sourceCode.getScope(name), name);
    const def = variable?.defs.find((candidate) => candidate.type === DefinitionType.Variable);
    if (def?.type !== DefinitionType.Variable || def.parent.kind !== 'const') return name;
    const declarator = def.node;
    if (declarator.id.type !== AST_NODE_TYPES.Identifier || declarator.init === null || seen.has(declarator)) {
        return name;
    }
    return unsafePart(sourceCode, declarator.init, judge, new Set([...seen, declarator]));
}
