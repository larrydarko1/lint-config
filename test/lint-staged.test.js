/**
 * The commit hook. What is worth testing is the order on script files: a rule
 * whose verdict depends on layout (`larry/curly-inline` measures a line against
 * Prettier's width) only sees the committed layout when Prettier runs before ESLint.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintStaged } from '../src/lint-staged.ts';

test('script files are formatted before ESLint judges them, and again after it fixes them', () => {
    assert.deepEqual(lintStaged()['*.{js,mjs,cjs,ts,tsx,vue}'], [
        'prettier --write',
        'eslint --fix',
        'prettier --write',
    ]);
});

test('stylelint and extra tasks are added without touching the script-file order', () => {
    const config = lintStaged({ stylelint: true, tasks: { '*.sh': 'shellcheck' } });
    assert.deepEqual(config['*.{js,mjs,cjs,ts,tsx,vue}'], ['prettier --write', 'eslint --fix', 'prettier --write']);
    assert.deepEqual(config['*.{css,scss,vue}'], ['stylelint --fix']);
    assert.equal(config['*.sh'], 'shellcheck');
});

test('templates are formatted and linted like scripts, and index.html is skipped quietly', () => {
    assert.deepEqual(lintStaged()['*.html'], [
        'prettier --write',
        'eslint --fix --no-warn-ignored',
        'prettier --write',
    ]);
});
