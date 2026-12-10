/**
 * One way to tell the user something failed: `notify` from the app's one notification
 * module, rendered by one `NotificationCenter` that is always mounted. And every caught
 * failure goes somewhere the user or the caller will see it.
 * - `notify-usage` — `notify` and `useNotifications` come from `composables/ui/useNotifications`
 *   (`hooks/ui/` in React, with `folder: 'hooks'`; Angular's `Notifications` service from
 *   `shared/ui/notifications`, with `folder: 'shared'`), and `notify` has `error` and `dismiss`,
 *   nothing else. The center reads the queue, so in Angular its component may call the rest.
 * - `notify-translated` — `notify.error`'s message is a translation call. Switched on by the
 *   i18n block, so a single-language app is spared it.
 * - `notification-center` — `App.vue` mounts `<NotificationCenter>` once, outside every `v-if`,
 *   `v-show` and `v-for`, and nothing else mounts it. In Angular, `app.html` renders
 *   `<app-notification-center>` once, outside every `@if`, `@for`, `@switch`, `@defer` and
 *   `<ng-template>`. An app with nowhere to show a failure ends up logging it, which the user
 *   never sees.
 * - `catch-reports` — a `catch` shows the failure, passes it on, or says why it does neither:
 *   a comment inside an empty one, a disable comment above any other.
 */
import { AST_NODE_TYPES, type TSESLint, type TSESTree } from '@typescript-eslint/utils';
import type { AST, Rule } from 'eslint';

import { componentSelector, isAngularTemplate, isNgNode, type NgNode, type NgServices } from './angular.ts';
import { catchReports } from './catch-reports.ts';
import {
    ANGULAR_NOTIFICATIONS_MODULE,
    isNotify,
    isTranslation,
    NOTIFICATIONS_MODULE,
    propertyName,
} from './notify-bindings.ts';

/** The few template nodes `notification-center` reads. vue-eslint-parser's own types are not a dependency here. */
type VDirective = { directive: true; key: { name: { name: string } } };
type VAttribute = { directive: false };
type VNode = { type: string };
type VElement = VNode & {
    type: 'VElement';
    rawName: string;
    parent: VElement | VNode;
    startTag: { attributes: (VAttribute | VDirective)[]; loc: AST.SourceLocation };
};
type TemplateServices = {
    defineTemplateBodyVisitor(templateVisitor: Record<string, (node: VElement) => void>): Rule.RuleListener;
};

/**
 * Where it belongs, under whatever the app's `@/` points at (`@/renderer/` in Electron): Vue's
 * composables, React's hooks, Angular's `shared/ui/`. `module` is any module of that name.
 */
const NOTIFICATIONS_HOME = {
    composables: {
        module: NOTIFICATIONS_MODULE,
        home: /^@\/(?:[\w-]+\/)*composables\/ui\/useNotifications$/,
        path: '@/composables/ui/useNotifications',
    },
    hooks: {
        module: NOTIFICATIONS_MODULE,
        home: /^@\/(?:[\w-]+\/)*hooks\/ui\/useNotifications$/,
        path: '@/hooks/ui/useNotifications',
    },
    shared: {
        module: ANGULAR_NOTIFICATIONS_MODULE,
        home: /^@\/(?:[\w-]+\/)*shared\/ui\/notifications$/,
        path: '@/app/shared/ui/notifications',
    },
};
/** The selector of Angular's notification center, the one component that reads the queue. */
const ANGULAR_CENTER = 'app-notification-center';
const NOTIFY_METHODS = new Set(['error', 'dismiss']);
/** Directives that leave an element unmounted, or mounted more than once. */
const CONDITIONAL = new Set(['if', 'else-if', 'else', 'show', 'for']);

/** Template nodes that render what they hold only sometimes, or more than once. */
const NG_CONDITIONAL = new Set([
    'IfBlockBranch',
    'ForLoopBlock',
    'ForLoopBlockEmpty',
    'SwitchBlockCaseGroup',
    'DeferredBlock',
    'DeferredBlockPlaceholder',
    'DeferredBlockLoading',
    'DeferredBlockError',
    'Template',
]);

