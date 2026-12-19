/**
 * `frontend` in larry.config.ts, as `larry()` reads it: the framework an app's frontend is
 * built with. What is worth testing is that a React or Angular app keeps every rule that is
 * not Vue's own, gets none that are, and that a value the family cannot take, or one ESLint
 * cannot read without running the file, fails the config instead of linting as Vue.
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
import { statedRoot, writeStatedConfig } from './presets/stated-root.js';

const ROOT = '/tmp/lint-config-frontend-test';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** An empty project root, removed after the suite. */
const emptyRoot = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-frontend-'));
    roots.push(root);
    return root;
};

/** A project root whose larry.config.ts holds `config`, the file's whole text. */
const rootWith = (config) => {
    const root = emptyRoot();
    writeFileSync(path.join(root, 'larry.config.ts'), config);
    return root;
};

/** A root of its own for a single-page app built with `frontend`, to write source files into. */
const spaRoot = (frontend) => {
    const root = emptyRoot();
    writeStatedConfig(root, 'spa', { frontend });
    return root;
};

/** Where ESLint resolves files from; each config reads its family's choices from a root of its own. */
const REACT_ROOT = emptyRoot();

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

const reactConfig = (preset, standards) =>
    larry({ preset, rootDir: statedRoot(preset, { frontend: 'react' }), standards: standards() });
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
    const vue = await resolve(
        larry({ preset: 'spa', rootDir: statedRoot('spa'), standards: spaStandards() }),
        'src/App.vue',
    );
    assert.deepEqual(
        Object.keys(vue.rules).filter((rule) => /^(?:react-hooks|@eslint-react)\//.test(rule)),
        [],
    );
});

test('a hook called conditionally is reported once, by the React team’s plugin', async () => {
    const root = spaRoot('react');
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

const ANGULAR_ROOT = emptyRoot();

/** Each app family as an Angular app: a component, its template, and a component test. */
const ANGULAR_APPS = [
    ['electron', electronStandards, 'src/renderer/app/notes/note-list', 'tests/renderer/app/notes/note-list.test.ts'],
    [
        'fullstack',
        fullstackStandards,
        'frontend/src/app/notes/note-list',
        'frontend/src/app/notes/__tests__/note-list.test.ts',
    ],
    ['spa', spaStandards, 'src/app/notes/note-list', 'src/app/notes/__tests__/note-list.test.ts'],
    ['tauri', tauriStandards, 'src/app/notes/note-list', 'tests/app/notes/note-list.test.ts'],
];

const angularConfig = (preset, standards) =>
    larry({ preset, rootDir: statedRoot(preset, { frontend: 'angular' }), standards: standards() });
const resolveAngular = (config, file) => resolve(config, file, ANGULAR_ROOT);
const on = (rules, rule) => rules[rule]?.[0] === 2;

test('an Angular app keeps the app rules, with the notification service in shared/', async () => {
    for (const [preset, standards, component] of ANGULAR_APPS) {
        const { rules } = await resolveAngular(angularConfig(preset, standards), `${component}.ts`);
        for (const rule of ['larry/no-native-dialog', 'larry/catch-reports', 'larry/notify-translated']) {
            assert.ok(on(rules, rule), `${preset} ${rule}`);
        }
        assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'shared' }], preset);
    }
});

test('an Angular app gets angular-eslint on its code and its templates, and no Vue or React rule', async () => {
    for (const [preset, standards, component, componentTest] of ANGULAR_APPS) {
        const config = angularConfig(preset, standards);
        const code = (await resolveAngular(config, `${component}.ts`)).rules;
        for (const rule of [
            '@angular-eslint/prefer-signals',
            '@angular-eslint/prefer-on-push-component-change-detection',
            '@angular-eslint/prefer-service-decorator',
            'larry/angular-imports',
        ]) {
            assert.ok(on(code, rule), `${preset} ${rule}`);
        }
        const template = (await resolveAngular(config, `${component}.html`)).rules;
        for (const rule of [
            '@angular-eslint/template/prefer-control-flow',
            '@angular-eslint/template/alt-text',
            '@angular-eslint/template/button-has-type',
            'larry/no-raw-text',
            'larry/no-html-binding',
            'larry/no-inline-svg',
        ]) {
            assert.ok(on(template, rule), `${preset} ${rule}`);
        }
        for (const file of [`${component}.ts`, `${component}.html`, componentTest]) {
            const { rules } = await resolveAngular(config, file);
            const foreign = Object.entries(rules)
                .filter(([, [severity]]) => severity > 0)
                .map(([rule]) => rule)
                .filter((rule) => /^(?:vue|@intlify\/vue-i18n|a11y|react-hooks|@eslint-react)\//.test(rule));
            assert.deepEqual(foreign, [], `${preset} ${file}`);
        }
    }
});

test("an Angular app's index.html is the page it boots in, not a template ESLint reads", async () => {
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: angularConfig('spa', spaStandards),
        cwd: ANGULAR_ROOT,
    });
    assert.equal(await eslint.isPathIgnored(`${ANGULAR_ROOT}/src/index.html`), true);
    assert.equal(await eslint.isPathIgnored(`${ANGULAR_ROOT}/src/app/app.html`), false);
});

