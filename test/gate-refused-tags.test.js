/**
 * The dead-code gate's fourth pass: knip tags the gate refuses.
 * - knip leaves an `@internal` export out of its production run and a `@beta` one out of every
 * run, so either hides a finding the way `@public` does. These run the TypeScript parser over
 * throwaway projects, because what counts is where the tag sits: on an export or a member knip
 * tracks, not anywhere the word is written.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { findRefusedTags } from '../src/gates/lib/refused-tags.ts';

const TSCONFIG = {
    compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', noEmit: true },
    include: ['src'],
};

/** A throwaway repo from `{ relPath: body }`; objects are written as JSON. */
function repo(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refused-tags-'));
    for (const [rel, body] of Object.entries({ 'tsconfig.json': TSCONFIG, ...files })) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), typeof body === 'string' ? body : JSON.stringify(body, null, 4));
    }
    return root;
}

const names = (files) => findRefusedTags(repo(files)).map((h) => `${h.file}:${h.line} ${h.name}`);

// ── What is refused ─────────────────────────────────────────────────────────
test('an exported function tagged @internal is refused', () => {
    const found = names({
        'src/a.ts': '/** @internal */\nexport function createClock(): number {\n    return 1;\n}\n',
    });
    assert.deepEqual(found, ['src/a.ts:2 @internal createClock']);
});

test('an exported const tagged @beta is refused', () => {
    assert.deepEqual(names({ 'src/a.ts': '/**\n * Soon.\n * @beta\n */\nexport const limit = 3;\n' }), [
        'src/a.ts:5 @beta limit',
    ]);
});

test('a tagged export list and a tagged default are refused', () => {
    const found = names({
        'src/a.ts':
            'const a = 1;\nconst b = 2;\n/** @internal */\nexport { a, b };\n/** @internal */\nexport default a;\n',
    });
    assert.deepEqual(found, ['src/a.ts:4 @internal a, b', 'src/a.ts:6 @internal default']);
});

test('a tagged member of an exported enum, class or namespace is refused: knip honours the tag there too', () => {
    const found = names({
        'src/a.ts': [
            'export enum Mode {',
            '    On,',
            '    /** @internal */',
            '    Off,',
            '}',
            'export class Store {',
            '    /** @beta */',
            '    reset(): void {}',
            '}',
            'export namespace Clock {',
            '    /** @internal */',
            '    export const frozen = 0;',
            '}',
            '',
        ].join('\n'),
    });
    assert.deepEqual(found, [
        'src/a.ts:4 @internal Mode.Off',
        'src/a.ts:8 @beta Store.reset',
        'src/a.ts:12 @internal Clock.frozen',
    ]);
});

test('an export in a .vue script block is refused at its own line in that file', () => {
    const found = names({
        'src/C.vue':
            '<template>\n    <p />\n</template>\n<script lang="ts">\n/** @internal */\nexport const row = 1;\n</script>\n',
    });
    assert.deepEqual(found, ['src/C.vue:6 @internal row']);
});

// ── What is not ─────────────────────────────────────────────────────────────
test('@public and @alias are allowed: the one opt-out, and a name for a duplicate export', () => {
    const found = names({
        'src/a.ts': '/** @public */\nexport const a = 1;\n/** @alias */\nexport const b = a;\n',
    });
    assert.deepEqual(found, []);
});

test("a TSDoc @internal on a type's property is not refused: knip never reads it", () => {
    const found = names({
        'src/a.ts': 'export type Marker = {\n    /**\n     * @internal\n     */\n    originalTime: unknown;\n};\n',
    });
    assert.deepEqual(found, []);
});

test('a tag on a declaration that is not exported hides nothing, so it is not refused', () => {
    assert.deepEqual(names({ 'src/a.ts': '/** @internal */\nfunction helper(): void {}\nhelper();\n' }), []);
});

test('the word in a string or a line comment is not a tag', () => {
    const found = names({ 'src/a.ts': '// @internal\nexport const note = "/** @internal */";\n' });
    assert.deepEqual(found, []);
});

test('a file no tsconfig includes is not read', () => {
    assert.deepEqual(names({ 'scripts/a.ts': '/** @internal */\nexport const a = 1;\n' }), []);
});
