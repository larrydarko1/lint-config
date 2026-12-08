/**
 * `larry({ frontend })`: the framework an app's frontend is built with. What is worth
 * testing is that a React app keeps every rule that is not Vue's own, gets none that are,
 * and that a value the family cannot take fails the config instead of linting as Vue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript-eslint';

import { larry } from '../src/eslint/index.ts';
import { apiStandards } from '../src/eslint/api/index.ts';
import { electronStandards } from '../src/eslint/electron/index.ts';
import { fullstackStandards } from '../src/eslint/fullstack/index.ts';
import { spaStandards } from '../src/eslint/spa/index.ts';
import { tauriStandards } from '../src/eslint/tauri/index.ts';
import { NAMING_CONVENTION, REACT_NAMING_CONVENTION } from '../src/eslint/rules/naming.ts';

const ROOT = '/tmp/lint-config-frontend-test';

const resolve = async (config, file) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    return eslint.calculateConfigForFile(`${ROOT}/${file}`);
};

/** Each app family as a React app, with a component and a component test where the family keeps them. */
const REACT_APPS = [
    ['electron', electronStandards, 'src/renderer/components/Card.tsx', 'tests/renderer/Card.test.tsx'],
    ['fullstack', fullstackStandards, 'frontend/src/components/Card.tsx', 'frontend/src/components/Card.test.tsx'],
    ['spa', spaStandards, 'src/components/Card.tsx', 'src/components/__tests__/Card.test.tsx'],
    ['tauri', tauriStandards, 'src/components/Card.tsx', 'tests/components/Card.test.tsx'],
];

const reactConfig = (preset, standards) => larry({ preset, rootDir: ROOT, frontend: 'react', standards: standards() });

test('a React app keeps the app rules, with the notification module among its hooks', async () => {
    for (const [preset, standards, component] of REACT_APPS) {
        const { rules } = await resolve(reactConfig(preset, standards), component);
        for (const rule of ['larry/no-native-dialog', 'larry/catch-reports', 'larry/notify-translated']) {
            assert.equal(rules[rule]?.[0], 2, `${preset} ${rule}`);
        }
        assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'hooks' }], preset);
    }
});

test('a React app gets no Vue or vue-i18n rule, in its code or its tests', async () => {
    for (const [preset, standards, component, componentTest] of REACT_APPS) {
        for (const file of [component, componentTest]) {
            const { rules } = await resolve(reactConfig(preset, standards), file);
            // Prettier's config switches the Vue formatting rules off by name; only a rule that is on counts.
            const vueRules = Object.entries(rules)
                .filter(([rule, [severity]]) => severity > 0 && /^(?:vue|@intlify\/vue-i18n|a11y)\//.test(rule))
                .map(([rule]) => rule);
            assert.deepEqual(vueRules, [], `${preset} ${file}`);
        }
    }
});

test('a Vue app is the default, and keeps its notification module among its composables', async () => {
    const config = larry({ preset: 'spa', rootDir: ROOT, standards: spaStandards() });
    const { rules } = await resolve(config, 'src/composables/useFeed.ts');
    assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'composables' }]);
    assert.equal(rules['vue/require-typed-ref']?.[0], 2);
    assert.equal((await resolve(config, 'src/App.vue')).rules['a11y/alt-text']?.[0], 2);
});

test('a frontend is refused where the family has none, or the framework is unknown', () => {
    assert.throws(
        () => larry({ preset: 'api', rootDir: ROOT, frontend: 'react', standards: apiStandards() }),
        /the 'api' preset has no frontend/,
    );
    assert.throws(() => larry({ preset: 'spa', rootDir: ROOT, frontend: 'svelte' }), /'vue' or 'react', not "svelte"/);
    assert.throws(() => larry({ preset: 'spa', rootDir: ROOT, frontend: 'react', vue: true }), /a React app has none/);
});

/** A route's lazy component and a mocked module's component: React's API names both. */
const COMPONENT_PROPERTIES = `
type Lazy = { Component: unknown; 'Content-Type': string };
export const mocked = { App: (): null => null };
`;

const namingProblems = (entry) =>
    new Linter({ configType: 'flat' })
        .verify(
            COMPONENT_PROPERTIES,
            {
                files: ['**/*.tsx'],
                languageOptions: { parser: ts.parser },
                plugins: { '@typescript-eslint': ts.plugin },
                rules: { '@typescript-eslint/naming-convention': entry },
            },
            'router.tsx',
        )
        .map((problem) => problem.message);

test('a React app may name a property that holds a component in PascalCase, and a Vue app may not', async () => {
    assert.deepEqual(namingProblems(REACT_NAMING_CONVENTION), []);
    assert.equal(namingProblems(NAMING_CONVENTION).length, 2);
    const naming = async (config) =>
        (await resolve(config, 'src/router.tsx')).rules['@typescript-eslint/naming-convention'].slice(1);
    assert.deepEqual(await naming(reactConfig('spa', spaStandards)), REACT_NAMING_CONVENTION.slice(1));
    assert.deepEqual(
        await naming(larry({ preset: 'spa', rootDir: ROOT, standards: spaStandards() })),
        NAMING_CONVENTION.slice(1),
    );
});
