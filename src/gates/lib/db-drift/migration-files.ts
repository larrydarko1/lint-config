/**
 * What every database's migrations owe, whatever runs them: a test each, and a recorded
 * checksum that makes a merged one immutable.
 */
import crypto from 'node:crypto';
import path from 'node:path';

import { toRecord } from '../json.ts';
import type { DriftContext } from './group.ts';

/** The migrations on disk, and how a group names and describes them. */
export type MigrationFiles = {
    /** The migration files, sorted as the runner applies them. */
    migrationFiles: string[];
    migrationsDir: string;
    testsDir: string;
    /** The committed checksum file that makes a merged migration immutable. */
    checksums: string;
    /** A migration's test file name, within `testsDir`. */
    testName: (file: string) => string;
    /** What the test must show the migration does, as the runner names it. */
    proves: string;
};

export function checkMigrationTests(
    { migrationFiles, testsDir, testName, proves }: MigrationFiles,
    { exists, fail }: DriftContext,
): void {
    // ── 8. Every migration has a test ────────────────────────────────────────
    for (const file of migrationFiles) {
        if (exists(path.join(testsDir, testName(file)))) continue;
        fail(
            `${testsDir}/${testName(file)}`,
            'is missing',
            `Migrations run once, against real data, usually under pressure, and are close to impossible to debug afterwards. The test has to prove ${proves} AND that running it twice changes nothing.`,
        );
    }
}

export function checkChecksums(
    { migrationFiles, migrationsDir, checksums }: MigrationFiles,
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
