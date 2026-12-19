/**
 * The ESLint base, asserted through ESLint's own config resolver rather than by
 * reading the array we just built — `calculateConfigForFile` is what actually
 * decides a rule's severity, and flat config is last-match-wins, so the order of
 * the blocks is exactly the thing worth testing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint, Linter } from 'eslint';
import vuePlugin from 'eslint-plugin-vue';
import ts from 'typescript-eslint';

import { larry } from '../src/eslint/index.ts';
import { PRESETS, resolvePaths } from '../src/eslint/presets.ts';
import { NAMING_CONVENTION } from '../src/eslint/rules/naming.ts';
import { larryPlugin } from '../src/eslint/rules/larry-plugin.ts';
import { vueStandards } from '../src/eslint/rules/vue.ts';
import { statedRoot } from './presets/stated-root.js';

const ROOT = '/tmp/lint-config-eslint-test';

/** The severity ESLint resolves for `rule` on `file`, as 0/1/2. */
const severityOf = async (config, file, rule) => {
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: config,
        cwd: ROOT,
    });
    const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
    const entry = resolved.rules[rule];
    if (entry === undefined) return 'absent';
    return Array.isArray(entry) ? entry[0] : entry;
};

const base = (options) => larry({ preset: 'electron', rootDir: statedRoot('electron'), ...options });

test('rootDir is required — tsconfigRootDir must point at the project, not this package', () => {
    assert.throws(() => larry({ preset: 'electron' }), /rootDir/);
});

test('larry() with no options says what it needs, from plain JS', () => {
    assert.throws(() => larry(), /larry\(\{ rootDir \}\) is required/);
});

test('an unknown preset fails loudly rather than silently linting nothing', () => {
    assert.throws(() => larry({ preset: 'nope', rootDir: statedRoot('nope') }), /Unknown preset/);
});

test('the catch-all block cannot undo the strict block that follows it', async () => {
    // The bug this ordering exists to prevent: a trailing block with no `files`
    // matches every file and, being last, wins — downgrading the strict rules above.
    const config = base();
    assert.equal(await severityOf(config, 'src/main/index.ts', '@typescript-eslint/no-explicit-any'), 2);
    assert.equal(await severityOf(config, 'src/renderer/App.vue', '@typescript-eslint/no-explicit-any'), 2);
});

test('tests relax some strict rules, and the relaxation is what wins', async () => {
    const config = base();
    assert.equal(await severityOf(config, 'tests/thing.test.ts', '@typescript-eslint/no-non-null-assertion'), 0);
    // …but a rule nobody relaxed stays on in tests.
    assert.equal(await severityOf(config, 'tests/thing.test.ts', '@typescript-eslint/no-floating-promises'), 2);
});

test('any and unchecked casts stay banned in tests, where a fake with the wrong shape would hide behind them', async () => {
    const config = base();
    for (const rule of [
        'no-explicit-any',
        'no-unsafe-assignment',
        'no-unsafe-member-access',
        'no-unsafe-call',
        'no-unsafe-return',
        'no-unsafe-argument',
        'no-unsafe-type-assertion',
    ]) {
        assert.equal(await severityOf(config, 'tests/thing.test.ts', `@typescript-eslint/${rule}`), 2, rule);
        assert.equal(await severityOf(config, 'src/main/index.ts', `@typescript-eslint/${rule}`), 2, rule);
    }
});

test('dead conditions are caught in source and tests, but type predicates are trusted to check more than their type', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: base(), cwd: ROOT });
    for (const file of ['src/main/index.ts', 'tests/thing.test.ts']) {
        const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
        const [severity, options] = resolved.rules['@typescript-eslint/no-unnecessary-condition'];
        assert.equal(severity, 2, file);
        // `hasValue(s): s is string` also rejects '' — checking predicates would call that call dead.
        assert.notEqual(options.checkTypePredicates, true, file);
    }
});

test('the loose rules keep the forms that are not mistakes: `!= null`, `() => resolve()`, a switch with a default', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: base(), cwd: ROOT });
    const { rules } = await eslint.calculateConfigForFile(`${ROOT}/src/main/index.ts`);
    assert.deepEqual(rules['eqeqeq'], [2, 'always', { null: 'ignore' }]);
    assert.equal(rules['@typescript-eslint/no-confusing-void-expression'][1].ignoreArrowShorthand, true);
    assert.equal(rules['@typescript-eslint/switch-exhaustiveness-check'][1].considerDefaultExhaustiveForUnions, true);
});

