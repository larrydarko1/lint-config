/**
 * Indexes: every collection has one or says why not, each entry explains itself, a TTL index
 * expires, every index export is applied at boot, and only a migration drops one.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { DriftContext } from '../group.ts';
import type { MongoState } from './options.ts';

export function checkIndexCoverage(
    { collections, indexed, noIndexByDesign, manifest }: MongoState,
    { fail }: DriftContext,
): void {
    // ── 3. Every collection is indexed, or says why not ──────────────────────
    for (const collection of collections) {
        if (indexed.has(collection) || collection in noIndexByDesign) continue;
        fail(
            manifest,
            `'${collection}' has no index and no recorded reason for having none`,
            'Every query against it is a collection scan. That is sometimes correct — a handful of singleton documents addressed by _id needs nothing — but the difference between a decision and an oversight is whether someone wrote it down. Declare an index, or add it to noIndexByDesign with a reason.',
        );
    }
    for (const collection of Object.keys(noIndexByDesign)) {
        if (!indexed.has(collection)) continue;
        fail(
            manifest,
            `'${collection}' is exempted from needing an index, but now has one`,
            'A stale exemption is a rule that has quietly stopped applying to the thing it names. Remove it.',
        );
    }
}

export function checkIndexEntries({ indexes, ttlFields, manifest }: MongoState, { fail }: DriftContext): void {
    // ── 4. Every index entry explains itself, and a TTL index expires ────────
    for (const index of indexes) {
        const keys = Object.keys(index.keys ?? {});
        if (index.why === undefined || index.why === '') {
            fail(
                manifest,
                `the index on ${index.collection} (${keys.join(', ')}) carries no \`why\``,
                'The keys are the what, and TypeScript already shows you that. Which query or constraint the index serves is the part that decays, and the part a reviewer needs in order to know whether it is still earning its place.',
            );
        }
        if (keys.length === 1 && ttlFields.includes(keys[0] ?? '') && index.options?.expireAfterSeconds === undefined) {
            fail(
                manifest,
                `the index on ${index.collection}.${keys[0]} looks like a TTL index but has no expireAfterSeconds`,
                'Without it this is an ordinary date index that silently never deletes anything. The collection grows forever and nothing reports it — the documents are simply still there.',
            );
        }
    }
}

export function checkIndexDrops({ appDirs }: MongoState, { read, fail, root }: DriftContext): void {
    // ── 11. Only a migration drops an index ──────────────────────────────────
    // A drop at boot re-runs on every restart of every replica.
    for (const rel of appDirs.flatMap((dir) => walk(root, dir))) {
        if (!/\.dropIndexe?s?\s*\(/.test(read(rel))) continue;
        fail(
            rel,
            'drops an index',
            'A drop has to happen exactly once, which is the definition of a migration. Applied at startup it runs on every restart of every replica, forever.',
        );
    }
}

export function checkIndexAppliers(
    { indexAppliers, indexExports, manifest }: MongoState,
    { read, fail }: DriftContext,
): void {
    // ── 14. Every index export is actually applied by someone ────────────────
    const unapplied =
        indexAppliers === undefined
            ? []
            : indexExports.filter((name) => !indexAppliers.some((applier) => applier.applies.includes(name)));
    for (const name of unapplied) {
        fail(
            manifest,
            `exports ${name}, which no process applies`,
            'It reads as a declared index and creates nothing. Every environment runs without it, and the first sign is a slow query in production.',
        );
    }
    for (const applier of indexAppliers ?? []) {
        const source = read(applier.file);
        const fn = applier.fn ?? 'ensureIndexes';

        // Blank the declaration first, so defining the applier is not calling it.
        const calls = source.replace(new RegExp(String.raw`function\s+${RegExp.escape(fn)}\s*\(`, 'g'), 'x(');
        if (!new RegExp(String.raw`\b${RegExp.escape(fn)}\s*\(|\.then\(\s*${RegExp.escape(fn)}\s*[),]`).test(calls)) {
            fail(
                applier.file,
                `never calls ${fn}()`,
                'The manifest becomes a document nothing reads, and every fresh environment boots with no indexes at all — fast in development, and a table scan per request on real data.',
            );
        }
        for (const name of applier.applies.filter((exported) => !source.includes(exported))) {
            fail(
                applier.file,
                `does not reference ${name} from ${manifest}`,
                'It is applying something, but not the manifest this gate checks — so the two are free to disagree.',
            );
        }
    }
}

/** Every `.ts` file under a directory, recursively. */
function walk(root: string, dir: string): string[] {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(root, rel);
        return entry.name.endsWith('.ts') ? [rel] : [];
    });
}
