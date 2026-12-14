/**
 * migrate-mongo's migrations: the bootstrap reads the registry's collections, and each
 * migration loads, exports `up()` only and creates no index. Its test and its checksum are
 * checked as every database's are (../migration-files.ts).
 */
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