test('the type-checked preset rules are named one by one, so the template-literal rule keeps numbers', async () => {
    const config = base();
    assert.equal(await severityOf(config, 'src/main/index.ts', '@typescript-eslint/no-deprecated'), 2);
    assert.equal(
        await severityOf(config, 'tests/thing.test.ts', '@typescript-eslint/use-unknown-in-catch-callback-variable'),
        2,
    );
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const { rules } = await eslint.calculateConfigForFile(`${ROOT}/src/main/index.ts`);
    assert.notEqual(rules['@typescript-eslint/restrict-template-expressions'][1]?.allowNumber, false);
});

test('testRules are merged after the defaults, so a project can relax one more', async () => {
    const config = base({
        testRules: { '@typescript-eslint/no-extraneous-class': 'off' },
    });
    assert.equal(await severityOf(config, 'tests/thing.test.ts', '@typescript-eslint/no-extraneous-class'), 0);
    assert.equal(await severityOf(config, 'src/main/index.ts', '@typescript-eslint/no-extraneous-class'), 2);
});

test('namingIgnores keeps naming-convention off the Electron tests and on the full-stack ones', async () => {
    const electron = larry({ preset: 'electron', rootDir: statedRoot('electron') });
    const fullstack = larry({ preset: 'fullstack', rootDir: statedRoot('fullstack') });
    assert.equal(await severityOf(electron, 'tests/thing.test.ts', '@typescript-eslint/naming-convention'), 'absent');
    assert.equal(
        await severityOf(fullstack, 'api/src/__tests__/thing.test.ts', '@typescript-eslint/naming-convention'),
        2,
    );
});

test('explicit-function-return-type applies to source and not to tests', async () => {
    const config = base();
    const rule = '@typescript-eslint/explicit-function-return-type';
    assert.equal(await severityOf(config, 'src/main/index.ts', rule), 2);
    assert.equal(await severityOf(config, 'tests/thing.test.ts', rule), 'absent');
});

test('overrides are appended after the standards, so a project has the last word', async () => {
    const config = base({
        standards: [{ files: ['src/**/*.ts'], rules: { 'no-console': 'error' } }],
        overrides: [{ files: ['src/main/debug.ts'], rules: { 'no-console': 'off' } }],
    });
    assert.equal(await severityOf(config, 'src/main/index.ts', 'no-console'), 2);
    assert.equal(await severityOf(config, 'src/main/debug.ts', 'no-console'), 0);
});

test('Prettier comes last, so the formatting rules it disables stay disabled', async () => {
    // An override that switches a formatting rule back on would be undone by Prettier —
    // which is the point: formatting is Prettier's job, not ESLint's.
    const config = base({
        overrides: [{ rules: { 'no-mixed-spaces-and-tabs': 'error' } }],
    });
    assert.equal(await severityOf(config, 'src/main/index.ts', 'no-mixed-spaces-and-tabs'), 0);
});

test('importExtensions is off unless asked for, and nodeRun flips the rule for those folders', async () => {
    assert.equal(await severityOf(base(), 'src/main/index.ts', 'import-x/extensions'), 'absent');

    const config = base({ importExtensions: { nodeRun: ['scripts/**/*.ts'] } });
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: config,
        cwd: ROOT,
    });
    const inSrc = await eslint.calculateConfigForFile(`${ROOT}/src/main/index.ts`);
    const inScripts = await eslint.calculateConfigForFile(`${ROOT}/scripts/build.ts`);
    assert.equal(inSrc.rules['import-x/extensions'][1], 'never');
    assert.equal(inScripts.rules['import-x/extensions'][1], 'always');
});

test('vue: false drops the Vue plugin rather than leaving it half-configured', async () => {
    const config = larry({ preset: 'electron', rootDir: statedRoot('electron'), vue: false });
    assert.equal(await severityOf(config, 'src/renderer/thing.ts', 'vue/require-v-for-key'), 'absent');
    assert.equal(await severityOf(base(), 'src/renderer/thing.ts', 'vue/require-v-for-key'), 2);
});

test('paths override the preset without having to restate the rest of it', () => {
    const paths = resolvePaths('electron', { tests: ['spec/**/*.ts'] });
    assert.deepEqual(paths.tests, ['spec/**/*.ts']);
    assert.deepEqual(paths.browser, PRESETS.electron.browser);
});

test("every preset leaves a Python virtualenv's vendored JavaScript alone, wherever it sits", async () => {
    for (const preset of Object.keys(PRESETS)) {
        const eslint = new ESLint({
            overrideConfigFile: true,
            baseConfig: larry({ preset, rootDir: statedRoot(preset) }),
            cwd: ROOT,
        });
        const vendored = 'e2e/fuzz/.venv/lib/python3.14/site-packages/werkzeug/debug/shared/debugger.js';
        assert.equal(await eslint.isPathIgnored(`${ROOT}/${vendored}`), true, preset);
        assert.equal(await eslint.isPathIgnored(`${ROOT}/scripts/thing.ts`), false, preset);
    }
});

