/**
 * A hexagonal full-stack backend: the roles its core and adapters add, and the api's rules
 * re-pointed at its driving adapters. Each config is built by `larry()` from a scratch
 * root's larry.config.ts, and each file's resolved rules run alone, untyped.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript-eslint';

import { fullstackLayout, larry } from '../src/eslint/index.ts';
import { fullstackStandards } from '../src/eslint/fullstack/index.ts';
import { larryPlugin } from '../src/eslint/rules/larry-plugin.ts';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A scratch root holding `files`, each `rel → body`. */
const rootWith = (files) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-hexagonal-'));
    roots.push(root);
    for (const [rel, body] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const HEXAGONAL = "export default { family: 'fullstack', architecture: 'hexagonal' };\n";
const RULES = [
    'no-restricted-imports',
    '@typescript-eslint/no-restricted-imports',
    'no-restricted-syntax',
    'no-process-env',
    'no-console',
];

/** The rules `code` trips at `file`, by line: those ESLint resolves for the file, run alone. */
const lint = async (config, root, file, code) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const resolved = await eslint.calculateConfigForFile(`${root}/${file}`);
    const rules = Object.fromEntries(
        Object.entries(resolved.rules).filter(([id]) => RULES.includes(id) || id.startsWith('larry/')),
    );
    const messages = new Linter({ cwd: root }).verify(
        code,
        {
            files: ['**/*.ts'],
            plugins: { 'larry': larryPlugin, '@typescript-eslint': ts.plugin },
            languageOptions: { parser: ts.parser, sourceType: 'module' },
            rules,
        },
        `${root}/${file}`,
    );
    assert.equal(
        messages.find(({ fatal }) => fatal === true),
        undefined,
    );
    return messages.map(({ line, ruleId }) => `${line} ${ruleId}`);
};

const fullstack = (root) => larry({ preset: 'fullstack', rootDir: root, standards: fullstackStandards() });
const hexRoot = rootWith({ 'larry.config.ts': HEXAGONAL });
const hex = fullstack(hexRoot);
const layeredRoot = rootWith({ 'larry.config.ts': "export default { family: 'fullstack' };\n" });
const layered = fullstack(layeredRoot);

test('a hexagonal backend adds its core and adapters as Node workspaces, and a layered one has neither', async () => {
    const { workspaces, backend } = fullstackLayout({}, 'hexagonal');
    assert.equal(workspaces.core, 'packages/core');
    assert.equal(workspaces.adapters, 'packages/adapters');
    assert.ok(backend.includes('packages/core/src/**/*.ts'));
    assert.equal(fullstackLayout({}, 'layered').workspaces.core, undefined);
    // Node's globals reach the core's code only where the core is a role.
    const globalsOf = async (config, root) =>
        (
            await new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root }).calculateConfigForFile(
                `${root}/packages/core/src/domain/media/media-video.ts`,
            )
        ).languageOptions.globals ?? {};
    assert.ok('process' in (await globalsOf(hex, hexRoot)));
    assert.ok(!('process' in (await globalsOf(layered, layeredRoot))));
    // A project moves them like any role.
    assert.equal(fullstackLayout({ core: 'core' }, 'hexagonal').workspaces.core, 'core');
});

test('a layered backend that names a core or adapters is refused, and a hexagonal one must give them a src/', () => {
    assert.throws(
        () => larry({ preset: 'fullstack', rootDir: layeredRoot, workspaces: { core: 'packages/core' } }),
        /names 'core', a hexagonal backend's role, but larry.config.ts builds this one layered/,
    );
    const workspaces = ['frontend', 'api', 'worker', 'packages/shared', 'packages/core', 'packages/adapters'];
    const files = {
        'package.json': JSON.stringify({ workspaces }),
        ...Object.fromEntries(workspaces.map((dir) => [`${dir}/src/index.ts`, ''])),
    };
    // Every workspace has its role, so the guard passes.
    fullstack(rootWith({ ...files, 'larry.config.ts': HEXAGONAL }));
    // Built layered, the core and the adapters are workspaces nothing gives a role.
    assert.throws(
        () => fullstack(rootWith({ ...files, 'larry.config.ts': "export default { family: 'fullstack' };\n" })),
        /'packages\/core' is a workspace with a src\/ but has no role/,
    );
    const noAdapters = Object.fromEntries(
        Object.entries(files).filter(([rel]) => !rel.startsWith('packages/adapters/')),
    );
    assert.throws(
        () => fullstack(rootWith({ ...noAdapters, 'larry.config.ts': HEXAGONAL })),
        /names 'packages\/adapters', which has no src\//,
    );
});

test("the api's rules follow it into its driving adapters", async () => {
    const readsQuery = 'export const page = (req) => req.query.page;';
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/http/routes/videos.ts', readsQuery), [
        '1 no-restricted-syntax',
    ]);
    // validate() reads the query so that no route has to.
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/http/middleware/validate.ts', readsQuery), []);
    const answers = "export const fail = (res) => res.status(404).json({ error: 'NOT_FOUND' });";
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/http/routes/videos.ts', answers), [
        '1 no-restricted-syntax',
    ]);
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/http/middleware/error-handler.ts', answers), []);
    const event = "export const send = (socket) => socket.emit('videoReady', {});";
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/socket/gateway.ts', event), ['1 no-restricted-syntax']);
});