const notifyUsage: TSESLint.RuleModule<'home' | 'method', [{ folder?: keyof typeof NOTIFICATIONS_HOME }]> = {
    meta: {
        defaultOptions: [{}],
        type: 'problem',
        docs: {
            description: "`notify` comes from the app's one notification module and has `error` and `dismiss` only.",
        },
        schema: [
            {
                type: 'object',
                properties: { folder: { type: 'string', enum: Object.keys(NOTIFICATIONS_HOME) } },
                additionalProperties: false,
            },
        ],
        messages: {
            home: 'The notification module lives at `{{path}}`, in every project, so every failure reaches the one notification center. A notifications *feature* (an inbox) is named for what it is — `useInbox`, `inbox` — so the two never share a name.',
            method: '`notify` has `error` and `dismiss`, nothing else. A success the user can already see needs no notice: confirming what is on screen trains people to ignore the corner the errors appear in.',
        },
    },
    create(context): TSESLint.RuleListener {
        const { folder = 'composables' } = context.options[0];
        const { module, home, path } = NOTIFICATIONS_HOME[folder];
        return {
            ImportDeclaration(node): void {
                const source = node.source.value;
                if (module.test(source) && !home.test(source)) {
                    context.report({ node: node.source, messageId: 'home', data: { path } });
                }
            },
            MemberExpression(node): void {
                if (!isNotify(context, node.object) || inAngularCenter(node)) return;
                const name = propertyName(node);
                if (name === null || !NOTIFY_METHODS.has(name)) {
                    context.report({ node: node.property, messageId: 'method' });
                }
            },
        };
    },
};

const notifyTranslated: TSESLint.RuleModule<'translated'> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: { description: "`notify.error`'s message is translated where it is called." },
        schema: [],
        messages: {
            translated:
                "Translate the message where you call `notify.error`: `notify.error(t('errors.save_file_failed'))`. A string built elsewhere and passed in is one the locale files never see, so a missing translation ships in English.",
        },
    },
    create(context): TSESLint.RuleListener {
        return {
            CallExpression(node): void {
                const { callee } = node;
                if (callee.type !== AST_NODE_TYPES.MemberExpression || propertyName(callee) !== 'error') return;
                if (!isNotify(context, callee.object)) return;
                const [message] = node.arguments;
                if (message === undefined || !isTranslation(context, message)) {
                    context.report({ node: message ?? node, messageId: 'translated' });
                }
            },
        };
    },
};

const notificationCenter: Rule.RuleModule = {
    meta: {
        type: 'problem',
        docs: { description: '`<NotificationCenter>` is mounted once, in `App.vue`, outside every condition.' },
        schema: [],
        messages: {
            angularMissing:
                '`app.html` renders `<app-notification-center />`, at the root of its template. Without it a failure that has no place of its own on screen has nowhere to appear, so it ends up only in the log. The component and the `Notifications` service in `@/app/shared/ui/` are the two files it takes.',
            angularNotApp:
                '`<app-notification-center>` is rendered in `app.html` and nowhere else. A second one renders every notification twice; one inside a page disappears with the page.',
            angularTwice:
                '`<app-notification-center>` is rendered once. A second one renders every notification twice.',
            angularConditional:
                '`<app-notification-center>` sits outside every `@if`, `@for`, `@switch` and `@defer`, so a failure has somewhere to appear on every screen.',
            missing:
                '`App.vue` mounts `<NotificationCenter>`, at the root of its template. Without it a failure that has no place of its own on screen — a toolbar action, a folder that would not open — has nowhere to appear, so it ends up only in the log. The component and `notify` from `@/composables/ui/useNotifications` are the two files it takes.',
            notApp: '`<NotificationCenter>` is mounted in `App.vue` and nowhere else. A second one renders every notification twice; one inside a view disappears with the view.',
            twice: '`<NotificationCenter>` is mounted once. A second one renders every notification twice.',
            conditional:
                '`<NotificationCenter>` sits outside every `v-if`, `v-show` and `v-for`, so a failure has somewhere to appear on every screen, the welcome screen included.',
        },
    },
    create(context): Rule.RuleListener {
        const services: unknown = context.sourceCode.parserServices;
        if (isAngularTemplate(services)) return angularCenter(context, services);
        if (!hasTemplateVisitor(services)) return {};
        const inApp = /(?:^|[\\/])App\.vue$/.test(context.filename);
        let seen = 0;
        return services.defineTemplateBodyVisitor({
            'VElement'(element): void {
                if (element.rawName.replaceAll('-', '').toLowerCase() !== 'notificationcenter') return;
                seen += 1;
                const loc = element.startTag.loc;
                if (!inApp) context.report({ loc, messageId: 'notApp' });
                else if (seen > 1) context.report({ loc, messageId: 'twice' });
                else if (underCondition(element)) context.report({ loc, messageId: 'conditional' });
            },
            // The root `<template>` closes last, so by then every element in App.vue has been seen.
            'VElement:exit'(element): void {
                if (!inApp || seen > 0 || isElement(element.parent)) return;
                context.report({ loc: element.startTag.loc, messageId: 'missing' });
            },
        });
    },
};

