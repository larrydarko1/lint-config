/**
 * `no-unsanitized-html`: what the browser parses as HTML is markup the project wrote, or a
 * sanitizer's output. Anything else can carry `<img src=x onerror=…>`, and the page runs it.
 * The sinks: `innerHTML`, `outerHTML` and `srcdoc` assigned (`+=` included),
 * `insertAdjacentHTML`, a document's `write` and `writeln`, `createContextualFragment` and
 * `setHTMLUnsafe`, React's `dangerouslySetInnerHTML`, as a JSX attribute or a props key, and
 * Angular's `DomSanitizer.bypassSecurityTrust*`, which turns its sanitizer off for the value.
 * `import()` runs the module a string names, so it takes only what the project wrote: escaping
 * HTML says nothing about a path.
 * Safe: a literal; a template, `+`, `?:`, `||`, `??` or `&&` whose every piece is safe; a call
 * of `escapeHtml`, `DOMPurify.sanitize` or a sanitizer the project names, as a tag too; a
 * `const` bound to any of these. A sanitizer is known by its name: whether it escapes is for
 * its unit tests to say. `securityStandards()` turns it on for the code that runs in a page.
 *
 * `no-html-binding`: an Angular template binds no `[innerHTML]` or `[outerHTML]`, as a Vue
 * template has no `v-html`. Angular sanitizes the value, but what is left is still markup the
 * project did not write, in its page. `security.vHtmlAllowed` names the templates allowed one.
 */
import { AST_NODE_TYPES, type TSESLint, type TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { isAngularTemplate } from './angular.ts';
import { type Node, propertyName } from './notify-bindings.ts';
import { dottedName, type Judge, unsafePart, unwrap } from './safe-values.ts';

type MessageId = 'html' | 'import' | 'react' | 'angular';
type Options = {
    /** Calls beyond `escapeHtml` and `DOMPurify.sanitize` whose output is safe HTML, as written: `renderInline`, `marked.parseInline`. */
    sanitizers?: string[];
};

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

/** Angular's `DomSanitizer` methods that mark a value safe, so Angular stops sanitizing it. */
const BYPASS = /^bypassSecurityTrust(?:Html|Style|Script|Url|ResourceUrl)$/;

/** Template bindings whose value Angular sets as markup. */
const HTML_BINDINGS = new Set(['innerHTML', 'outerHTML']);

/** React's prop whose `__html` it sets as `innerHTML`. */
const REACT_HTML_PROP = 'dangerouslySetInnerHTML';

/** The last step to a document: `document`, `win.document`, `frame.contentDocument`, `el.ownerDocument`. */
const DOCUMENT_NAMES = new Set(['document', 'contentDocument', 'ownerDocument']);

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
            react: "`{{text}}` reaches `dangerouslySetInnerHTML`, which React hands to the browser as markup, so an `<img onerror>` in it runs. Render it as a child instead — `<p>{text}</p>`, which React escapes — or pass it through `DOMPurify.sanitize()`: `{ __html: DOMPurify.sanitize(html) }`. A function of the project's own whose output is safe goes in `security.sanitizers`, with why. Write the `{ __html }` object where the prop is set, or in a `const`, so its value can be read.",
            angular:
                "`{{text}}` reaches `{{sink}}()`, which turns Angular's sanitizer off for it, so an `<img onerror>` or a `javascript:` URL in it runs. Bind the value as it is and let Angular sanitize it, or pass it through `DOMPurify.sanitize()` first. A function of the project's own whose output is safe goes in `security.sanitizers`, with why.",
            import: "`{{text}}` decides what `import()` loads, and the page runs whatever module that is. Import a literal path — `import('./views/Home.vue')` — or choose between literal paths with `?:`. An escaped string is still any path.",
        },
    },
    create(context): TSESLint.RuleListener {
        const { sourceCode } = context;
        const judge = htmlJudge(new Set([...BUILT_IN_SANITIZERS, ...(context.options[0].sanitizers ?? [])]));
        const propJudge = reactPropJudge(judge);
        const text = (node: Node): string => sourceCode.getText(node).replace(/\s+/g, ' ').slice(0, 60);

        /** Reports the sink once, naming the first piece of its values that is not safe. */
        const check = (sink: Node, values: readonly Node[], name: string): void => {
            for (const value of values) {
                const part = unsafePart(sourceCode, value, judge);
                if (part === null) continue;
                context.report({ node: sink, messageId: 'html', data: { text: text(part), sink: name } });
                return;
            }
        };
        const checkProp = (sink: Node, value: Node): void => {
            const part = unsafePart(sourceCode, value, propJudge);
            if (part !== null) context.report({ node: sink, messageId: 'react', data: { text: text(part) } });
        };

        return {
            AssignmentExpression(node): void {
                if (node.left.type !== AST_NODE_TYPES.MemberExpression) return;
                const name = propertyName(node.left);
                if (name !== null && HTML_PROPERTIES.has(name)) check(node, [node.right], `\`${name}\``);
            },
            CallExpression(node): void {
                const bypass = node.callee.type === AST_NODE_TYPES.MemberExpression ? propertyName(node.callee) : null;
                if (bypass !== null && BYPASS.test(bypass)) {
                    const part =
                        node.arguments[0] === undefined ? null : unsafePart(sourceCode, node.arguments[0], judge);
                    if (part !== null) {
                        context.report({ node, messageId: 'angular', data: { text: text(part), sink: bypass } });
                    }
                    return;
                }
                const parsed = htmlArguments(node);
                if (parsed !== null) check(node, parsed.values, parsed.sink);
            },
            JSXAttribute(node): void {
                if (node.name.type !== AST_NODE_TYPES.JSXIdentifier || node.name.name !== REACT_HTML_PROP) return;
                if (node.value?.type !== AST_NODE_TYPES.JSXExpressionContainer) return;
                if (node.value.expression.type !== AST_NODE_TYPES.JSXEmptyExpression) {
                    checkProp(node, node.value.expression);
                }
            },
            Property(node): void {
                if (node.parent.type !== AST_NODE_TYPES.ObjectExpression || keyName(node) !== REACT_HTML_PROP) return;
                checkProp(node, node.value);
            },
            ImportExpression(node): void {
                const part = unsafePart(sourceCode, node.source, htmlJudge(NO_SANITIZERS));
                if (part !== null) context.report({ node, messageId: 'import', data: { text: text(part) } });
            },
        };
    },
};