test('each process reads the environment in its src/config.ts, beside its composition root', async () => {
    const reads = 'export const config = envSchema.parse(process.env);';
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/config.ts', reads), []);
    assert.deepEqual(await lint(hex, hexRoot, 'worker/src/config.ts', reads), []);
    assert.deepEqual(await lint(hex, hexRoot, 'packages/core/src/application/config.ts', reads), ['1 no-process-env']);
    assert.deepEqual(await lint(layered, layeredRoot, 'worker/src/config.ts', reads), ['1 no-process-env']);
});

test("the core's AppError takes its message second, since it has no status", async () => {
    const wraps = [
        'export const run = async (load) => {',
        "    try { return await load(); } catch (err) { throw new AppError('LOAD_FAILED', err.message); }",
        '};',
    ].join('\n');
    assert.deepEqual(await lint(hex, hexRoot, 'packages/core/src/application/media/load.ts', wraps), []);
    assert.deepEqual(await lint(hex, hexRoot, 'packages/adapters/src/mongo/video-store.ts', wraps), []);
    assert.deepEqual(await lint(hex, hexRoot, 'api/src/adapters/http/routes/videos.ts', wraps), []);
    // Layered, the second argument is the code, which reaches the client.
    assert.deepEqual(await lint(layered, layeredRoot, 'api/src/services/media/load.ts', wraps), [
        '2 larry/no-caught-message-leak',
    ]);
    const logs = "export const log = (logger) => console.log('started');";
    assert.deepEqual(await lint(hex, hexRoot, 'packages/core/src/application/media/start.ts', logs), ['1 no-console']);
});

test("the database's driver loads in its adapter's folder, and nowhere else", async () => {
    const root = rootWith({
        'larry.config.ts': "export default { family: 'fullstack', architecture: 'hexagonal', database: 'postgres' };\n",
    });
    const config = fullstack(root);
    const opens = "import pg from 'pg';";
    const ruleOf = '@typescript-eslint/no-restricted-imports';
    assert.deepEqual(await lint(config, root, 'packages/adapters/src/postgres/db.ts', opens), []);
    assert.deepEqual(await lint(config, root, 'packages/adapters/src/postgres/video-store.ts', opens), []);
    assert.deepEqual(await lint(config, root, 'packages/adapters/src/s3/object-store.ts', opens), [`1 ${ruleOf}`]);
    assert.deepEqual(await lint(config, root, 'packages/core/src/application/media/edit-video.ts', opens), [
        `1 ${ruleOf}`,
    ]);
    assert.deepEqual(await lint(config, root, 'api/src/index.ts', opens), [`1 ${ruleOf}`]);
});

test("kysely-codegen's types sit beside the database adapter, which ESLint skips there and not at the root", async () => {
    const root = rootWith({
        'larry.config.ts': "export default { family: 'fullstack', architecture: 'hexagonal', database: 'postgres' };\n",
    });
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: fullstack(root), cwd: root });
    assert.equal(await eslint.isPathIgnored(`${root}/packages/adapters/src/postgres/types.generated.ts`), true);
    assert.equal(await eslint.isPathIgnored(`${root}/db/types.generated.ts`), false);
});

const IMPORTS = '@typescript-eslint/no-restricted-imports';

test('the core names nothing outside itself, its types included', async () => {
    const root = rootWith({
        'larry.config.ts': "export default { family: 'fullstack', architecture: 'hexagonal', database: 'postgres' };\n",
    });
    const config = fullstack(root);
    const useCase = 'packages/core/src/application/media/edit-video.ts';
    // In an adapter a driver's type crosses, since it is erased; in the core the name is the problem.
    const poolType = "import type { Pool } from 'pg';";
    assert.deepEqual(await lint(config, root, useCase, poolType), [`1 ${IMPORTS}`]);
    assert.deepEqual(await lint(config, root, 'packages/adapters/src/s3/object-store.ts', poolType), []);
    for (const technology of ['mongodb', 'express', 'bullmq', '@aws-sdk/client-s3']) {
        const named = `import type { Thing } from '${technology}';`;
        assert.deepEqual(await lint(config, root, useCase, named), [`1 ${IMPORTS}`], technology);
    }
    assert.deepEqual(await lint(config, root, useCase, "import { ERROR_CODES } from '@app/shared';"), []);

    const escapes = "import { createMemoryVideoStore } from '../../../../adapters/src/memory/index.js';";
    assert.deepEqual(await lint(config, root, useCase, escapes), ['1 larry/import-within']);
    const deep = "import { canEdit } from '../../domain/media/media-video.js';";
    assert.deepEqual(await lint(config, root, useCase, deep), ['1 larry/domain-entry']);
    const entry =
        "import { canEdit } from '../../domain/media/index.js';\nimport type { VideoStore } from './ports.js';";
    assert.deepEqual(await lint(config, root, useCase, entry), []);
});

