/**
 * `frontend` in larry.config.ts, as `larry()` reads it: the framework an app's frontend is
 * built with. What is worth testing is that a React app keeps every rule that is not Vue's
 * own, gets none that are, and that a value the family cannot take, or one ESLint cannot
 * read without running the file, fails the config instead of linting as Vue.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A project root whose larry.config.ts holds `config`, the file's whole text. */
const rootWith = (config) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-frontend-'));
    roots.push(root);
    writeFileSync(path.join(root, 'larry.config.ts'), config);
    return root;
};

const REACT_ROOT = rootWith("export default { frontend: 'react' };\n");

const resolve = async (config, file, root = ROOT) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    return eslint.calculateConfigForFile(`${root}/${file}`);
};

/** Each app family as a React app, with a component and a component test where the family keeps them. */
const REACT_APPS = [
    ['electron', electronStandards, 'src/renderer/components/Card.tsx', 'tests/renderer/Card.test.tsx'],
    ['fullstack', fullstackStandards, 'frontend/src/components/Card.tsx', 'frontend/src/components/Card.test.tsx'],
    ['spa', spaStandards, 'src/components/Card.tsx', 'src/components/__tests__/Card.test.tsx'],
    ['tauri', tauriStandards, 'src/components/Card.tsx', 'tests/components/Card.test.tsx'],
];

const reactConfig = (preset, standards) => larry({ preset, rootDir: REACT_ROOT, standards: standards() });
const resolveReact = (config, file) => resolve(config, file, REACT_ROOT);

test('a React app keeps the app rules, with the notification module among its hooks', async () => {
    for (const [preset, standards, component] of REACT_APPS) {
        const { rules } = await resolveReact(reactConfig(preset, standards), component);
        for (const rule of ['larry/no-native-dialog', 'larry/catch-reports', 'larry/notify-translated']) {
            assert.equal(rules[rule]?.[0], 2, `${preset} ${rule}`);
        }
        assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'hooks' }], preset);
    }
});

test('a React app gets no Vue or vue-i18n rule, in its code or its tests', async () => {
    for (const [preset, standards, component, componentTest] of REACT_APPS) {
        for (const file of [component, componentTest]) {
            const { rules } = await resolveReact(reactConfig(preset, standards), file);
            // Prettier's config switches the Vue formatting rules off by name; only a rule that is on counts.
            const vueRules = Object.entries(rules)
                .filter(([rule, [severity]]) => severity > 0 && /^(?:vue|@intlify\/vue-i18n|a11y)\//.test(rule))
                .map(([rule]) => rule);
            assert.deepEqual(vueRules, [], `${preset} ${file}`);
        }
    }
});

test('a React app gets the hooks and React rules in its browser code, every one an error', async () => {
    for (const [preset, standards, component] of REACT_APPS) {
        const { rules } = await resolveReact(reactConfig(preset, standards), component);
        const react = Object.entries(rules).filter(([rule]) => /^(?:react-hooks|@eslint-react)\//.test(rule));
        for (const rule of [
            'react-hooks/rules-of-hooks',
            'react-hooks/exhaustive-deps',
            'react-hooks/refs',
            '@eslint-react/no-missing-key',
            '@eslint-react/no-array-index-key',
            '@eslint-react/no-unused-props',
            '@eslint-react/dom-no-unsafe-target-blank',
        ]) {
            assert.equal(rules[rule]?.[0], 2, `${preset} ${rule}`);
        }
        assert.deepEqual(
            react.filter(([, [severity]]) => severity === 1),
            [],
            `${preset}: a warning fails nothing`,
        );
        // Each in the other plugin, or in larry/no-unsanitized-html.
        for (const rule of ['rules-of-hooks', 'exhaustive-deps', 'purity', 'dom-no-dangerously-set-innerhtml']) {
            assert.equal(rules[`@eslint-react/${rule}`]?.[0], 0, `${preset} @eslint-react/${rule}`);
        }
    }
    const vue = await resolve(larry({ preset: 'spa', rootDir: ROOT, standards: spaStandards() }), 'src/App.vue');
    assert.deepEqual(
        Object.keys(vue.rules).filter((rule) => /^(?:react-hooks|@eslint-react)\//.test(rule)),
        [],
    );
});

test('a hook called conditionally is reported once, by the React team’s plugin', async () => {
    const root = rootWith("export default { frontend: 'react' };\n");
    mkdirSync(path.join(root, 'src'));
    writeFileSync(
        path.join(root, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { jsx: 'preserve', strict: true }, include: ['src'] }),
    );
    writeFileSync(
        path.join(root, 'src/Feed.tsx'),
        [
            "import { useEffect, useId } from 'react';",
            '',
            'export function Feed({ items, open }: { items: string[]; open: boolean }): unknown {',
            '    if (open) useId();',
            '    useEffect(() => {',
            '        document.title = items.join();',
            '    }, []);',
            '    return (',
            '        <ul>',
            '            {items.map((item) => (',
            '                <li>{item}</li>',
            '            ))}',
            '        </ul>',
            '    );',
            '}',
            '',
        ].join('\n'),
    );
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: larry({ preset: 'spa', rootDir: root, standards: spaStandards() }),
        cwd: root,
    });
    const [result] = await eslint.lintFiles(['src/Feed.tsx']);
    const react = result.messages
        .filter(({ ruleId }) => /^(?:react-hooks|@eslint-react)\//.test(ruleId ?? ''))
        .map(({ line, ruleId }) => `${line} ${ruleId}`);
    assert.deepEqual(react, [
        '4 react-hooks/rules-of-hooks',
        '7 react-hooks/exhaustive-deps',
        '11 @eslint-react/no-missing-key',
    ]);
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
        () => larry({ preset: 'api', rootDir: REACT_ROOT, standards: apiStandards() }),
        /^Error: larry\.config\.ts: frontend is for a family that ships one: .* A api project has none/,
    );
    const svelte = rootWith("export default { frontend: 'svelte' };\n");
    assert.throws(() => larry({ preset: 'spa', rootDir: svelte }), /'vue' or 'react', not "svelte"/);
    assert.throws(() => larry({ preset: 'spa', rootDir: REACT_ROOT, vue: true }), /a React app has none/);
});

