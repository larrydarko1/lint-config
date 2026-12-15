/**
 * The architecture gate, against small layered backends written for each case. A clean
 * full-stack layout passes first, then each rule fails on the one file that breaks it,
 * with its neighbour that passes: a test folder under services/, a command a script runs.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { checkArchitecture, inspectArchitecture } from '../src/gates/architecture.ts';

/** A repository holding `files`, each `rel → body`. */
const project = (t, files) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-architecture-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const [rel, body] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const CLEAN = {
    'package.json': JSON.stringify({ scripts: { 'ci:check': 'larry check' } }),
    'api/src/index.ts': '',
    'api/src/routes/videos.ts': '',
    'api/src/services/media/index.ts': "export * from './media-crud.js';",
    'api/src/services/media/media-crud.ts': '',
    'api/src/services/__tests__/media.test.ts': '',
    'api/src/lib/db.ts': '',
    'api/src/utils/regex.ts': '',
    'worker/package.json': JSON.stringify({ scripts: { nightly: 'tsx src/nightly.ts' } }),
    'worker/src/index.ts': '',
    'worker/src/nightly.ts': '',
    'worker/src/aggregate/index.ts': '',
    'worker/src/aggregate/buckets.ts': '',
    'worker/src/lib/db.ts': '',
    'worker/src/utils/holidays.ts': '',
    'worker/src/__tests__/index.test.ts': '',
    'packages/shared/src/index.ts': '',
};

/** Every problem as `file: what`. */
const found = (root, options = {}) =>
    inspectArchitecture({ root, architecture: 'layered', ...options }).problems.map(
        ({ file, what }) => `${file}: ${what}`,
    );

test('a layered full-stack project laid out as the standard says passes', (t) => {
    const root = project(t, CLEAN);
    assert.deepEqual(found(root), []);
    const { counts } = inspectArchitecture({ root, architecture: 'layered' });
    assert.deepEqual(counts, { domains: 1, jobs: 1, adapters: 0, files: 15 });
});

test('a service module outside a domain folder, and a domain with no index, fail', (t) => {
    const root = project(t, {
        ...CLEAN,
        'api/src/services/history.ts': '',
        'api/src/services/premium/premium-plans.ts': '',
    });
    assert.deepEqual(found(root), [
        'api/src/services/history.ts: a service module outside a domain folder',
        'api/src/services/premium: a domain with no index.ts',
    ]);
});

test('a worker job is a folder with an index, and a loose file is one a script runs', (t) => {
    const root = project(t, {
        ...CLEAN,
        'worker/src/captions.ts': '',
        'worker/src/organize/prices.ts': '',
        // A command the root runs counts as much as the workspace's own.
        'worker/src/backfill.ts': '',
        'package.json': JSON.stringify({ scripts: { backfill: 'node worker/dist/backfill.js' } }),
        'api/src/server.ts': '',
    });
    assert.deepEqual(found(root), [
        'worker/src/organize: a job folder with no index.ts',
        'api/src/server.ts: a loose file in src/ that no script runs',
        'worker/src/captions.ts: a loose file in src/ that no script runs',
    ]);
});

test('a module named helpers, misc or common fails in the backend and the shared package', (t) => {
    const root = project(t, {
        ...CLEAN,
        'api/src/lib/helpers.ts': '',
        'worker/src/utils/misc.ts': '',
        'packages/shared/src/common.ts': '',
        // A name that only contains the word says what it holds.
        'api/src/utils/date-helpers.ts': '',
    });
    assert.deepEqual(found(root), [
        'api/src/lib/helpers.ts: a module named `helpers`',
        'worker/src/utils/misc.ts: a module named `misc`',
        'packages/shared/src/common.ts: a module named `common`',
    ]);
});

test('an api project names its own folders, and a folder named but missing stops the gate', (t) => {
    const root = project(t, {
        'package.json': JSON.stringify({ scripts: {} }),
        'src/index.ts': '',
        'src/services/history.ts': '',
    });
    assert.deepEqual(found(root, { apiDir: 'src', serviceDirs: [], sharedDirs: [] }), [
        'src/services/history.ts: a service module outside a domain folder',
    ]);
    // The defaults read the full-stack layout, which is not there.
    assert.deepEqual(found(root), ['api/src: not found (moved or renamed?)']);
    assert.deepEqual(found(root, { apiDir: 'src', serviceDirs: ['ingestor/src'] }), [
        'ingestor/src: not found (moved or renamed?)',
    ]);
});

