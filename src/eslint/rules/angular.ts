/**
 * What the larry rules read of an Angular app: a `@Component`'s metadata, and the few parts of
 * angular-eslint's template AST. Its parser's own types are not a dependency here, so a
 * template node is checked for what it holds before it is read.
 */
import { AST_NODE_TYPES, type TSESTree } from '@typescript-eslint/utils';
import type { AST } from 'eslint';

export type NgNode = {
    type: string;
    name?: string;
    /** `null` on the root: ESLint sets it so. */
    parent?: NgNode | null;
    sourceSpan: unknown;
    startSourceSpan?: unknown;
};

/** An element: its tag (`:svg:path` for one in the SVG namespace), what it holds, and its static and bound attributes. */
export type NgElement = NgNode & {
    type: 'Element';
    name: string;
    children: NgNode[];
    attributes: { name: string; value: string; sourceSpan: unknown }[];
    inputs: { name: string }[];
};

export type NgServices = { convertNodeSourceSpanToLoc(span: unknown): AST.SourceLocation };

/** angular-eslint's template parser, which turns a template's source spans into ESLint locations. */
export const isAngularTemplate = (services: unknown): services is NgServices =>
    typeof services === 'object' &&
    services !== null &&
    'convertNodeSourceSpanToLoc' in services &&
    typeof services.convertNodeSourceSpanToLoc === 'function';

export const isNgNode = (node: object): node is NgNode => 'sourceSpan' in node && 'type' in node;

export const isNgElement = (node: object): node is NgElement =>
    isNgNode(node) && node.type === 'Element' && 'children' in node && 'attributes' in node && 'inputs' in node;

/** The nodes a template node renders: an element's children, each branch of a block (a `@switch`'s case groups), a loop's body and its `@empty`. */
export function ngChildren(node: NgNode): NgNode[] {
    const held: unknown[] = [];
    for (const key of ['children', 'branches', 'groups', 'empty', 'placeholder', 'loading', 'error']) {
        const value: unknown = Reflect.get(node, key);
        if (Array.isArray(value)) held.push(...(value as unknown[]));
        else if (value !== null && value !== undefined) held.push(value);
    }
    return held.filter((child): child is NgNode => typeof child === 'object' && child !== null && isNgNode(child));
}

/** The object a `@Component({…})` decorator is given, or null for any other decorator. */
export function componentMetadata(decorator: TSESTree.Decorator): TSESTree.ObjectExpression | null {
    const call = decorator.expression;
    if (call.type !== AST_NODE_TYPES.CallExpression || call.callee.type !== AST_NODE_TYPES.Identifier) return null;
    const [metadata] = call.arguments;
    return call.callee.name === 'Component' && metadata?.type === AST_NODE_TYPES.ObjectExpression ? metadata : null;
}

/** A property of an object literal by its written name: `selector`, or a quoted `'aria-hidden'`. */
export function objectProperty(
    object: TSESTree.ObjectExpression,
    name: string,
): TSESTree.ObjectLiteralElement | undefined {
    return object.properties.find(
        (property) =>
            property.type === AST_NODE_TYPES.Property &&
            !property.computed &&
            ((property.key.type === AST_NODE_TYPES.Identifier && property.key.name === name) ||
                (property.key.type === AST_NODE_TYPES.Literal && property.key.value === name)),
    );
}

/** The string a property always holds, or null when it is computed or not a string. */
export const fixedString = (property: TSESTree.ObjectLiteralElement | undefined): string | null =>
    property?.type === AST_NODE_TYPES.Property &&
    property.value.type === AST_NODE_TYPES.Literal &&
    typeof property.value.value === 'string'
        ? property.value.value
        : null;

/** A component's `selector`, or null when the decorator is no `@Component` or the selector is computed. */
export function componentSelector(decorator: TSESTree.Decorator): string | null {
    const metadata = componentMetadata(decorator);
    return metadata === null ? null : fixedString(objectProperty(metadata, 'selector'));
}
