/**
 * Icons live in one place: `components/icons/` (Angular's `shared/icons/`), one component per
 * icon, imported where it is drawn. Two rules hold both sides of that:
 * - `no-inline-svg` — outside that folder, an `<svg>` that draws a fixed picture is an
 *   icon in the wrong place. One drawn from data (a chart's bound `d`, a `v-for` of bars,
 *   a `<slot>`) is not an icon and stays.
 * - `icon-component` — inside it, a file is one `<svg>`, hidden from screen readers,
 *   with no fixed `id` to collide when it renders twice. An Angular icon is a component whose
 *   selector is an attribute on `<svg>`, so the rule reads its `@Component` and, apart, the
 *   inline template the processor hands it.
 * They read a Vue template, React's JSX, or an Angular component and template. Which files are
 * which is the config's business: `appStandards()` aims each rule.
 */
import { AST_NODE_TYPES, type TSESLint, type TSESTree } from '@typescript-eslint/utils';

import { isAngularTemplate } from './angular.ts';
import { importsAngular, ngIconComponent, ngIconTemplate, type NgIconMessage, ngNoInlineSvg } from './icons-angular.ts';

/** The few template nodes these rules read. vue-eslint-parser's own types are not a dependency here. */
type VIdentifier = { name: string };
type VLiteral = { value: string };
type VAttribute = { directive: false; key: VIdentifier; value: VLiteral | null };
type VDirective = { directive: true; key: { name: VIdentifier } };
type VStartTag = { attributes: (VAttribute | VDirective)[]; loc: TSESTree.SourceLocation };
type VNode = { type: string; loc: TSESTree.SourceLocation };
type VElement = VNode & {
    type: 'VElement';
    name: string;
    parent: VElement | VNode;
    startTag: VStartTag;
    children: (VElement | VNode)[];
};

type TemplateServices = {
    defineTemplateBodyVisitor(templateVisitor: Record<string, (node: VElement) => void>): TSESLint.RuleListener;
};

type Jsx = TSESTree.JSXElement | TSESTree.JSXFragment;

type IconMessage = 'oneSvg' | 'ariaHidden' | NgIconMessage;

/** What each message says to a Vue file and to a React one. */
const WORDING = {
    vue: { ext: 'vue', data: 'bound attributes, `v-for`, a `<slot>`', holder: 'a template holding' },
    jsx: { ext: 'tsx', data: 'a `{…}` value, a `.map()`, `children`', holder: 'a component returning' },
};

/** How Vue and React give one icon a unique `id` when a gradient or clip path needs one. */
const UNIQUE_ID = { bind: 'Bind one from `useId()`' };
/** Directives that only choose WHICH fixed drawing shows — they do not make it one drawn from data. */
const CHOOSING = new Set(['if', 'else', 'else-if', 'show']);

const noInlineSvg: TSESLint.RuleModule<'inlineIcon' | 'inlineIconAngular'> = {
    meta: {
        defaultOptions: [],
        type: 'suggestion',
        docs: { description: 'An `<svg>` drawing a fixed picture belongs in `components/icons/`.' },
        schema: [],
        messages: {
            inlineIcon:
                'This `<svg>` draws a fixed picture, so it is an icon: move it to `components/icons/IconName.{{ext}}` and use `<IconName />` here. One icon drawn inline in two places is how they drift apart. An SVG drawn from data ({{data}}) stays inline.',
            inlineIconAngular:
                "This `<svg>` draws a fixed picture, so it is an icon: move it to `shared/icons/icon-name.ts` as a component with `selector: 'svg[appIconName]'`, and write `<svg appIconName></svg>` here. One icon drawn inline in two places is how they drift apart. An SVG drawn from data (a bound attribute, an interpolation, `@for`, `<ng-content>`) stays inline.",
        },
    },
    create(context): TSESLint.RuleListener {
        const ng: unknown = context.sourceCode.parserServices;
        if (isAngularTemplate(ng)) return ngNoInlineSvg(context, ng);
        const services = templateServices(context);
        if (services === null) {
            return {
                JSXElement(svg): void {
                    if (jsxName(svg) !== 'svg' || jsxInsideSvg(context, svg) || jsxDrawnFromData(svg)) return;
                    context.report({ loc: svg.openingElement.loc, messageId: 'inlineIcon', data: WORDING.jsx });
                },
            };
        }
        return services.defineTemplateBodyVisitor({
            "VElement[name='svg']"(svg): void {
                if (insideSvg(svg) || drawnFromData(svg)) return;
                context.report({ loc: svg.startTag.loc, messageId: 'inlineIcon', data: WORDING.vue });
            },
        });
    },
};

