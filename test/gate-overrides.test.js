/**
 * The overrides gate's decision, against invented manifests and lockfiles.
 * - Driven through `inspectOverrides`: the question "would deleting this override change
 * anything?" is answered from the lockfile alone, so no install is needed to test it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { inspectOverrides } from '../src/gates/overrides.ts';

/** A lockfile whose root asks for `rootDeps`, holding `packages` besides. */
const lock = (packages, rootDeps = {}) => ({
    lockfileVersion: 3,
    packages: { '': { name: 'app', dependencies: rootDeps }, ...packages },
});

const manifest = (overrides, dependencies = {}) => ({ name: 'app', dependencies, overrides });

const ENTRY = {
    package: 'left-pad',
    reason: 'GHSA-1111: old-parent pulls left-pad 1, fixed only in 2. Delete when old-parent moves to 2.',
    expires: '2027-01-01',
};

/** old-parent asks for left-pad 1; the override forces 2. */
const LIVE = lock({
    'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': '^1.0.0' } },
    'node_modules/left-pad': { version: '2.0.1' },
});

const inspect = (input) => inspectOverrides({ allowlist: [ENTRY], today: '2026-12-01', ...input });
const whats = (result) => result.problems.map((p) => p.what).join('\n');

// ── The baseline ─────────────────────────────────────────────────────────────

test('no overrides and no allowlist have nothing to say, lockfile or not', () => {
    const result = inspectOverrides({ manifest: { name: 'app' } });
    assert.deepEqual(result.problems, []);
    assert.equal(result.active, 0);
});

test('an override some package would not pick on its own is live, and passes with its entry', () => {
    const result = inspect({ manifest: manifest({ 'left-pad': '^2.0.1' }), lockfile: LIVE });
    assert.deepEqual(result.problems, []);
    assert.equal(result.active, 1);
});

// ── The record ───────────────────────────────────────────────────────────────

test('NEGATIVE: an override with no entry fails', () => {
    const result = inspect({ manifest: manifest({ 'left-pad': '^2.0.1' }), lockfile: LIVE, allowlist: [] });
    assert.match(whats(result), /`overrides` forces left-pad with no entry/);
});

test('NEGATIVE: an entry with no override fails', () => {
    const result = inspect({ manifest: manifest({}), lockfile: LIVE });
    assert.match(whats(result), /the allowlist names left-pad, which package\.json's `overrides` does not/);
});

test('NEGATIVE: an entry missing a field fails, naming the field', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: LIVE,
        allowlist: [{ package: 'left-pad', reason: '', expires: '2027-01-01' }],
    });
    assert.match(whats(result), /allowlist entry 1 \(left-pad\) is missing: reason/);
});

test('NEGATIVE: an entry past its review date fails, quoting its reason; on the date it still passes', () => {
    const live = { manifest: manifest({ 'left-pad': '^2.0.1' }), lockfile: LIVE };
    assert.deepEqual(inspect({ ...live, today: '2027-01-01' }).problems, []);
    const late = inspect({ ...live, today: '2027-01-02' });
    assert.match(whats(late), /the override of left-pad was due for review on 2027-01-01/);
    assert.match(late.problems[0].why, /Delete when old-parent moves to 2/);
});

// ── Staleness ────────────────────────────────────────────────────────────────

test('NEGATIVE: an override of a package no longer in the tree is stale', () => {
    // The parent dropped the dependency, so npm pruned it.
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: lock({ 'node_modules/old-parent': { version: '4.0.0' } }),
    });
    assert.match(whats(result), /left-pad: "\^2\.0\.1" is stale: left-pad is no longer in the tree/);
});

test('NEGATIVE: once every parent asks for a range inside the forced one, the override is stale', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: lock({
            'node_modules/old-parent': { version: '4.0.0', dependencies: { 'left-pad': '^2.1.0' } },
            'node_modules/other': { version: '1.0.0', dependencies: { 'left-pad': '2.0.5' } },
            'node_modules/left-pad': { version: '2.1.0' },
        }),
    });
    assert.match(whats(result), /already asks for a range inside it \(old-parent \^2\.1\.0, other 2\.0\.5\)/);
    assert.equal(result.active, 0);
});

test('one parent still on the old range keeps the override live', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: lock({
            'node_modules/new-parent': { version: '1.0.0', dependencies: { 'left-pad': '^2.1.0' } },
            'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': '^1.0.0' } },
            'node_modules/left-pad': { version: '2.1.0' },
        }),
    });
    assert.deepEqual(result.problems, []);
});

test('an override that pins below what a parent allows is live: it holds back a version npm would pick', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '2.0.1' }),
        lockfile: lock({
            'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': '^2.0.0' } },
            'node_modules/left-pad': { version: '2.0.1' },
        }),
    });
    assert.deepEqual(result.problems, []);
    assert.equal(result.active, 1);
});

test('a parent nested under another keeps its own range, and is read like a hoisted one', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: lock({
            'node_modules/top': { version: '1.0.0', dependencies: { 'old-parent': '^3.0.0' } },
            'node_modules/top/node_modules/old-parent': {
                version: '3.0.0',
                dependencies: { 'left-pad': '^1.0.0' },
            },
            'node_modules/left-pad': { version: '2.0.1' },
        }),
    });
    assert.deepEqual(result.problems, []);
});

