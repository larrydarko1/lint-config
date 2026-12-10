/**
 * The Angular half of the icon rules in ./icons.ts: an `<svg>` in a template, and an icon
 * component, whose selector is an attribute on `<svg>`, read from its `@Component` and,
 * apart, from the inline template the processor hands the rule.
 */
import { AST_NODE_TYPES, type TSESLint, type TSESTree } from '@typescript-eslint/utils';

import {
    componentMetadata,
    fixedString,
    isNgElement,
    type NgElement,
    type NgNode,
    type NgServices,
    ngChildren,
    objectProperty,
} from './angular.ts';

/** The messages `icon-component` gives an Angular icon; ./icons.ts words them. */
export type NgIconMessage = 'fixedId' | 'angularShape' | 'angularSelector' | 'hostAriaHidden' | 'svgPrefix';

/** How an Angular icon gives each instance a unique `id` when a gradient or clip path needs one. */
const NG_UNIQUE_ID = { bind: 'Bind one per instance with `[attr.id]`' };

/** `svg[appIconSearch]`: the attribute selector the Angular standard gives every icon. */
const ICON_SELECTOR = /^svg\[appIcon[A-Z][A-Za-z0-9]*\]$/;

/** Template nodes that draw from data: an interpolation, a loop, projected content, a structural `<ng-template>`, a `@let`. */
const NG_DATA = new Set(['BoundText', 'ForLoopBlock', 'Content', 'Template', 'LetDeclaration']);

/** Bindings on the root `<svg>` that put markup inside it, as `v-html` does. */
const NG_INJECTED = new Set(['innerHTML', 'textContent', 'innerText']);

/**
 * The Angular side of `no-inline-svg`, on a template: the outermost `<svg>` that draws a fixed
 * picture. Its own bindings (`[class.active]`, `[attr.width]`) place it; they do not draw it.
 */
export function ngNoInlineSvg(
    context: Readonly<TSESLint.RuleContext<'inlineIcon' | 'inlineIconAngular', []>>,
    services: NgServices,
): TSESLint.RuleListener {
    return {
        Element(node: object): void {
            if (!isNgElement(node) || node.name !== ':svg:svg' || !ngDraws(node)) return;
            if (ngInsideSvg(node) || ngDrawnFromData(node)) return;
            context.report({ loc: ngLoc(services, node), messageId: 'inlineIconAngular' });
        },
    };
}

/** The template half of an Angular icon: `svg:` elements only, none a second `<svg>`, no fixed `id`. */
export function ngIconTemplate(
    context: Readonly<TSESLint.RuleContext<NgIconMessage, []>>,
    services: NgServices,
): TSESLint.RuleListener {
    return {
        Element(node: object): void {
            if (!isNgElement(node)) return;
            if (!node.name.startsWith(':svg:') || node.name === ':svg:svg') {
                context.report({ loc: ngLoc(services, node), messageId: 'svgPrefix' });
            }
            const id = node.attributes.find((attribute) => attribute.name === 'id');
            if (id !== undefined) {
                context.report({
                    loc: services.convertNodeSourceSpanToLoc(id.sourceSpan),
                    messageId: 'fixedId',
                    data: NG_UNIQUE_ID,
                });
            }
        },
    };
}

/**
 * The component half of an Angular icon: one `@Component` per file, an attribute selector on
 * `<svg>`, the drawing in an inline `template`, and a `host` that hides it from screen readers
 * and sets no fixed `id`.
 */
export function ngIconComponent(context: Readonly<TSESLint.RuleContext<NgIconMessage, []>>): TSESLint.RuleListener {
    const components: { decorator: TSESTree.Decorator; metadata: TSESTree.ObjectExpression }[] = [];
    return {
        'ClassDeclaration'(node): void {
            for (const decorator of node.decorators) {
                const metadata = componentMetadata(decorator);
                if (metadata !== null) components.push({ decorator, metadata });
            }
        },
        'Program:exit'(program): void {
            const [component, extra] = components;
            if (component === undefined || extra !== undefined) {
                context.report({ loc: (extra?.decorator ?? program).loc, messageId: 'angularShape' });
                return;
            }
            const { decorator, metadata } = component;
            const selector = objectProperty(metadata, 'selector');
            if (!ICON_SELECTOR.test(fixedString(selector) ?? '')) {
                context.report({ loc: (selector ?? decorator).loc, messageId: 'angularSelector' });
            }
            const templateUrl = objectProperty(metadata, 'templateUrl');
            if (templateUrl !== undefined || objectProperty(metadata, 'template') === undefined) {
                context.report({ loc: (templateUrl ?? decorator).loc, messageId: 'angularShape' });
            }
            const host = objectProperty(metadata, 'host');
            const hostObject =
                host?.type === AST_NODE_TYPES.Property && host.value.type === AST_NODE_TYPES.ObjectExpression
                    ? host.value
                    : null;
            if (hostObject === null || fixedString(objectProperty(hostObject, 'aria-hidden')) !== 'true') {
                context.report({ loc: (host ?? decorator).loc, messageId: 'hostAriaHidden' });
            }
            const id = hostObject === null ? undefined : objectProperty(hostObject, 'id');
            if (id !== undefined) context.report({ loc: id.loc, messageId: 'fixedId', data: NG_UNIQUE_ID });
        },
    };
}

/** Whether a file imports from `@angular/core`, which makes it a component the JSX reading would find empty. */
export const importsAngular = (program: TSESTree.Program): boolean =>
    program.body.some(
        (statement) =>
            statement.type === AST_NODE_TYPES.ImportDeclaration && statement.source.value === '@angular/core',
    );

/** Whether an `<svg>` holds a drawing: `<svg appIconSearch></svg>` is an icon in use, empty until its component fills it. */
const ngDraws = (svg: NgElement): boolean => ngChildren(svg).some((child) => child.type !== 'Text');

/** Whether the picture comes from data, as `drawnFromData` decides for a Vue template. `@if` and `@switch` only choose which fixed drawing shows. */
function ngDrawnFromData(svg: NgElement): boolean {
    if (svg.inputs.some((input) => NG_INJECTED.has(input.name))) return true;
    const visit = (node: NgNode): boolean => {
        if (NG_DATA.has(node.type)) return true;
        if (node !== svg && isNgElement(node) && node.inputs.length > 0) return true;
        return ngChildren(node).some(visit);
    };
    return visit(svg);
}

/** Only the outermost `<svg>` is judged; a nested one is part of its drawing. */
function ngInsideSvg(element: NgElement): boolean {
    for (let node = element.parent; node !== undefined && node !== null; node = node.parent) {
        if (node.name === ':svg:svg') return true;
    }
    return false;
}

/** Where a template node starts: an element's opening tag, or the node itself. */
const ngLoc = (services: NgServices, node: NgNode): TSESTree.SourceLocation =>
    services.convertNodeSourceSpanToLoc(node.startSourceSpan ?? node.sourceSpan);
