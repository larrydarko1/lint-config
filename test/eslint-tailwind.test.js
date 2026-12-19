/**
 * `styling: 'tailwind'`, as `larry()` reads it: the class lists of an app styled with
 * Tailwind are read against the project's own entry stylesheet, so its tokens are the
 * classes that exist and Tailwind's reset palette is not. Worth testing: each rule the
 * standard names refuses its case and lets the allowed ones through, the rules reach the
 * files classes live in (Angular templates too), and a config ESLint cannot act on fails.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import angularPlugin from '@angular-eslint/eslint-plugin';
import { ESLint } from 'eslint';
import vuePlugin from 'eslint-plugin-vue';
import ts from 'typescript-eslint';

import { larry } from '../src/eslint/index.ts';
import { tailwindBlocks } from '../src/eslint/tailwind.ts';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const TAILWIND = path.resolve(import.meta.dirname, '../node_modules/tailwindcss');

const ENTRY = `@import 'tailwindcss';

@theme {
    --color-*: initial;
    --color-bg: #000;
    --color-accent: #6366f1;
}
`;

/** A project root holding `files`, with tailwindcss linked in where the plugin resolves it. */
const project = (files) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-tailwind-'));
    roots.push(root);
    mkdirSync(path.join(root, 'node_modules'));
    symlinkSync(TAILWIND, path.join(root, 'node_modules/tailwindcss'));
    for (const [rel, body] of Object.entries(files)) {
        mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const CONFIG = `export default defineConfig({
    family: 'spa',
    frontend: 'vue',
    styling: 'tailwind',
    database: 'none',
    gates: { 'tailwind-standards': { styles: 'src/styles', src: 'src', mainScript: 'src/main.ts', viteConfigs: [] } },
});
`;

/** The class rules alone, on a Vue file, so a case shows only what they report. */
const lintClasses = async (template) => {
    const root = project({ 'src/styles/index.css': ENTRY });
    const config = [...vuePlugin.configs['flat/base'], ...tailwindBlocks(root, 'src/styles', ['**/*.vue'])];
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const [result] = await eslint.lintText(`<template>${template}</template>\n`, { filePath: `${root}/src/Card.vue` });
    return result.messages.map(({ ruleId }) => ruleId?.replace('better-tailwindcss/', ''));
};

test("a project's tokens are classes, and the palette it reset is not", async () => {
    assert.deepEqual(await lintClasses('<div class="bg-accent text-bg" />'), []);
    assert.deepEqual(await lintClasses('<div class="bg-blue-500" />'), ['no-unknown-classes']);
});

test('the standard refuses dark:, a focus: ring, a max- breakpoint and a raw colour or size', async () => {
    for (const refused of [
        'dark:bg-bg',
        'md:dark:bg-bg',
        'focus:ring-2',
        'hover:focus:outline-2',
        'max-md:hidden',
        'min-[40rem]:flex',
        'bg-[#e11d48]',
        'border-[oklch(50%_0.1_20)]',
        'text-[17px]',
        'rounded-[7px]',
        'p-[13px]',
        '-mt-[3px]',
        'shadow-[0_0_2px_black]',
    ]) {
        // `min-[40rem]` is also on the spacing scale, so enforce-canonical-classes reports it too.
        assert.ok((await lintClasses(`<div class="${refused}" />`)).includes('no-restricted-classes'), refused);
    }
});

test('what the standard allows passes: one-off layout, a modifier, focus-visible, a breakpoint token', async () => {
    const allowed =
        'grid grid-cols-[14rem_1fr] max-w-[60ch] bg-accent/10 focus-visible:ring-2 md:flex disabled:opacity-60';
    assert.deepEqual(await lintClasses(`<div class="${allowed}" />`), []);
});

test('a focus: ring is fixed to focus-visible:', async () => {
    const root = project({ 'src/styles/index.css': ENTRY });
    const config = [...vuePlugin.configs['flat/base'], ...tailwindBlocks(root, 'src/styles', ['**/*.vue'])];
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root, fix: true });
    const [result] = await eslint.lintText('<template><div class="hover:focus:ring-2" /></template>\n', {
        filePath: `${root}/src/Card.vue`,
    });
    assert.equal(result.output, '<template><div class="hover:focus-visible:ring-2" /></template>\n');
});

test('built, conflicting and repeated classes fail', async () => {
    // Once for each piece around the `${}`.
    assert.deepEqual(
        new Set(await lintClasses('<div :class="`text-${tone}-500`" />')),
        new Set(['no-concatenated-classes']),
    );
    assert.deepEqual(await lintClasses('<div class="flex flex" />'), ['no-duplicate-classes']);
    assert.ok((await lintClasses('<div class="p-4 p-2" />')).every((rule) => rule === 'no-conflicting-classes'));
});