test('every preset produces a config ESLint accepts end to end', async () => {
    for (const preset of Object.keys(PRESETS)) {
        const eslint = new ESLint({
            overrideConfigFile: true,
            baseConfig: larry({ preset, rootDir: statedRoot(preset) }),
            cwd: ROOT,
        });
        const resolved = await eslint.calculateConfigForFile(`${ROOT}/scripts/thing.ts`);
        assert.ok(Object.keys(resolved.rules).length > 100, `${preset} resolved too few rules`);
    }
});

test('a disable comment must name its rule and say why', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: base(), cwd: ROOT });
    const ruleIds = async (code) =>
        (await eslint.lintText(code, { filePath: `${ROOT}/thing.js` }))[0].messages.map((m) => m.ruleId);

    assert.ok(
        (await ruleIds('// eslint-disable-next-line no-console\nconsole.log(1);\n')).includes(
            '@eslint-community/eslint-comments/require-description',
        ),
    );
    assert.ok(
        (await ruleIds('/* eslint-disable */\nconsole.log(1);\n')).includes(
            '@eslint-community/eslint-comments/no-unlimited-disable',
        ),
    );
    assert.ok(
        (await ruleIds('const a = 1;\n/* eslint-disable no-console -- startup banner */\nconsole.log(a);\n')).includes(
            '@eslint-community/eslint-comments/disable-enable-pair',
        ),
    );
    // At the very top, a block disable is a whole-file exception: allowed, with its reason.
    assert.ok(
        !(await ruleIds('/* eslint-disable no-console -- a CLI script */\nconsole.log(1);\n')).includes(
            '@eslint-community/eslint-comments/disable-enable-pair',
        ),
    );
    assert.deepEqual(
        (await ruleIds('// eslint-disable-next-line no-console -- startup banner\nconsole.log(1);\n')).filter((id) =>
            id?.startsWith('@eslint-community/'),
        ),
        [],
    );
});

test('a one-statement body goes inline when it fits, even when a project override switches the rule off', async () => {
    const curlyLines = async (config, code) => {
        const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
        const [result] = await eslint.lintText(code, { filePath: `${ROOT}/thing.js` });
        return result.messages
            .filter((message) => message.ruleId === 'larry/curly-inline')
            .map((message) => message.line);
    };
    const code = [
        'export function pick(a, b) {',
        '    if (a) return 1;',
        '    for (const item of b) {',
        '        console.log(item);',
        '    }',
        '    if (b)',
        `        console.log('${'x'.repeat(110)}');`,
        '    while (a) a -= 1;',
        '    return 3;',
        '}',
        '',
    ].join('\n');

    assert.deepEqual(await curlyLines(base(), code), [3, 7]);
    assert.deepEqual(await curlyLines(base({ overrides: [{ rules: { 'larry/curly-inline': 'off' } }] }), code), [3, 7]);
});

test('a cast in a Vue template is an error, since the typed cast rule only reads <script>', async () => {
    const config = [
        ...vuePlugin.configs['flat/recommended'],
        { files: ['**/*.vue'], languageOptions: { parserOptions: { parser: ts.parser } } },
        // `larry()` registers the plugin the icon rules in vueStandards come from.
        { plugins: { larry: larryPlugin } },
        ...vueStandards({ vue: ['**/*.vue'], frontend: ['**/*.vue'] }),
    ];
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const ruleIds = async (template) =>
        (
            await eslint.lintText(
                `<script setup lang="ts">\nconst p: unknown = 1;\n</script>\n\n<template>\n    ${template}\n</template>\n`,
                {
                    filePath: `${ROOT}/src/renderer/Thing.vue`,
                },
            )
        )[0].messages.map((m) => m.ruleId);

    assert.ok((await ruleIds('<p>{{ (p as number) + 1 }}</p>')).includes('vue/no-restricted-syntax'));
    assert.ok(!(await ruleIds('<p>{{ p }}</p>')).includes('vue/no-restricted-syntax'));
});

test('a quoted object key is exempt from the naming convention, whether its value is data or a function', () => {
    const namingErrors = (code) =>
        new Linter({ configType: 'flat' }).verify(
            code,
            [
                {
                    files: ['**/*.ts'],
                    languageOptions: { parser: ts.parser },
                    plugins: { '@typescript-eslint': ts.plugin },
                    rules: { '@typescript-eslint/naming-convention': NAMING_CONVENTION },
                },
            ],
            'thing.ts',
        );
    assert.deepEqual(namingErrors("export const byFamily = { 'vs-extension': 1, 'my-fn': (): number => 1 };"), []);
    assert.equal(namingErrors('export const byFamily = { my_fn: (): number => 1 };').length, 1);
});