const noHtmlBinding: Rule.RuleModule = {
    meta: {
        type: 'problem',
        docs: { description: 'An Angular template binds no `[innerHTML]` or `[outerHTML]`.' },
        schema: [],
        messages: {
            binding:
                '`[{{name}}]` puts markup in the page. Angular sanitizes it, but what is left is still markup the project did not write: bind text instead (`{{interpolation}}`, which Angular escapes), or build the elements in the template. Static copy the project writes itself goes in `security.vHtmlAllowed`.',
        },
    },
    create(context): Rule.RuleListener {
        const services: unknown = context.sourceCode.parserServices;
        if (!isAngularTemplate(services)) return {};
        return {
            BoundAttribute(node: Rule.Node): void {
                if (!('name' in node) || typeof node.name !== 'string' || !HTML_BINDINGS.has(node.name)) return;
                if (!('sourceSpan' in node)) return;
                context.report({
                    loc: services.convertNodeSourceSpanToLoc(node.sourceSpan),
                    messageId: 'binding',
                    // ESLint reads `{{…}}` in a message as a placeholder, so the example arrives as data.
                    data: { name: node.name, interpolation: '{{ value }}' },
                });
            },
        };
    },
};

export const htmlSinkRules = { 'no-unsanitized-html': noUnsanitizedHtml, 'no-html-binding': noHtmlBinding };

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

/** Markup is safe from a sanitizer, called or as a tag, or from a template whose every piece is. */
function htmlJudge(sanitizers: ReadonlySet<string>): Judge {
    return (node, walk): Node | null => {
        switch (node.type) {
            case AST_NODE_TYPES.TemplateLiteral:
                return walk(node.expressions);
            case AST_NODE_TYPES.CallExpression:
                return isSanitizer(node.callee, sanitizers) ? null : node;
            case AST_NODE_TYPES.TaggedTemplateExpression:
                return isSanitizer(node.tag, sanitizers) ? null : node;
            default:
                return node;
        }
    };
}

/** `{ __html }` is safe when the markup in it is; anything else in its place is judged as markup. */
function reactPropJudge(html: Judge): Judge {
    return (node, walk): Node | null => {
        if (node.type !== AST_NODE_TYPES.ObjectExpression) return html(node, walk);
        // A spread may carry an `__html` this walk cannot see.
        if (node.properties.some((member) => member.type === AST_NODE_TYPES.SpreadElement)) return node;
        const markup = node.properties.find((member) => keyName(member) === '__html');
        return markup?.type === AST_NODE_TYPES.Property ? walk([markup.value]) : null;
    };
}

/** A property's key as written, `name` or `'name'`; null when it is computed or a spread. */
function keyName(member: TSESTree.Property | TSESTree.SpreadElement): string | null {
    if (member.type !== AST_NODE_TYPES.Property || member.computed) return null;
    if (member.key.type === AST_NODE_TYPES.Identifier) return member.key.name;
    return typeof member.key.value === 'string' ? member.key.value : null;
}

/** Whether `callee` names a sanitizer, as written or as a method on `this`. */
function isSanitizer(callee: Node, sanitizers: ReadonlySet<string>): boolean {
    const name = dottedName(unwrap(callee));
    if (name === null) return false;
    return sanitizers.has(name) || (name.startsWith('this.') && sanitizers.has(name.slice('this.'.length)));
}