const resolve = (rootDir, file) => {
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: larry({ preset: 'spa', rootDir }),
        cwd: rootDir,
    });
    return eslint.calculateConfigForFile(`${rootDir}/${file}`);
};

test("larry() reads styling from larry.config.ts and the entry from the gate's styles", async () => {
    const root = project({ 'larry.config.ts': CONFIG, 'src/styles/index.css': ENTRY });
    const { rules, settings } = await resolve(root, 'src/components/Card.vue');
    assert.equal(rules['better-tailwindcss/no-unknown-classes']?.[0], 2);
    assert.equal(settings['better-tailwindcss'].entryPoint, 'src/styles/index.css');
});

test("an Angular app's templates are read as well as its code", async () => {
    const root = project({
        'larry.config.ts': CONFIG.replace("frontend: 'vue',", "frontend: 'angular',"),
        'src/styles/index.css': ENTRY,
    });
    for (const file of ['src/app/card.html', 'src/app/card.ts']) {
        assert.equal((await resolve(root, file)).rules['better-tailwindcss/no-unknown-classes']?.[0], 2, file);
    }
});

test('an Angular component under Tailwind has no inline styles, and keeps its inline template', async () => {
    const angularApp = (styling) =>
        project({
            'larry.config.ts': CONFIG.replace("frontend: 'vue',", "frontend: 'angular',").replace(
                "styling: 'tailwind',",
                `styling: '${styling}',`,
            ),
            'src/styles/index.css': ENTRY,
        });
    const rule = '@angular-eslint/component-max-inline-declarations';
    const setting = (await resolve(angularApp('tailwind'), 'src/app/card.ts')).rules[rule];
    assert.equal((await resolve(angularApp('scss'), 'src/app/card.ts')).rules[rule], undefined);

    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: [
            {
                files: ['**/*.ts'],
                languageOptions: { parser: ts.parser },
                plugins: { '@angular-eslint': angularPlugin },
                rules: { [rule]: setting },
            },
        ],
    });
    const lint = async (metadata) => {
        const code = `@Component({ selector: 'app-card', ${metadata} })\nexport class Card {}\n`;
        const [result] = await eslint.lintText(code, { filePath: 'card.ts' });
        return result.messages.map(({ ruleId }) => ruleId);
    };
    assert.deepEqual(await lint("styles: ':host { display: block; }'"), [rule]);
    assert.deepEqual(await lint(`template: \`${'<p>line</p>\n'.repeat(20)}\``), []);
});

test('an SCSS app gets no Tailwind rule', async () => {
    const root = project({
        'larry.config.ts':
            "export default defineConfig({ family: 'spa', frontend: 'vue', styling: 'scss', database: 'none' });\n",
    });
    const { rules } = await resolve(root, 'src/components/Card.vue');
    assert.ok(!Object.keys(rules).some((rule) => rule.startsWith('better-tailwindcss/')));
});

test('a skipped tailwind-standards gate turns the class rules off, as larry init writes it', async () => {
    const root = project({
        'larry.config.ts': CONFIG.replace(
            "{ styles: 'src/styles', src: 'src', mainScript: 'src/main.ts', viteConfigs: [] }",
            "{ skip: 'Not set up yet.' }",
        ),
    });
    const { rules } = await resolve(root, 'src/components/Card.vue');
    assert.ok(!Object.keys(rules).some((rule) => rule.startsWith('better-tailwindcss/')));
});

test('a Tailwind config ESLint cannot act on fails, saying what to write', () => {
    const noGate = project({
        'larry.config.ts':
            "export default defineConfig({ family: 'spa', frontend: 'vue', styling: 'tailwind', database: 'none' });\n",
    });
    assert.throws(() => larry({ preset: 'spa', rootDir: noGate }), /tailwind-standards gate's `styles`/);

    const noEntry = project({ 'larry.config.ts': CONFIG });
    assert.throws(
        () => larry({ preset: 'spa', rootDir: noEntry }),
        /src\/styles\/index\.css, and there is no such file/,
    );

    const wrong = project({
        'larry.config.ts':
            "export default defineConfig({ family: 'spa', frontend: 'vue', styling: 'css-modules', database: 'none' });\n",
    });
    assert.throws(() => larry({ preset: 'spa', rootDir: wrong }), /styling is 'scss' or 'tailwind', not "css-modules"/);
});