test('the domain imports neither the application nor anything that waits', async () => {
    const rule = 'packages/core/src/domain/media/media-video.ts';
    const upward = "import type { VideoStore } from '../../application/media/index.js';";
    assert.deepEqual(await lint(hex, hexRoot, rule, upward), ['1 larry/import-within']);
    const pure = "import { AppError } from '../errors.js';\nimport { slug } from '../../utils/slug.js';";
    assert.deepEqual(await lint(hex, hexRoot, rule, pure), []);
    const waits = [
        'export const load = async (id: string) => id;',
        'export function later(): Promise<number> { return Promise.resolve(1); }',
        'export const each = (rows) => { for await (const row of rows) row; };',
    ].join('\n');
    assert.deepEqual(await lint(hex, hexRoot, rule, waits), [
        '1 no-restricted-syntax',
        '2 no-restricted-syntax',
        '2 no-restricted-syntax',
        '3 no-restricted-syntax',
    ]);
    // A use case is where the waiting happens.
    const useCase = 'packages/core/src/application/media/edit-video.ts';
    assert.deepEqual(await lint(hex, hexRoot, useCase, 'export const load = async (id: string) => id;'), []);
    // So is a layered project's domain folder, which is no part of this.
    assert.deepEqual(await lint(layered, layeredRoot, rule, 'export const load = async (id: string) => id;'), []);

    const index = 'packages/core/src/domain/media/index.ts';
    assert.deepEqual(await lint(hex, hexRoot, index, 'export const LIMIT = 20;'), ['1 larry/reexport-only']);
    const utils = 'packages/core/src/utils/slug.ts';
    assert.deepEqual(await lint(hex, hexRoot, utils, "import { canEdit } from '../domain/media/index.js';"), [
        '1 larry/import-within',
    ]);
});

test('an adapter never imports another, nor a path into another workspace', async () => {
    const driven = 'packages/adapters/src/mongo/video-store.ts';
    assert.deepEqual(await lint(hex, hexRoot, driven, "import { s3 } from '../s3/index.js';"), [
        '1 larry/domain-entry',
    ]);
    const intoCore = "import { AppError } from '../../../core/src/domain/errors.js';";
    assert.deepEqual(await lint(hex, hexRoot, driven, intoCore), ['1 larry/import-within']);
    const own = "import { toVideo } from './video-rows.js';\nimport { AppError } from '@app/core';";
    assert.deepEqual(await lint(hex, hexRoot, driven, own), []);
    const entry = "export { createMongoVideoStore } from './mongo/video-store.js';";
    assert.deepEqual(await lint(hex, hexRoot, 'packages/adapters/src/index.ts', entry), []);

    const route = 'api/src/adapters/http/routes/videos.ts';
    assert.deepEqual(await lint(hex, hexRoot, route, "import { notify } from '../../socket/index.js';"), [
        '1 larry/domain-entry',
    ]);
    // The config and the logger are handed in by the composition root, never imported back.
    assert.deepEqual(await lint(hex, hexRoot, route, "import { config } from '../../../config.js';"), [
        '1 larry/import-within',
    ]);
    assert.deepEqual(await lint(hex, hexRoot, route, "import { validate } from '../middleware/validate.js';"), []);
    const root = 'api/src/index.ts';
    assert.deepEqual(await lint(hex, hexRoot, root, "import { videos } from './adapters/http/routes/videos.js';"), []);
    assert.deepEqual(
        await lint(hex, hexRoot, root, "import { makeEditVideo } from '../../packages/core/src/index.js';"),
        ['1 larry/import-within'],
    );
});

test('a driving adapter loads its entry technology, never a store', async () => {
    const middleware = 'api/src/adapters/http/middleware/rate-limit.ts';
    assert.deepEqual(await lint(hex, hexRoot, middleware, "import { Redis } from 'ioredis';"), [`1 ${IMPORTS}`]);
    assert.deepEqual(await lint(hex, hexRoot, middleware, "import type { Redis } from 'ioredis';"), []);
    const route = 'api/src/adapters/http/routes/videos.ts';
    assert.deepEqual(await lint(hex, hexRoot, route, "import { ObjectId } from 'mongodb';"), [`1 ${IMPORTS}`]);
    assert.deepEqual(await lint(hex, hexRoot, route, "import { S3Client } from '@aws-sdk/client-s3';"), [
        `1 ${IMPORTS}`,
    ]);
    const queue = 'worker/src/adapters/queue/edit-video.ts';
    assert.deepEqual(await lint(hex, hexRoot, queue, "import { Worker } from 'bullmq';"), []);
    assert.deepEqual(await lint(hex, hexRoot, queue, "import { Redis } from 'ioredis';"), [`1 ${IMPORTS}`]);
});
