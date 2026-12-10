/**
 * The Prettier config. What is worth testing is the override: Angular templates get Angular's
 * parser, and the page shell, which is plain HTML in every framework, keeps the HTML one.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import * as prettier from 'prettier';

import { prettierConfig } from '../src/prettier.ts';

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
