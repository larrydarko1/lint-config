/**
 * `angular-imports` — the Angular APIs the standard replaced, refused where they are imported.
 * A rule of its own, not `no-restricted-imports`: that rule's options are replaced, not
 * merged, by a later block, so a project's own bans would silently drop these, or these theirs.
 * `ngClass`, `ngStyle`, `*ngIf` and `*ngFor` are not here: angular-eslint's template rules refuse
 * them where they are used.
 */
import { AST_NODE_TYPES, type TSESLint } from '@typescript-eslint/utils';

type Ban = { names?: string[]; why: string };

const EVAL_ICU =
    "messageformat compiles every message with `new Function`, which the CSP's `script-src 'self'` refuses, so the app renders nothing. Messages go through the app's own Transloco transpiler on `intl-messageformat`, which interprets them.";

/** By module: the names it may not give, or every one when `names` is absent. */
const BANNED: Record<string, Ban[]> = {
    '@angular/core': [
        {
            names: ['Injectable'],
            why: 'A service is `@Service()`, or `@Service({ autoProvided: false })` for one listed in `providers`. `@Injectable()` is the older spelling, and it allows the constructor injection `inject()` replaces.',
        },
        {
            names: ['NgModule'],
            why: 'Components, directives and pipes are standalone: each lists what it uses in its own `imports`.',
        },
        {
            names: ['provideZoneChangeDetection'],
            why: 'The app is zoneless: Angular re-renders when a signal changes, not after every browser event.',
        },
    ],
    '@angular/forms': [
        {
            why: 'Forms are Signal Forms, from `@angular/forms/signals`. Reactive forms report changes through Observables, outside the signals everything else reads, and template-driven forms keep their state in the template, where no test or type reaches it.',
        },
    ],
    '@angular/common/http/testing': [
        {
            why: "Tests answer HTTP with MSW, at the network, so they also run the real interceptors. `HttpTestingController` answers inside Angular's `HttpClient` and skips them.",
        },
    ],
    'zone.js': [
        { why: 'The app is zoneless: Angular re-renders when a signal changes, not after every browser event.' },
    ],
    '@jsverse/transloco-messageformat': [{ why: EVAL_ICU }],
    '@messageformat/core': [{ why: EVAL_ICU }],
};

const angularImports: TSESLint.RuleModule<'banned'> = {
    meta: {
        defaultOptions: [],
        type: 'problem',
        docs: {
            description:
                'No Angular API the standard replaced: `@Injectable`, `NgModule`, zone.js, `@angular/forms`, `HttpTestingController`, messageformat.',
        },
        schema: [],
        messages: { banned: '`{{name}}` from `{{module}}`: {{why}}' },
    },
    create(context): TSESLint.RuleListener {
        return {
            ImportDeclaration(node): void {
                const module = node.source.value;
                for (const { names, why } of BANNED[module] ?? []) {
                    if (names === undefined) {
                        context.report({ node, messageId: 'banned', data: { name: 'import', module, why } });
                        continue;
                    }
                    for (const specifier of node.specifiers) {
                        if (specifier.type !== AST_NODE_TYPES.ImportSpecifier) continue;
                        const { imported } = specifier;
                        const name = imported.type === AST_NODE_TYPES.Identifier ? imported.name : imported.value;
                        if (names.includes(name)) {
                            context.report({ node: specifier, messageId: 'banned', data: { name, module, why } });
                        }
                    }
                }
            },
        };
    },
};

export const angularImportRules = { 'angular-imports': angularImports };
