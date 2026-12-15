/**
 * The framework's own ESLint plugins, on the code that runs in the browser. Vue's parses
 * `.vue` files. React's are two: the React team's `eslint-plugin-react-hooks`, which runs
 * the React Compiler's checks (the rules of hooks, effect dependencies, purity, no ref read
 * during render), and `@eslint-react`'s strict, type-checked set for the rest (keys, unused
 * props, `rel` on `target="_blank"`, a `type` on every button). `@eslint-react` has its own
 * copy of the hooks rules, which is switched off so each problem is reported once.
 * Angular's are angular-eslint's: its recommended set and the rules the Angular standard
 * names on the TypeScript, and its template parser on the `.html` templates and the inline
 * `template` strings, held to its recommended and accessibility sets.
 */
import angular from '@angular-eslint/eslint-plugin';
import angularTemplate from '@angular-eslint/eslint-plugin-template';
import angularTemplateParser from '@angular-eslint/template-parser';
import eslintReact from '@eslint-react/eslint-plugin';
import type { ESLint, Linter } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import vuePlugin from 'eslint-plugin-vue';
import ts from 'typescript-eslint';

import type { Frontend, Styling } from './frontend.ts';

/**
 * Rules the presets turn on that these standards turn off, each with its reason. A
 * React app is held to the rest, as errors.
 */
const REACT_RULES_OFF: Record<string, string> = {
    '@eslint-react/dom-no-dangerously-set-innerhtml':
        '`larry/no-unsanitized-html` decides: markup the project wrote or a sanitizer’s output passes.',
    '@eslint-react/no-unstable-context-value':
        'The React Compiler memoizes the value, and its fix is the hand-written `useMemo` the standards leave to the compiler.',
};

/**
 * angular-eslint's recommended set, and what the Angular standard adds: signal inputs and
 * outputs (`model()` for two-way binding), `readonly` outputs, the `host` object, `@Service()`,
 * emulated encapsulation, `./` template paths, `computed` returning a value, and
 * `takeUntilDestroyed` given its `DestroyRef` outside an injection context.
 */
const ANGULAR_RULES: Linter.RulesRecord = {
    '@angular-eslint/contextual-lifecycle': 'error',
    '@angular-eslint/no-empty-lifecycle-method': 'error',
    '@angular-eslint/no-input-rename': 'error',
    '@angular-eslint/no-inputs-metadata-property': 'error',
    '@angular-eslint/no-output-native': 'error',
    '@angular-eslint/no-output-on-prefix': 'error',
    '@angular-eslint/no-output-rename': 'error',
    '@angular-eslint/no-outputs-metadata-property': 'error',
    '@angular-eslint/prefer-inject': 'error',
    '@angular-eslint/prefer-on-push-component-change-detection': 'error',
    '@angular-eslint/prefer-standalone': 'error',
    '@angular-eslint/use-pipe-transform-interface': 'error',
    '@angular-eslint/use-lifecycle-interface': 'error',
    '@angular-eslint/prefer-signals': 'error',
    '@angular-eslint/prefer-signal-model': 'error',
    '@angular-eslint/prefer-output-emitter-ref': 'error',
    '@angular-eslint/prefer-output-readonly': 'error',
    '@angular-eslint/prefer-host-metadata-property': 'error',
    '@angular-eslint/prefer-service-decorator': 'error',
    '@angular-eslint/use-component-view-encapsulation': 'error',
    '@angular-eslint/relative-url-prefix': 'error',
    '@angular-eslint/computed-must-return': 'error',
    '@angular-eslint/no-implicit-take-until-destroyed': 'error',
    '@angular-eslint/no-queries-metadata-property': 'error',
    '@angular-eslint/no-duplicates-in-metadata-arrays': 'error',
    '@angular-eslint/no-lifecycle-call': 'error',
    '@angular-eslint/no-async-lifecycle-method': 'error',
    // A component with nothing but its decorator is the norm: an icon, a page that only shows a template.
    '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
};

/**
 * Under Tailwind a component has no styles: the `tailwind-standards` gate refuses a stylesheet
 * beside one, and this its inline `styles`. The rule also counts template and animation lines,
 * which no standard caps, so only `styles` is limited.
 */
const TAILWIND_ANGULAR_RULES: Linter.RulesRecord = {
    '@angular-eslint/component-max-inline-declarations': [
        'error',
        { styles: 0, template: Number.MAX_SAFE_INTEGER, animations: Number.MAX_SAFE_INTEGER },
    ],
};

/**
 * angular-eslint's recommended and accessibility template sets, the accessibility half being
 * what `a11y/` holds a Vue template to; then built-in control flow, `[class.x]`/`[style.x]`
 * over `ngClass`/`ngStyle`, a `type` on every button and no `$any`.
 */
const ANGULAR_TEMPLATE_RULES: Linter.RulesRecord = {
    '@angular-eslint/template/banana-in-box': 'error',
    '@angular-eslint/template/eqeqeq': 'error',
    '@angular-eslint/template/no-negated-async': 'error',
    '@angular-eslint/template/prefer-control-flow': 'error',
    '@angular-eslint/template/alt-text': 'error',
    '@angular-eslint/template/click-events-have-key-events': 'error',
    '@angular-eslint/template/elements-content': 'error',
    '@angular-eslint/template/interactive-supports-focus': 'error',
    '@angular-eslint/template/label-has-associated-control': 'error',
    '@angular-eslint/template/mouse-events-have-key-events': 'error',
    '@angular-eslint/template/no-autofocus': 'error',
    '@angular-eslint/template/no-distracting-elements': 'error',
    '@angular-eslint/template/role-has-required-aria': 'error',
    '@angular-eslint/template/table-scope': 'error',
    '@angular-eslint/template/valid-aria': 'error',
    '@angular-eslint/template/no-positive-tabindex': 'error',
    '@angular-eslint/template/prefer-class-binding': 'error',
    '@angular-eslint/template/prefer-style-binding': 'error',
    '@angular-eslint/template/button-has-type': 'error',
    '@angular-eslint/template/no-any': 'error',
    '@angular-eslint/template/no-duplicate-attributes': 'error',
    '@angular-eslint/template/no-empty-control-flow': 'error',
};