test('an optional peer is no ask; a required peer is', () => {
    const peer = (optional) =>
        inspect({
            manifest: manifest({ 'left-pad': '^2.0.1' }),
            lockfile: lock({
                'node_modules/new-parent': { version: '1.0.0', dependencies: { 'left-pad': '^2.1.0' } },
                'node_modules/plugin': {
                    version: '1.0.0',
                    peerDependencies: { 'left-pad': '^1.0.0' },
                    ...(optional ? { peerDependenciesMeta: { 'left-pad': { optional: true } } } : {}),
                },
                'node_modules/left-pad': { version: '2.1.0' },
            }),
        });
    assert.match(whats(peer(true)), /is stale/);
    assert.deepEqual(peer(false).problems, []);
});

test("the project's own devDependencies count as an ask", () => {
    const tree = { 'node_modules/left-pad': { version: '2.0.1' } };
    const root = lock(tree);
    root.packages[''].devDependencies = { 'left-pad': '^1.0.0' };
    assert.deepEqual(inspect({ manifest: manifest({ 'left-pad': '^2.0.1' }), lockfile: root }).problems, []);
});

// ── The forms npm accepts ────────────────────────────────────────────────────

test('a version selector limits the override to the parents asking inside it', () => {
    const entry = { ...ENTRY, package: 'left-pad@^1' };
    const tree = (range) =>
        lock({
            'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': range } },
            'node_modules/modern': { version: '1.0.0', dependencies: { 'left-pad': '^3.0.0' } },
            'node_modules/left-pad': { version: '3.0.0' },
        });
    const overrides = manifest({ 'left-pad@^1': '1.3.1' });
    assert.deepEqual(inspect({ manifest: overrides, lockfile: tree('^1.0.0'), allowlist: [entry] }).problems, []);
    const gone = inspect({ manifest: overrides, lockfile: tree('^3.0.0'), allowlist: [entry] });
    assert.match(whats(gone), /left-pad@\^1: "1\.3\.1" is stale: nothing in the tree depends on left-pad/);
});

test('NEGATIVE: a nested override is stale once its parent leaves the tree, whatever else asks for the target', () => {
    const entry = { ...ENTRY, package: 'old-parent' };
    const result = inspect({
        manifest: manifest({ 'old-parent': { 'left-pad': '^2.0.1' } }),
        lockfile: lock({
            'node_modules/elsewhere': { version: '1.0.0', dependencies: { 'left-pad': '^1.0.0' } },
            'node_modules/left-pad': { version: '1.3.0' },
        }),
        allowlist: [entry],
    });
    assert.match(whats(result), /old-parent > left-pad: "\^2\.0\.1" is stale: old-parent is no longer in the tree/);
});

test('"." in an object overrides the key itself, beside its nested overrides', () => {
    const entry = { ...ENTRY, package: 'old-parent' };
    const result = inspect({
        manifest: manifest({ 'old-parent': { '.': '3.0.1', 'left-pad': '^2.0.1' } }),
        lockfile: lock({
            'node_modules/app-dep': { version: '1.0.0', dependencies: { 'old-parent': '^3.1.0' } },
            'node_modules/old-parent': { version: '3.0.1', dependencies: { 'left-pad': '^1.0.0' } },
            'node_modules/left-pad': { version: '2.0.1' },
        }),
        allowlist: [entry],
    });
    // ^3.1.0 does not admit 3.0.1, so neither override is stale.
    assert.deepEqual(result.problems, []);
    assert.equal(result.active, 2);
});

test('"$name" means the range the project itself asks for', () => {
    const overrides = { ...manifest({ 'left-pad': '$left-pad' }, { 'left-pad': '^2.0.1' }) };
    const tree = (range) =>
        lock(
            {
                'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': range } },
                'node_modules/left-pad': { version: '2.0.1' },
            },
            { 'left-pad': '^2.0.1' },
        );
    assert.deepEqual(inspect({ manifest: overrides, lockfile: tree('^1.0.0') }).problems, []);
    assert.match(whats(inspect({ manifest: overrides, lockfile: tree('^2.0.0 >=2.0.1') })), /is stale/);
});

test('a parent asking for something that is not a range (a git URL) keeps the override live', () => {
    const result = inspect({
        manifest: manifest({ 'left-pad': '^2.0.1' }),
        lockfile: lock({
            'node_modules/old-parent': { version: '3.0.0', dependencies: { 'left-pad': 'github:someone/left-pad' } },
            'node_modules/left-pad': { version: '2.0.1' },
        }),
    });
    assert.deepEqual(result.problems, []);
});

test('a value that is not a range is listed as not judged, never failed', () => {
    const result = inspect({ manifest: manifest({ 'left-pad': 'npm:@fork/left-pad@2.0.1' }), lockfile: LIVE });
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.unjudged, ['left-pad']);
});

test('NEGATIVE: overrides with no lockfile fail: nothing was checked', () => {
    const result = inspect({ manifest: manifest({ 'left-pad': '^2.0.1' }) });
    assert.match(whats(result), /there is no npm lockfile to check the overrides against/);
});