test('the framework is read through defineConfig, satisfies and a const, as a config is written', async () => {
    const root = rootWith(
        [
            "import { defineConfig } from '@larrydarko/lint-config/config';",
            '',
            "const config = defineConfig({ family: 'spa', 'frontend': 'react', gates: {} });",
            '',
            'export default (config satisfies object);',
        ].join('\n'),
    );
    const { rules } = await resolve(
        larry({ preset: 'spa', rootDir: root, standards: spaStandards() }),
        'src/x.ts',
        root,
    );
    assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'hooks' }]);
});

test('a preset that is not the family larry.config.ts runs the gates of fails the config', () => {
    const root = rootWith("export default defineConfig({ family: 'spa', gates: {} });\n");
    assert.throws(
        () => larry({ preset: 'tauri', rootDir: root }),
        /larry\(\{ preset: 'tauri' \}\) lints as one family, and larry\.config\.ts runs the gates of another, "spa"/,
    );
    assert.doesNotThrow(() => larry({ preset: 'spa', rootDir: root }));
});

test('a framework ESLint cannot read without running the config fails, rather than linting as Vue', () => {
    const unreadable = [
        "const framework = 'react';\nexport default { frontend: framework };\n",
        "const frontend = 'react';\nexport default { frontend };\n",
        "const shared = { frontend: 'react' };\nexport default { ...shared };\n",
    ];
    for (const config of unreadable) {
        assert.throws(
            () => larry({ preset: 'spa', rootDir: rootWith(config) }),
            /larry\.config\.ts: write `frontend` as a string in the object itself/,
            config,
        );
    }
    assert.throws(
        () => larry({ preset: 'spa', rootDir: rootWith('export default makeConfig;\n') }),
        /must default-export defineConfig\(\{ … \}\) with the object written inside/,
    );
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
    const naming = async (config, root) =>
        (await resolve(config, 'src/router.tsx', root)).rules['@typescript-eslint/naming-convention'].slice(1);
    assert.deepEqual(await naming(reactConfig('spa', spaStandards), REACT_ROOT), REACT_NAMING_CONVENTION.slice(1));
    assert.deepEqual(
        await naming(larry({ preset: 'spa', rootDir: ROOT, standards: spaStandards() })),
        NAMING_CONVENTION.slice(1),
    );
});
