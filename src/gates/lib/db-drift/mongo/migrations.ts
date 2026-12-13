/**
 * migrate-mongo's migrations: the bootstrap reads the registry's collections, and each
 * migration is tested, loads, exports `up()` only, creates no index, and is unchanged since
 * it was committed.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { stringAt, toRecord } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import type { MongoState } from './options.ts';

export function checkBootstrap(
    { bootstrap, collectionsExport, manifestSpecifier, manifest }: MongoState,
    { read, fail }: DriftContext,
): void {
    // ── 2. The bootstrap migration tracks the registry ───────────────────────
    const source = read(bootstrap);
    const imports = new RegExp(
        `${RegExp.escape(collectionsExport)}[\\s\\S]*?from '${RegExp.escape(manifestSpecifier)}'`,
    );
    if (/const [A-Z_]*COLLECTIONS\s*=\s*\[/.test(source)) {
        fail(
            bootstrap,
            'declares its own collection list',
            `A fresh database gets its collections from this migration. A second copy of the list is exactly the drift this gate exists for — import ${collectionsExport} from ${manifest} instead.`,
        );
    } else if (!imports.test(source)) {
        fail(
            bootstrap,
            `does not import ${collectionsExport} from '${manifestSpecifier}'`,
            'A fresh database gets its collections from this migration, so it has to read the same list the running app does rather than a list of its own.',
        );
    }
}

export function checkMigrationTests({ migrationFiles, testsDir }: MongoState, { exists, fail }: DriftContext): void {
    // ── 8. Every migration has a test ────────────────────────────────────────
    for (const file of migrationFiles) {
        const testName = `${file.replace(/^\d{14}-/, '').replace(/\.js$/, '')}.test.ts`;
        if (exists(path.join(testsDir, testName))) continue;
        fail(
            `${testsDir}/${testName}`,
            'is missing',
            'Migrations run once, against real data, usually under pressure, and are close to impossible to debug afterwards. The test has to prove up() does the thing AND that running it twice changes nothing.',
        );
    }
}

export async function checkMigrationModules(
    { migrationFiles, migrationsDir, manifest }: MongoState,
    { read, fail, root }: DriftContext,
): Promise<void> {
    // ── 9. Every migration loads, exports up(), and nothing else ─────────────
    for (const file of migrationFiles) {
        const rel = `${migrationsDir}/${file}`;
        const source = read(rel);

        if (!/^\d{14}-[a-z0-9-]+\.js$/.test(file)) {
            fail(
                rel,
                'is not named <14-digit timestamp>-<kebab-name>.js',
                'migrate-mongo orders migrations by filename. One that does not sort runs in an order nobody chose.',
            );
        }
        if (/\.createIndex\s*\(/.test(source)) {
            fail(
                rel,
                'creates an index',
                `Indexes have one definition site — ${manifest} — and are applied at boot, where createIndex is a no-op if the index exists. Creating one here as well is a second source of truth, and the two will drift.`,
            );
        }

        try {
            const mod = toRecord(await import(pathToFileURL(path.join(root, rel)).href));
            if (typeof mod['up'] !== 'function') {
                fail(
                    rel,
                    'does not export an up() function',
                    'migrate-mongo has nothing to run, and will say so only when someone deploys.',
                );
            }
            if (mod['down'] !== undefined) {
                fail(
                    rel,
                    'exports a down()',
                    'Migrations are forward-only. A reversal that loses data is not a rollback — it is a second, unreviewed, untested migration that runs during an incident. To undo a migration, write a new forward one that corrects the state.',
                );
            }
        } catch (err) {
            const code = stringAt(err, 'code');
            const message = err instanceof Error ? err.message : String(err);
            fail(
                rel,
                `fails to import under plain Node (${code ?? 'error'})`,
                `migrate-mongo would fail the same way, at deploy time. ${message.split('\n')[0]}`,
            );
        }
    }
}

export function checkChecksums(
    { migrationFiles, migrationsDir, checksums }: MongoState,
    { read, exists, fail }: DriftContext,
): void {
    // ── 10. A merged migration is immutable ──────────────────────────────────
    const hash = (file: string): string =>
        crypto
            .createHash('sha256')
            .update(read(path.join(migrationsDir, file)))
            .digest('hex');

    if (!exists(checksums)) {
        fail(
            checksums,
            'is missing',
            'It is the record of what each migration looked like when it was committed. Without it, an edit to an already-applied migration is undetectable.',
        );
    } else {
        const recorded = toRecord(JSON.parse(read(checksums)));

        for (const file of migrationFiles) {
            if (!(file in recorded)) {
                fail(
                    `${migrationsDir}/${file}`,
                    'has no recorded checksum',
                    'If it is new, re-baseline the checksum file in the same commit that adds it.',
                );
            } else if (recorded[file] !== hash(file)) {
                fail(
                    `${migrationsDir}/${file}`,
                    'has been modified since it was committed',
                    'A migration that has already run in an environment cannot be changed: editing it does nothing there, while desynchronising it from every environment that has not run it yet. Write a new forward migration. (If it has genuinely never been applied anywhere, re-baseline it.)',
                );
            }
        }
        for (const file of Object.keys(recorded)) {
            if (migrationFiles.includes(file)) continue;
            fail(
                checksums,
                `records ${file}, which no longer exists`,
                'A merged migration must never be deleted — an environment that has not run it yet now never will, and its schema silently diverges.',
            );
        }
    }
}
