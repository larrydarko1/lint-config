/**
 * `no-unsanitized-html`: what the browser parses as HTML is markup the project wrote, or a
 * sanitizer's output. Anything else can carry `<img src=x onerror=…>`, and the page runs it.
 * The sinks: `innerHTML`, `outerHTML` and `srcdoc` assigned (`+=` included),
 * `insertAdjacentHTML`, a document's `write` and `writeln`, `createContextualFragment` and
 * `setHTMLUnsafe`. `import()` runs the module a string names, so it takes only what the
 * project wrote: escaping HTML says nothing about a path.
 * Safe: a literal; a template, `+`, `?:`, `||`, `??` or `&&` whose every piece is safe; a call
 * of `escapeHtml`, `DOMPurify.sanitize` or a sanitizer the project names, as a tag too; a
 * `const` bound to any of these. A sanitizer is known by its name: whether it escapes is for
 * its unit tests to say. `securityStandards()` turns it on for the code that runs in a page.
 */
import { AST_NODE_TYPES, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';

import { type Node, propertyName } from './notify-bindings.ts';

type MessageId = 'html' | 'import';
type Options = {
    /** Calls beyond `escapeHtml` and `DOMPurify.sanitize` whose output is safe HTML, as written: `renderInline`, `marked.parseInline`. */
    sanitizers?: string[];
};
type Context = Readonly<TSESLint.RuleContext<MessageId, [Options]>>;

/** Calls every project may hand to an HTML sink without naming them. */
const BUILT_IN_SANITIZERS = ['escapeHtml', 'DOMPurify.sanitize'];
const NO_SANITIZERS: ReadonlySet<string> = new Set();

/** Properties whose new value is parsed as HTML. */
const HTML_PROPERTIES = new Set(['innerHTML', 'outerHTML', 'srcdoc']);

/** Methods that parse one of their arguments as HTML, by its index. */
const HTML_METHODS = new Map([
    ['insertAdjacentHTML', 1],
    ['createContextualFragment', 0],
    ['setHTMLUnsafe', 0],
]);

/** The last step to a document: `document`, `win.document`, `frame.contentDocument`, `el.ownerDocument`. */
const DOCUMENT_NAMES = new Set(['document', 'contentDocument', 'ownerDocument']);

const { DefinitionType } = TSESLint.Scope;

const noUnsanitizedHtml: TSESLint.RuleModule<MessageId, [Options]> = {
    meta: {
        defaultOptions: [{}],
        type: 'problem',
        docs: { description: 'What reaches an HTML sink is markup the project wrote, or a sanitizer’s output.' },
        schema: [
            {
                type: 'object',
                properties: { sanitizers: { type: 'array', items: { type: 'string', minLength: 1 } } },
                additionalProperties: false,
            },
        ],
        messages: {
            html: "`{{text}}` reaches {{sink}} without escaping, so the browser reads any markup in it as the page's own, and an `<img onerror>` in it runs. Set `textContent` instead, or pass the value through `escapeHtml()` or `DOMPurify.sanitize()`. A function of the project's own whose output is safe goes in `security.sanitizers`, with why. Markup the project writes itself can stay a literal, or a `const` bound to one.",
            import: "`{{text}}` decides what `import()` loads, and the page runs whatever module that is. Import a literal path — `import('./views/Home.vue')` — or choose between literal paths with `?:`. An escaped string is still any path.",
        },
    },
    create(context): TSESLint.RuleListener {
        const sanitizers = new Set([...BUILT_IN_SANITIZERS, ...(context.options[0].sanitizers ?? [])]);
        const text = (node: Node): string => context.sourceCode.getText(node).replace(/\s+/g, ' ').slice(0, 60);

        /** Reports the sink once, naming the first piece of its values that is not safe. */
        const check = (sink: Node, values: readonly Node[], name: string): void => {
            for (const value of values) {
                const part = unsafePart(context, value, sanitizers, new Set());
                if (part === null) continue;
                context.report({ node: sink, messageId: 'html', data: { text: text(part), sink: name } });
                return;
            }
        };

        return {
            AssignmentExpression(node): void {
                if (node.left.type !== AST_NODE_TYPES.MemberExpression) return;
                const name = propertyName(node.left);
                if (name !== null && HTML_PROPERTIES.has(name)) check(node, [node.right], `\`${name}\``);
            },
            CallExpression(node): void {
                const parsed = htmlArguments(node);
                if (parsed !== null) check(node, parsed.values, parsed.sink);
            },
            ImportExpression(node): void {
                const part = unsafePart(context, node.source, NO_SANITIZERS, new Set());
                if (part !== null) context.report({ node, messageId: 'import', data: { text: text(part) } });
            },
        };
    },
};

export const htmlSinkRules = { 'no-unsanitized-html': noUnsanitizedHtml };

/** The arguments a call parses as HTML, and the sink's name for the message; null when it parses none. */
function htmlArguments(call: TSESTree.CallExpression): { values: Node[]; sink: string } | null {
    const { callee } = call;
    if (callee.type !== AST_NODE_TYPES.MemberExpression) return null;
    const name = propertyName(callee);
    if (name === null) return null;
    const index = HTML_METHODS.get(name);
    if (index !== undefined) return { values: call.arguments.slice(index, index + 1), sink: `\`${name}()\`` };
    // `write` alone is too common a name: a stream or a file handle has one too.
    if ((name !== 'write' && name !== 'writeln') || !isDocument(callee.object)) return null;
    return { values: call.arguments, sink: `\`document.${name}()\`` };
}

function isDocument(node: Node): boolean {
    const object = unwrap(node);
    if (object.type === AST_NODE_TYPES.Identifier) return object.name === 'document';
    return object.type === AST_NODE_TYPES.MemberExpression && DOCUMENT_NAMES.has(propertyName(object) ?? '');
}

/**
 * The first piece of `value` not known to be safe, or null when every piece is.
 *
 * @param seen The consts followed to get here, so two bound to each other still end.
 */
function unsafePart(
    context: Context,
    value: Node,
    sanitizers: ReadonlySet<string>,
    seen: ReadonlySet<Node>,
): Node | null {
    const node = unwrap(value);
    const first = (parts: readonly Node[]): Node | null => {
        for (const part of parts) {
            const bad = unsafePart(context, part, sanitizers, seen);
            if (bad !== null) return bad;
        }
        return null;
    };

    switch (node.type) {
        case AST_NODE_TYPES.Literal:
        case AST_NODE_TYPES.UnaryExpression:
        case AST_NODE_TYPES.UpdateExpression:
            return null;
        case AST_NODE_TYPES.TemplateLiteral:
            return first(node.expressions);
        case AST_NODE_TYPES.BinaryExpression:
            // Only `+` can make a string; every other operator makes a number or a boolean.
            return node.operator === '+' ? first([node.left, node.right]) : null;
        case AST_NODE_TYPES.LogicalExpression:
            return first([node.left, node.right]);
        case AST_NODE_TYPES.ConditionalExpression:
            return first([node.consequent, node.alternate]);
        case AST_NODE_TYPES.SequenceExpression:
            return first(node.expressions.slice(-1));
        case AST_NODE_TYPES.AwaitExpression:
            return first([node.argument]);
        case AST_NODE_TYPES.CallExpression:
            return isSanitizer(node.callee, sanitizers) ? null : node;
        case AST_NODE_TYPES.TaggedTemplateExpression:
            return isSanitizer(node.tag, sanitizers) ? null : node;
        case AST_NODE_TYPES.Identifier:
            return constPart(context, node, sanitizers, seen);
        default:
            return node;
    }
}

/** What a `const` holds, judged like the sink's own value; the name itself when it is bound any other way. */
function constPart(
    context: Context,
    name: TSESTree.Identifier,
    sanitizers: ReadonlySet<string>,
    seen: ReadonlySet<Node>,
): Node | null {
    const variable = ASTUtils.findVariable(context.sourceCode.getScope(name), name);
    const def = variable?.defs.find((candidate) => candidate.type === DefinitionType.Variable);
    if (def?.type !== DefinitionType.Variable || def.parent.kind !== 'const') return name;
    const declarator = def.node;
    if (declarator.id.type !== AST_NODE_TYPES.Identifier || declarator.init === null || seen.has(declarator)) {
        return name;
    }
    return unsafePart(context, declarator.init, sanitizers, new Set([...seen, declarator]));
}

/** Whether `callee` names a sanitizer, as written or as a method on `this`. */
function isSanitizer(callee: Node, sanitizers: ReadonlySet<string>): boolean {
    const name = dottedName(unwrap(callee));
    if (name === null) return false;
    return sanitizers.has(name) || (name.startsWith('this.') && sanitizers.has(name.slice('this.'.length)));
}

/** `escapeHtml`, `DOMPurify.sanitize`, `this.renderInline`; null when a step is computed or called. */
function dottedName(node: Node): string | null {
    if (node.type === AST_NODE_TYPES.Identifier) return node.name;
    if (node.type === AST_NODE_TYPES.ThisExpression) return 'this';
    if (node.type !== AST_NODE_TYPES.MemberExpression || node.computed) return null;
    if (node.property.type !== AST_NODE_TYPES.Identifier) return null;
    const object = dottedName(unwrap(node.object));
    return object === null ? null : `${object}.${node.property.name}`;
}

/** The value under any type assertion, non-null mark or optional chain. */
function unwrap(node: Node): Node {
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