const iconComponent: TSESLint.RuleModule<IconMessage> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: { description: 'An icon component is one `<svg>`, `aria-hidden`, with no fixed `id`.' },
        schema: [],
        messages: {
            oneSvg: 'An icon file is {{holder}} one `<svg>` and nothing else — anything around it belongs to whoever uses the icon.',
            ariaHidden:
                'An icon is decorative: give its `<svg>` `aria-hidden="true"`. Where an icon is the whole control, label the control (`<button aria-label="Close">`), not the drawing.',
            fixedId:
                'A fixed `id` repeats every time this icon renders twice on one page, and the second `url(#…)` points at the first. {{bind}} if a gradient or clip path needs it.',
            angularShape:
                'An icon file is one `@Component` with its drawing in an inline `template`: an icon is a few lines of markup and no logic, so a separate `.html` would only scatter it.',
            angularSelector:
                "An icon's selector is an attribute on `<svg>`, `svg[appIconName]`, so it adds no wrapper element and the caller's `class` lands on the `<svg>` itself.",
            hostAriaHidden:
                "An icon is decorative: give its `host` `'aria-hidden': 'true'`. Where an icon is the whole control, label the control (`<button aria-label=\"Close\">`), not the drawing.",
            svgPrefix:
                "An icon's template holds only what it draws, each element with the `svg:` prefix (`<svg:path>`). The `<svg>` is the host the caller writes, so the template is not inside one of its own, and without the prefix Angular creates an HTML element, which draws nothing.",
        },
    },
    create(context): TSESLint.RuleListener {
        const ng: unknown = context.sourceCode.parserServices;
        if (isAngularTemplate(ng)) return ngIconTemplate(context, ng);
        if (importsAngular(context.sourceCode.ast)) return ngIconComponent(context);
        const services = templateServices(context);
        if (services === null) return jsxIconComponent(context);
        return services.defineTemplateBodyVisitor({
            "VElement[name='template']"(template): void {
                if (template.parent.type !== 'VDocumentFragment') return;

                const roots = template.children.filter(isElement);
                const [svg] = roots;
                if (roots.length !== 1 || svg?.name !== 'svg') {
                    context.report({ loc: template.startTag.loc, messageId: 'oneSvg', data: WORDING.vue });
                    return;
                }

                if (staticAttribute(svg, 'aria-hidden')?.value?.value !== 'true') {
                    context.report({ loc: svg.startTag.loc, messageId: 'ariaHidden' });
                }

                const visit = (node: VElement): void => {
                    if (staticAttribute(node, 'id') !== undefined) {
                        context.report({ loc: node.startTag.loc, messageId: 'fixedId', data: UNIQUE_ID });
                    }
                    node.children.filter(isElement).forEach(visit);
                };
                visit(svg);
            },
        });
    },
};

export const iconRules = {
    'no-inline-svg': noInlineSvg,
    'icon-component': iconComponent,
};

/** vue-eslint-parser's hook, or null when the file is not an SFC it parsed. */
function templateServices(context: Readonly<TSESLint.RuleContext<string, []>>): TemplateServices | null {
    const services: unknown = context.sourceCode.parserServices;
    return hasTemplateVisitor(services) ? services : null;
}