// angular-eslint types its rules and processor with typescript-eslint's types, which ESLint's own do not accept. ESLint runs the same objects either way.
/* eslint-disable @typescript-eslint/no-unsafe-type-assertion -- as above */
const angularPlugin = angular as unknown as ESLint.Plugin;
const templatePlugin = angularTemplate as unknown as ESLint.Plugin;
const inlineTemplates = angularTemplate.processors['extract-inline-html'] as unknown as Linter.Processor;
/* eslint-enable @typescript-eslint/no-unsafe-type-assertion -- the casts end here */

/**
 * @param framework What larry.config.ts names, null for a project with none.
 * @param vue Whether `.vue` files are parsed.
 * @param browser The code that runs in a browser, where React's and Angular's rules apply.
 */
export const frameworkPlugins = (
    framework: Frontend | null,
    vue: boolean,
    browser: string[],
    styling: Styling | null,
): Linter.Config[] => [
    ...(vue
        ? [
              ...(vuePlugin.configs['flat/recommended'] as Linter.Config[]),
              {
                  files: ['**/*.vue'],
                  languageOptions: { parserOptions: { parser: ts.parser as Linter.Parser } },
              } satisfies Linter.Config,
          ]
        : []),
    ...(framework === 'react' ? reactPlugins(browser) : []),
    ...(framework === 'angular' ? angularPlugins(browser, styling) : []),
];

/** The templates beside the browser code: `x.html`, and the inline ones the processor extracts as `x.ts/…html`. */
export const angularTemplates = (browser: string[]): string[] => withExtension(browser, 'html');

/** A browser glob's files of another kind: `src/**\/*.{ts,vue}` as `src/**\/*.html`. */
const withExtension = (globs: string[], extension: string): string[] => [
    ...new Set(globs.map((glob) => glob.replace(/\.(?:\{[^}]*\}|[\w]+)$/, `.${extension}`))),
];

function angularPlugins(browser: string[], styling: Styling | null): Linter.Config[] {
    if (browser.length === 0) {
        throw new Error(
            "frontend: 'angular' holds the code that runs in the browser to Angular's rules, and larry({ paths }) names none: list it in `paths.browser`.",
        );
    }
    const code = withExtension(browser, 'ts');
    return [
        {
            files: code,
            plugins: { '@angular-eslint': angularPlugin },
            rules: {
                ...ANGULAR_RULES,
                'larry/angular-imports': 'error',
                ...(styling === 'tailwind' ? TAILWIND_ANGULAR_RULES : {}),
            },
        },
        // A component's inline `template` is linted as the `.html` file it would otherwise be.
        { files: code, processor: inlineTemplates },
        // index.html is the page the app boots in, not a template: the html-standards gate reads it.
        // Ignored for every block, so no rule aimed at the templates parses it as JavaScript.
        // `.angular/` is the CLI's cache, where `ng serve` keeps the dependencies it bundled.
        { ignores: ['**/index.html', '**/.angular/'] },
        {
            files: angularTemplates(browser),
            languageOptions: { parser: angularTemplateParser },
            plugins: { '@angular-eslint/template': templatePlugin },
            rules: ANGULAR_TEMPLATE_RULES,
        },
    ];
}

function reactPlugins(files: string[]): Linter.Config[] {
    // Only a base project can get here with none, and ESLint refuses an empty `files`.
    if (files.length === 0) {
        throw new Error(
            "frontend: 'react' holds the code that runs in the browser to React's rules, and larry({ paths }) names none: list it in `paths.browser`.",
        );
    }
    const hooks = reactHooks.configs.flat.recommended;
    const strict = eslintReact.configs['strict-type-checked'];
    const sharedWithHooks = Object.fromEntries(
        Object.keys(hooks.rules)
            .map((rule) => rule.replace(/^react-hooks\//, '@eslint-react/'))
            .filter((rule) => strict.rules !== undefined && Object.hasOwn(strict.rules, rule))
            .map((rule) => [rule, 'off'] as const),
    );
    const off = Object.fromEntries(Object.keys(REACT_RULES_OFF).map((rule) => [rule, 'off'] as const));
    return [
        { ...strict, files, rules: { ...asErrors(strict.rules), ...sharedWithHooks, ...off } },
        { files, plugins: hooks.plugins, rules: asErrors(hooks.rules) },
    ];
}

/** The presets mark some rules `warn`, which fails nothing; every rule left on is an error. */
const asErrors = (rules: Partial<Linter.RulesRecord> | undefined): Linter.RulesRecord =>
    Object.fromEntries(
        Object.entries(rules ?? {}).map(([rule, entry]) => {
            const [level, ...options] = Array.isArray(entry) ? entry : [entry];
            return [rule, level === 'off' || level === 0 ? 'off' : ['error', ...options]];
        }),
    );
