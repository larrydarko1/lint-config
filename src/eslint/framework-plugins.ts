/**
 * The framework's own ESLint plugins, on the code that runs in the browser. Vue's parses
 * `.vue` files. React's are two: the React team's `eslint-plugin-react-hooks`, which runs
 * the React Compiler's checks (the rules of hooks, effect dependencies, purity, no ref read
 * during render), and `@eslint-react`'s strict, type-checked set for the rest (keys, unused
 * props, `rel` on `target="_blank"`, a `type` on every button). `@eslint-react` has its own
 * copy of the hooks rules, which is switched off so each problem is reported once.
 */
import eslintReact from '@eslint-react/eslint-plugin';
import type { Linter } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import vuePlugin from 'eslint-plugin-vue';
import ts from 'typescript-eslint';

import type { Frontend } from './frontend.ts';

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
 * @param framework What larry.config.ts names, null for a project with none.
 * @param vue Whether `.vue` files are parsed.
 * @param browser The code that runs in a browser, where React's rules apply.
 */
export const frameworkPlugins = (framework: Frontend | null, vue: boolean, browser: string[]): Linter.Config[] => [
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
];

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