test('a project with no backend reads nothing, and says so instead of passing', (t) => {
    const root = project(t, { 'package.json': '{}' });
    assert.deepEqual(inspectArchitecture({ root, architecture: null, database: null }).problems, []);
    const lines = [];
    const log = console.log;
    console.log = (...args) => lines.push(args.join(' '));
    try {
        checkArchitecture({ root, architecture: null, database: null });
    } finally {
        console.log = log;
    }
    assert.match(lines.join('\n'), /nothing read — a project without a backend has no layout to check/);
});

const OWNS = '/**\n * Edits a video.\n *\n * Owns: the edit rules.\n * Does NOT own: storage (VideoStore).\n */\n';

const HEXAGONAL = {
    'package.json': JSON.stringify({ scripts: { 'ci:check': 'larry check' } }),
    'packages/core/package.json': JSON.stringify({
        name: '@app/core',
        exports: './src/index.ts',
        dependencies: { '@app/shared': '*', 'zod': '^4.0.0' },
    }),
    'packages/core/src/index.ts': '',
    'packages/core/src/domain/errors.ts': '',
    'packages/core/src/domain/media/index.ts': '',
    'packages/core/src/domain/media/media-video.ts': '',
    'packages/core/src/application/ports.ts': OWNS,
    'packages/core/src/application/media/index.ts': OWNS,
    'packages/core/src/application/media/edit-video.ts': OWNS,
    'packages/core/src/application/media/ports.ts': OWNS,
    'packages/core/src/utils/slug.ts': '',
    'packages/adapters/src/index.ts': '',
    'packages/adapters/src/mongo/db.ts': '',
    'packages/adapters/src/mongo/video-store.ts': '',
    'packages/adapters/src/memory/video-store.ts': '',
    'api/src/index.ts': '',
    'api/src/config.ts': '',
    'api/src/adapters/http/routes/videos.ts': '',
    'api/src/adapters/socket/gateway.ts': '',
    'worker/src/index.ts': '',
    'worker/src/config.ts': '',
    'worker/src/adapters/queue/edit-video.ts': '',
    'packages/shared/src/index.ts': '',
};

const hexagonal = (root, options = {}) => found(root, { architecture: 'hexagonal', database: 'mongo', ...options });

test('a hexagonal full-stack project laid out as the standard says passes', (t) => {
    const root = project(t, HEXAGONAL);
    assert.deepEqual(hexagonal(root), []);
    const { counts } = inspectArchitecture({ root, architecture: 'hexagonal', database: 'mongo' });
    assert.deepEqual(counts, { domains: 2, jobs: 0, adapters: 2, files: 21 });
    // An object with only "." is the entry alone too.
    const conditions = project(t, {
        ...HEXAGONAL,
        'packages/core/package.json': JSON.stringify({ exports: { '.': { import: './dist/index.js' } } }),
    });
    assert.deepEqual(hexagonal(conditions), []);
});

test("the core holds its two halves, and each half's domains are folders with an index", (t) => {
    const root = project(t, {
        ...HEXAGONAL,
        'packages/core/src/pricing.ts': '',
        'packages/core/src/services/index.ts': '',
        'packages/core/src/domain/money.ts': '',
        'packages/core/src/domain/billing/invoice.ts': '',
        'packages/core/src/application/billing.ts': OWNS,
        'packages/core/src/domain/__tests__/media.test.ts': '',
    });
    assert.deepEqual(hexagonal(root), [
        "packages/core/src/pricing.ts: outside the core's domain/ and application/",
        "packages/core/src/services: outside the core's domain/ and application/",
        'packages/core/src/domain/billing: a domain with no index.ts',
        'packages/core/src/domain/money.ts: a module outside a domain folder',
        'packages/core/src/application/billing.ts: a module outside a domain folder',
    ]);
});

