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
    assert.deepEqual(counts, { domains: 1, jobs: 1, files: 15 });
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

test('a hexagonal backend is not read yet, and says so instead of passing', (t) => {
    const root = project(t, { ...CLEAN, 'api/src/services/history.ts': '' });
    assert.deepEqual(inspectArchitecture({ root, architecture: 'hexagonal' }).problems, []);
    const lines = [];
    const log = console.log;
    console.log = (...args) => lines.push(args.join(' '));
    try {
        checkArchitecture({ root, architecture: 'hexagonal' });
    } finally {
        console.log = log;
    }
    assert.match(lines.join('\n'), /nothing read — the folder layout of a hexagonal backend is not checked yet/);
});