export const notificationRules = {
    'notify-usage': notifyUsage,
    'notify-translated': notifyTranslated,
    'notification-center': notificationCenter,
    'catch-reports': catchReports,
};

const hasTemplateVisitor = (services: unknown): services is TemplateServices =>
    typeof services === 'object' &&
    services !== null &&
    'defineTemplateBodyVisitor' in services &&
    typeof services.defineTemplateBodyVisitor === 'function';

/** Whether the element, or anything it sits in, mounts only sometimes or more than once. */
function underCondition(element: VElement): boolean {
    for (let node: VElement | VNode = element; isElement(node); node = node.parent) {
        const conditional = node.startTag.attributes.some((a) => a.directive && CONDITIONAL.has(a.key.name.name));
        if (conditional) return true;
    }
    return false;
}

const isElement = (node: VElement | VNode): node is VElement => node.type === 'VElement';

/** Angular's side of `notification-center`, on each template: `app.html` renders it, once and always. */
function angularCenter(context: Rule.RuleContext, services: NgServices): Rule.RuleListener {
    const inApp = /(?:^|[\\/])app\.html$/.test(context.filename);
    let seen = 0;
    return {
        [`Element[name='${ANGULAR_CENTER}']`](node: Rule.Node): void {
            if (!isNgNode(node)) return;
            seen += 1;
            const loc = services.convertNodeSourceSpanToLoc(node.sourceSpan);
            if (!inApp) context.report({ loc, messageId: 'angularNotApp' });
            else if (seen > 1) context.report({ loc, messageId: 'angularTwice' });
            else if (underNgCondition(node)) context.report({ loc, messageId: 'angularConditional' });
        },
        'Program:exit'(): void {
            if (inApp && seen === 0) context.report({ loc: { line: 1, column: 0 }, messageId: 'angularMissing' });
        },
    };
}

function underNgCondition(node: NgNode): boolean {
    // ESLint gives the root a `null` parent, not an absent one.
    for (let current = node.parent; current !== undefined && current !== null; current = current.parent) {
        if (NG_CONDITIONAL.has(current.type)) return true;
    }
    return false;
}

/** Whether `node` sits in the class of Angular's notification center: `@Component({ selector: 'app-notification-center' })`. */
function inAngularCenter(node: TSESTree.Node): boolean {
    // ESLint gives the Program a null parent, which TSESTree's types leave out.
    for (let current: TSESTree.Node | undefined = node.parent; current != null; current = current.parent) {
        if (current.type !== AST_NODE_TYPES.ClassDeclaration) continue;
        return current.decorators.some((decorator) => componentSelector(decorator) === ANGULAR_CENTER);
    }
    return false;
}