test('every module of the application opens with Owns: and Does NOT own:', (t) => {
    const root = project(t, {
        ...HEXAGONAL,
        'packages/core/src/application/media/edit-video.ts': '/** Edits a video. */\n',
        'packages/core/src/application/media/delete-video.ts': '/**\n * Owns: deleting.\n */\n',
        'packages/core/src/application/media/__tests__/edit-video.test.ts': '',
        'packages/core/src/domain/media/media-video.ts': '',
    });
    assert.deepEqual(hexagonal(root), [
        'packages/core/src/application/media/delete-video.ts: JSDoc header has no `Does NOT own:` line with text after it',
        'packages/core/src/application/media/edit-video.ts: JSDoc header has no `Owns:` or `Does NOT own:` line with text after it',
    ]);
});

test("the core's package.json names no technology, and exports only its entry", (t) => {
    const root = project(t, {
        ...HEXAGONAL,
        'packages/core/package.json': JSON.stringify({
            exports: { '.': './src/index.ts', './domain/*': './src/domain/*.ts' },
            dependencies: { 'mongodb': '^6.0.0', '@aws-sdk/client-s3': '^3.0.0', 'zod': '^4.0.0' },
            devDependencies: { express: '^5.0.0' },
        }),
    });
    assert.deepEqual(hexagonal(root), [
        'packages/core/package.json: the core depends on `mongodb` (dependencies)',
        'packages/core/package.json: the core depends on `@aws-sdk/client-s3` (dependencies)',
        'packages/core/package.json: the core depends on `express` (devDependencies)',
        'packages/core/package.json: `exports` names `./domain/*`',
    ]);
    // The database's drivers come from its rules: pg is technology on Postgres.
    const postgres = project(t, {
        ...HEXAGONAL,
        'packages/adapters/src/postgres/db.ts': '',
        'packages/core/package.json': JSON.stringify({ exports: './src/index.ts', dependencies: { pg: '^8.0.0' } }),
    });
    assert.deepEqual(hexagonal(postgres, { database: 'postgres' }), [
        'packages/core/package.json: the core depends on `pg` (dependencies)',
    ]);
    const open = project(t, { ...HEXAGONAL, 'packages/core/package.json': JSON.stringify({ name: '@app/core' }) });
    assert.deepEqual(hexagonal(open), ['packages/core/package.json: no `exports`']);
    const { 'packages/core/package.json': _manifest, ...none } = HEXAGONAL;
    assert.deepEqual(hexagonal(project(t, none)), ['packages/core/package.json: not found']);
});

test("one outside system per adapter folder, and the database's opens its connection in db.ts", (t) => {
    const root = project(t, { ...HEXAGONAL, 'packages/adapters/src/mappers.ts': '' });
    assert.deepEqual(hexagonal(root), ['packages/adapters/src/mappers.ts: a module outside an adapter folder']);
    const { 'packages/adapters/src/mongo/db.ts': _db, ...noConnection } = HEXAGONAL;
    assert.deepEqual(hexagonal(project(t, noConnection)), [
        'packages/adapters/src/mongo/db.ts: not found: the database adapter opens its connection here',
    ]);
});

test('a process holds its driving adapters, its utils/ and its entry points', (t) => {
    const root = project(t, {
        ...HEXAGONAL,
        'api/src/services/media/index.ts': '',
        'api/src/utils/regex.ts': '',
        'worker/src/lib/db.ts': '',
        'worker/src/backfill.ts': '',
        'packages/core/src/domain/media/helpers.ts': '',
    });
    assert.deepEqual(hexagonal(root), [
        'api/src/services: a folder that is neither adapters/ nor utils/',
        'worker/src/lib: a folder that is neither adapters/ nor utils/',
        'worker/src/backfill.ts: a loose file in src/ that no script runs',
        'packages/core/src/domain/media/helpers.ts: a module named `helpers`',
    ]);
    // A missing core is named, not read as an empty one.
    const { 'packages/core/src/index.ts': _entry, ...rest } = HEXAGONAL;
    const noCore = Object.fromEntries(Object.entries(rest).filter(([rel]) => !rel.startsWith('packages/core/')));
    assert.deepEqual(hexagonal(project(t, noCore)), ['packages/core/src: not found (moved or renamed?)']);
});
