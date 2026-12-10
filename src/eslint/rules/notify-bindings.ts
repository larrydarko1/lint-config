/**
 * What a name in the app is bound to: `notify` from the notification module (in Angular, the
 * `Notifications` service it injects), the i18n library's `t` (Transloco's `translate`).
 * Resolved through scope, so a local function of the same name is not one.
 */
import { AST_NODE_TYPES, ASTUtils, TSESLint, type TSESTree } from '@typescript-eslint/utils';

export type Node = TSESTree.Node;
type Variable = TSESLint.Scope.Variable;
type AnyContext = Readonly<TSESLint.RuleContext<string, readonly unknown[]>>;

/** Any module of that name, wherever it sits: the one a wrong-folder copy is reported against. */
export const NOTIFICATIONS_MODULE = /(?:^|\/)useNotifications$/;

/** Angular's: `Notifications`, the service in `shared/ui/notifications.ts`. */
export const ANGULAR_NOTIFICATIONS_MODULE = /(?:^|\/)notifications$/;
const ANGULAR_NOTIFICATIONS = 'Notifications';

const { DefinitionType } = TSESLint.Scope;

export function resolve(context: AnyContext, identifier: TSESTree.Identifier): Variable | null {
    return ASTUtils.findVariable(context.sourceCode.getScope(identifier), identifier);
}

/**
 * `notify`, bound by an import of the notification module, wherever that module sits. In
 * Angular, what `inject(Notifications)` gave: called in place, a `const`, or a field read
 * through `this` (`private readonly notify = inject(Notifications)`).
 */
export function isNotify(context: AnyContext, node: Node): boolean {
    if (isInjectedNotifications(context, node)) return true;
    if (node.type === AST_NODE_TYPES.MemberExpression) {
        const field = thisField(node);
        return field?.value != null && isInjectedNotifications(context, field.value);
    }
    if (node.type !== AST_NODE_TYPES.Identifier) return false;
    const def = resolve(context, node)?.defs[0];
    if (def?.node.type === AST_NODE_TYPES.VariableDeclarator && def.node.init !== null) {
        if (isInjectedNotifications(context, def.node.init)) return true;
    }
    if (def?.type !== DefinitionType.ImportBinding || def.node.type !== AST_NODE_TYPES.ImportSpecifier) return false;
    const name = importedName(def.node);
    return (
        name === 'notify' &&
        def.parent.type === AST_NODE_TYPES.ImportDeclaration &&
        NOTIFICATIONS_MODULE.test(def.parent.source.value)
    );
}

/**
 * A call of vue-i18n's or i18next's `t`, or Transloco's `translate`, under whatever local name:
 * destructured (`const { t } = useI18n()`, `{ t: translate } = i18n.global`), read off
 * (`const translate = i18n.global.t`), imported (`import { t } from '@/i18n'`), or called as a
 * member (`i18n.global.t(…)`, `this.transloco.translate(…)`). A function the file writes itself
 * is not one, whatever it is called.
 */
export function isTranslation(context: AnyContext, node: Node): boolean {
    if (node.type !== AST_NODE_TYPES.CallExpression) return false;
    const { callee } = node;
    if (callee.type === AST_NODE_TYPES.MemberExpression) return isTranslateKey(propertyName(callee));
    if (callee.type !== AST_NODE_TYPES.Identifier) return false;
    const def = resolve(context, callee)?.defs[0];
    if (def === undefined) return false;
    if (def.type === DefinitionType.ImportBinding) {
        return def.node.type === AST_NODE_TYPES.ImportSpecifier && isTranslateKey(importedName(def.node));
    }
    if (def.node.type !== AST_NODE_TYPES.VariableDeclarator) return false;
    const { id, init } = def.node;
    if (id.type === AST_NODE_TYPES.ObjectPattern) return isTranslateKey(destructuredKey(id, def.name));
    return init?.type === AST_NODE_TYPES.MemberExpression && isTranslateKey(propertyName(init));
}

/** The field `this.name` reads, declared in the class the read sits in; null for anything else. */
export function thisField(member: TSESTree.MemberExpression): TSESTree.PropertyDefinition | null {
    if (member.object.type !== AST_NODE_TYPES.ThisExpression) return null;
    const name = propertyName(member);
    if (name === null) return null;
    for (let node: Node | undefined = member.parent; node !== undefined; node = node.parent) {
        if (node.type !== AST_NODE_TYPES.ClassBody) continue;
        const field = node.body.find(
            (element): element is TSESTree.PropertyDefinition =>
                element.type === AST_NODE_TYPES.PropertyDefinition &&
                !element.computed &&
                element.key.type === AST_NODE_TYPES.Identifier &&
                element.key.name === name,
        );
        return field ?? null;
    }
    return null;
}

export function propertyName(member: TSESTree.MemberExpression): string | null {
    const { property } = member;
    if (!member.computed && property.type === AST_NODE_TYPES.Identifier) return property.name;
    if (property.type === AST_NODE_TYPES.Literal && typeof property.value === 'string') return property.value;
    return null;
}

/** `inject(Notifications)`, with `Notifications` imported from the notification module. */
function isInjectedNotifications(context: AnyContext, node: Node): boolean {
    if (node.type !== AST_NODE_TYPES.CallExpression || node.callee.type !== AST_NODE_TYPES.Identifier) return false;
    const [service] = node.arguments;
    if (node.callee.name !== 'inject' || service?.type !== AST_NODE_TYPES.Identifier) return false;
    const def = resolve(context, service)?.defs[0];
    if (def?.type !== DefinitionType.ImportBinding || def.node.type !== AST_NODE_TYPES.ImportSpecifier) return false;
    return (
        importedName(def.node) === ANGULAR_NOTIFICATIONS &&
        def.parent.type === AST_NODE_TYPES.ImportDeclaration &&
        ANGULAR_NOTIFICATIONS_MODULE.test(def.parent.source.value)
    );
}

const isTranslateKey = (name: string | null): boolean => name === 't' || name === 'translate';

const importedName = (specifier: TSESTree.ImportSpecifier): string =>
    specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value;

/** The key `local` was destructured from: `t` in `{ t: translate }`. */
function destructuredKey(pattern: TSESTree.ObjectPattern, local: Node): string | null {
    const property = pattern.properties.find(
        (p): p is TSESTree.ObjectPatternProperty => p.type === AST_NODE_TYPES.Property && p.value === local,
    );
    if (property === undefined || property.computed || property.key.type !== AST_NODE_TYPES.Identifier) return null;
    return property.key.name;
}