test("an Angular app's CLI cache is not linted: `ng serve` leaves bundled dependencies there", async () => {
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: angularConfig('spa', spaStandards),
        cwd: ANGULAR_ROOT,
    });
    const cached = '.angular/cache/22.3.1/app/dev-server/vite/deps/@angular_core.js';
    assert.equal(await eslint.isPathIgnored(`${ANGULAR_ROOT}/${cached}`), true);
});

test("a component's inline template is linted as a template, through angular-eslint's processor", async () => {
    const root = spaRoot('angular');
    mkdirSync(path.join(root, 'src/app'), { recursive: true });
    writeFileSync(
        path.join(root, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }),
    );
    writeFileSync(
        path.join(root, 'src/app/banner.ts'),
        [
            "import { ChangeDetectionStrategy, Component, input } from '@angular/core';",
            '',
            '@Component({',
            "    selector: 'app-banner',",
            '    changeDetection: ChangeDetectionStrategy.OnPush,',
            '    template: `<div *ngIf="html()" [innerHTML]="html()"></div><p>Welcome back</p>`,',
            '})',
            'export class Banner {',
            '    readonly html = input<string>();',
            '}',
            '',
        ].join('\n'),
    );
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: larry({ preset: 'spa', rootDir: root, standards: spaStandards() }),
        cwd: root,
    });
    const [result] = await eslint.lintFiles(['src/app/banner.ts']);
    const found = result.messages.map(({ line, ruleId }) => `${line} ${ruleId}`);
    for (const expected of [
        '6 @angular-eslint/template/prefer-control-flow',
        '6 larry/no-html-binding',
        '6 larry/no-raw-text',
    ]) {
        assert.ok(found.includes(expected), `${expected} in ${found.join(', ')}`);
    }
});

test('a Vue app keeps its notification module among its composables', async () => {
    const config = larry({ preset: 'spa', rootDir: statedRoot('spa'), standards: spaStandards() });
    const { rules } = await resolve(config, 'src/composables/useFeed.ts');
    assert.deepEqual(rules['larry/notify-usage'], [2, { folder: 'composables' }]);
    assert.equal(rules['vue/require-typed-ref']?.[0], 2);
    assert.equal((await resolve(config, 'src/App.vue')).rules['a11y/alt-text']?.[0], 2);
});

test('a frontend is refused where the family has none, or the framework is unknown', () => {
    assert.throws(
        () => larry({ preset: 'api', rootDir: statedRoot('api', { frontend: 'react' }), standards: apiStandards() }),
        /^Error: larry\.config\.ts: frontend is for a family that ships one: .* The api family has none/,
    );
    assert.throws(
        () => larry({ preset: 'spa', rootDir: statedRoot('spa', { frontend: 'svelte' }) }),
        /'vue', 'react' or 'angular', not "svelte"/,
    );
    assert.throws(
        () => larry({ preset: 'spa', rootDir: statedRoot('spa', { frontend: 'react' }), vue: true }),
        /a React app has none/,
    );
});

test('the framework is read through defineConfig, satisfies and a const, as a config is written', async () => {
    const root = rootWith(
        [
            "import { defineConfig } from '@larrydarko/lint-config/config';",
            '',
            "const config = defineConfig({ family: 'spa', 'frontend': 'react', styling: 'scss', database: 'none', gates: {} });",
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
    const root = rootWith(
        "export default defineConfig({ family: 'spa', frontend: 'vue', styling: 'scss', database: 'none', gates: {} });\n",
    );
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
        await naming(larry({ preset: 'spa', rootDir: statedRoot('spa'), standards: spaStandards() })),
        NAMING_CONVENTION.slice(1),
    );
});
