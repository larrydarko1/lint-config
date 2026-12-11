/**
 * The Prettier config. What is worth testing is the override: Angular templates get Angular's
 * parser, and the page shell, which is plain HTML in every framework, keeps the HTML one. And
 * the Tailwind variant: it sorts against the project's entry, so a token's class sorts too.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import * as prettier from 'prettier';

import { prettierTailwindProblems } from '../src/gates/lib/tailwind-wiring.ts';
import { prettierConfig, tailwindPrettierConfig } from '../src/prettier.ts';

const TEMPLATE = '<ul>\n    @for (item of items(); track item.id) {\n        <li>{{ item.name }}</li>\n    }\n</ul>\n';

/** Formats `source` as the file `rel` would be, in a project whose config is this one. */
const format = async (t, rel, source) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prettier-config-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(path.join(root, '.prettierrc.json'), JSON.stringify(prettierConfig));
    const filepath = path.join(root, rel);
    const options = await prettier.resolveConfig(filepath);
    return prettier.format(source, { ...options, filepath });
};

test('an Angular template keeps its block contents indented', async (t) => {
    assert.equal(await format(t, 'src/app/list/list.html', TEMPLATE), TEMPLATE);
});

test('index.html is plain HTML, so the Angular parser never sees it', async (t) => {
    assert.equal(await format(t, 'src/index.html', TEMPLATE), TEMPLATE.replace('        <li>', '    <li>'));
});

test("the Tailwind config sorts each class list, the project's token classes among Tailwind's", async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prettier-tailwind-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.symlinkSync(
        path.resolve(import.meta.dirname, '../node_modules/tailwindcss'),
        path.join(root, 'node_modules/tailwindcss'),
    );
    fs.mkdirSync(path.join(root, 'src/styles'), { recursive: true });
    fs.writeFileSync(
        path.join(root, 'src/styles/index.css'),
        "@import 'tailwindcss';\n\n@theme {\n    --color-*: initial;\n    --color-accent: #6366f1;\n}\n",
    );
    const config = tailwindPrettierConfig('./src/styles/index.css');
    // The plugin resolves the stylesheet from the config's folder, which `filepath`'s stands in for here.
    const options = {
        ...config,
        filepath: path.join(root, 'src/Card.vue'),
        tailwindStylesheet: path.join(root, 'src/styles/index.css'),
    };
    const sorted = await prettier.format(
        '<template>\n    <div class="p-4 bg-accent flex"></div>\n</template>\n',
        options,
    );
    assert.equal(sorted, '<template>\n    <div class="flex bg-accent p-4"></div>\n</template>\n');
});

test('the tailwind-standards gate accepts a project whose config is the Tailwind one', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prettier-tailwind-gate-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'src/styles'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/styles/index.css'), "@import 'tailwindcss';\n");
    const helper = path.resolve(import.meta.dirname, '../src/prettier.ts');
    fs.writeFileSync(
        path.join(root, 'prettier.config.js'),
        `import { tailwindPrettierConfig } from ${JSON.stringify(helper)};\n\nexport default tailwindPrettierConfig('./src/styles/index.css');\n`,
    );
    assert.deepEqual(await prettierTailwindProblems(root, 'src/styles/index.css'), []);
});