/**
 * The React side of `icon-component`: the file's JSX is one `<svg>`, returned by its one
 * component, hidden from screen readers, with no fixed `id` inside it.
 */
function jsxIconComponent(context: Readonly<TSESLint.RuleContext<IconMessage, []>>): TSESLint.RuleListener {
    const roots: Jsx[] = [];
    const collect = (node: Jsx): void => {
        if (!context.sourceCode.getAncestors(node).some(isJsx)) roots.push(node);
    };
    return {
        'JSXElement': collect,
        'JSXFragment': collect,
        'Program:exit'(program): void {
            const [svg] = roots;
            if (roots.length !== 1 || svg?.type !== AST_NODE_TYPES.JSXElement || jsxName(svg) !== 'svg') {
                context.report({ loc: (roots[1] ?? svg ?? program).loc, messageId: 'oneSvg', data: WORDING.jsx });
                return;
            }
            if (fixedValue(jsxAttribute(svg, 'aria-hidden')) !== 'true') {
                context.report({ loc: svg.openingElement.loc, messageId: 'ariaHidden' });
            }
            const visit = (node: Jsx): void => {
                if (node.type === AST_NODE_TYPES.JSXElement && fixedValue(jsxAttribute(node, 'id')) !== undefined) {
                    context.report({ loc: node.openingElement.loc, messageId: 'fixedId', data: UNIQUE_ID });
                }
                jsxChildren(node).forEach(visit);
            };
            visit(svg);
        },
    };
}

const hasTemplateVisitor = (services: unknown): services is TemplateServices =>
    typeof services === 'object' &&
    services !== null &&
    'defineTemplateBodyVisitor' in services &&
    typeof services.defineTemplateBodyVisitor === 'function';

const isElement = (node: VElement | VNode): node is VElement => node.type === 'VElement';

const directives = (element: VElement): string[] =>
    element.startTag.attributes.flatMap((a) => (a.directive ? [a.key.name.name] : []));

const staticAttribute = (element: VElement, name: string): VAttribute | undefined =>
    element.startTag.attributes.find((a): a is VAttribute => !a.directive && a.key.name === name);

/**
 * Whether the picture comes from data: a binding, a loop, an interpolation, injected
 * markup or a `<slot>` anywhere inside it. The root's own `v-if`, `class` or `:class`
 * place the drawing; they do not draw it.
 */
function drawnFromData(svg: VElement): boolean {
    if (directives(svg).some((d) => d === 'html' || d === 'text')) return true;
    const visit = (node: VElement | VNode): boolean => {
        if (node.type === 'VExpressionContainer') return true;
        if (!isElement(node)) return false;
        if (node.name === 'slot') return true;
        if (node !== svg && directives(node).some((d) => !CHOOSING.has(d))) return true;
        return node.children.some(visit);
    };
    return visit(svg);
}

/** Only the outermost `<svg>` is judged; a nested one is part of its drawing. */
function insideSvg(element: VElement): boolean {
    for (let node = element.parent; isElement(node); node = node.parent) {
        if (node.name === 'svg') return true;
    }
    return false;
}

const isJsx = (node: TSESTree.Node): node is Jsx =>
    node.type === AST_NODE_TYPES.JSXElement || node.type === AST_NODE_TYPES.JSXFragment;

/** An element's tag, or null for a fragment or a member tag (`<Icons.Close>`). */
const jsxName = (node: Jsx): string | null =>
    node.type === AST_NODE_TYPES.JSXElement && node.openingElement.name.type === AST_NODE_TYPES.JSXIdentifier
        ? node.openingElement.name.name
        : null;

const jsxAttribute = (node: TSESTree.JSXElement, name: string): TSESTree.JSXAttribute | undefined =>
    node.openingElement.attributes.find(
        (a): a is TSESTree.JSXAttribute => a.type === AST_NODE_TYPES.JSXAttribute && a.name.name === name,
    );

/** The value an attribute always has (`"x"`, `{2}`, `{true}`, a template with no `${}`), or undefined when it is computed or absent. */
function fixedValue(attribute: TSESTree.JSXAttribute | undefined): string | undefined {
    if (attribute === undefined) return undefined;
    const { value } = attribute;
    if (value === null) return 'true';
    if (value.type === AST_NODE_TYPES.Literal) return String(value.value);
    if (value.type !== AST_NODE_TYPES.JSXExpressionContainer) return undefined;
    const { expression } = value;
    if (expression.type === AST_NODE_TYPES.Literal) return String(expression.value);
    if (expression.type === AST_NODE_TYPES.TemplateLiteral && expression.expressions.length === 0) {
        return expression.quasis[0]?.value.cooked ?? undefined;
    }
    return undefined;
}

/**
 * The elements a JSX node draws: its element children, and the JSX a `{cond && <x />}` or
 * `{cond ? <x /> : <y />}` chooses between. Choosing which fixed drawing shows does not
 * make it data, as `v-if` does not.
 */
const jsxChildren = (node: Jsx): Jsx[] =>
    node.children.flatMap((child) => {
        if (isJsx(child)) return [child];
        return child.type === AST_NODE_TYPES.JSXExpressionContainer ? chosen(child.expression) : [];
    });

/** The JSX an expression chooses between. */
function chosen(expression: TSESTree.Node): Jsx[] {
    if (isJsx(expression)) return [expression];
    if (expression.type === AST_NODE_TYPES.LogicalExpression) return chosen(expression.right);
    if (expression.type === AST_NODE_TYPES.ConditionalExpression) {
        return [...chosen(expression.consequent), ...chosen(expression.alternate)];
    }
    return [];
}

/**
 * Whether the picture comes from data, as `drawnFromData` decides for a template: a computed
 * attribute or a spread below the root, an expression child that is not a choice between
 * fixed drawings (`{label}`, `{bars.map(…)}`, `{children}`), or injected markup on the root.
 * The root's own `className`, `width={size}` or `{...props}` place the drawing; they do not draw it.
 */
function jsxDrawnFromData(svg: TSESTree.JSXElement): boolean {
    if (jsxAttribute(svg, 'dangerouslySetInnerHTML') !== undefined) return true;
    const visit = (node: Jsx): boolean => {
        if (node !== svg && node.type === AST_NODE_TYPES.JSXElement && node.openingElement.attributes.some(computed)) {
            return true;
        }
        const drawsData = node.children.some(
            (child) => child.type === AST_NODE_TYPES.JSXExpressionContainer && !choosesDrawing(child.expression),
        );
        return drawsData || jsxChildren(node).some(visit);
    };
    return visit(svg);
}

const computed = (attribute: TSESTree.JSXAttribute | TSESTree.JSXSpreadAttribute): boolean =>
    attribute.type === AST_NODE_TYPES.JSXSpreadAttribute ||
    (attribute.value !== null && fixedValue(attribute) === undefined);

/** A `{/* comment *\/}`, or a choice whose every branch is JSX, `null` or `false`. */
function choosesDrawing(expression: TSESTree.Node): boolean {
    if (expression.type === AST_NODE_TYPES.JSXEmptyExpression || isJsx(expression)) return true;
    if (expression.type === AST_NODE_TYPES.Literal) return expression.value === null || expression.value === false;
    if (expression.type === AST_NODE_TYPES.LogicalExpression) {
        return expression.operator === '&&' && choosesDrawing(expression.right);
    }
    if (expression.type === AST_NODE_TYPES.ConditionalExpression) {
        return choosesDrawing(expression.consequent) && choosesDrawing(expression.alternate);
    }
    return false;
}

/** Only the outermost `<svg>` is judged; a nested one is part of its drawing. */
const jsxInsideSvg = (context: Readonly<TSESLint.RuleContext<string, []>>, node: TSESTree.JSXElement): boolean =>
    context.sourceCode.getAncestors(node).some((a) => isJsx(a) && jsxName(a) === 'svg');
