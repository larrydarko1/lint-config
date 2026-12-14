/**
 * MongoDB's drift checks, by domain: the registry (registry.ts), its indexes (indexes.ts), the
 * schema's documentation (documentation.ts), migrate-mongo's migrations (migrations.ts), each
 * service's lifecycle (services.ts) and backups (backups.ts). They run in this file's order, so
 * the problems list in the same order whatever module holds the check. A collection with no
 * index must be listed in `noIndexByDesign` with a reason.
 */
import fs from 'node:fs';
import path from 'node:path';

import { plural } from '../../report.ts';
import { checkBackupHealth } from '../backup-health.ts';
import type { DriftGroup, DriftResult } from '../group.ts';
import { checkChecksums, checkMigrationTests, type MigrationFiles } from '../migration-files.ts';
import { checkBackupScript } from './backups.ts';
import { checkDocumentation } from './documentation.ts';
import { checkIndexAppliers, checkIndexCoverage, checkIndexDrops, checkIndexEntries } from './indexes.ts';
import { checkBootstrap, checkMigrationModules } from './migrations.ts';
import type { MongoDriftOptions, MongoState } from './options.ts';
import { loadRegistry } from './registry.ts';
import { checkClientsClose, checkNoStartupMigration } from './services.ts';

export type { MongoDriftOptions } from './options.ts';

/** Fields whose name says the index is meant to expire documents, not just sort them. */
const DEFAULT_TTL_FIELDS = ['expiresAt', 'expireAt', 'expiresOn'];

/** mongodump's backups, as latest.json counts them. */
const MONGO_DUMP = { dumpTool: 'mongodump', totalField: 'totalDocuments', unit: 'documents' };

export const mongoDrift: DriftGroup<MongoDriftOptions> = {
    notChecked:
        'Whether an index is the RIGHT index for the queries that run, whether a migration is genuinely idempotent against real data, whether a `why` is true, and whether the restore actually works — only running one proves that.',
    anchors: ({ manifest, typesFile, bootstrap, architecture, examplesDir, migrationsDir, testsDir }): string[] => [
        manifest,
        typesFile,
        bootstrap,
        architecture,
        examplesDir,
        migrationsDir,
        testsDir,
    ],
    inspect: async (options, context): Promise<DriftResult> => {
        const settings = {
            ...options,
            collectionsExport: options.collectionsExport ?? 'COLLECTIONS',
            indexExports: options.indexExports ?? ['INDEXES'],
            noIndexByDesign: options.noIndexByDesign ?? {},
            ttlFields: options.ttlFields ?? DEFAULT_TTL_FIELDS,
            appDirs: options.appDirs ?? [],
            services: options.services ?? [],
        };
        const registry = await loadRegistry(settings, context);
        if (registry === null) return { halted: true };

        const state: MongoState = {
            ...settings,
            ...registry,
            indexed: new Set(registry.indexes.map((index) => index.collection)),
            migrationFiles: fs
                .readdirSync(path.join(context.root, settings.migrationsDir))
                .filter((file) => file.endsWith('.js'))
                .sort(),
        };
        checkBootstrap(state, context);
        checkIndexCoverage(state, context);
        checkIndexEntries(state, context);
        checkDocumentation(state, context);
        const files: MigrationFiles = {
            ...state,
            testName: (file): string => `${file.replace(/^\d{14}-/, '').replace(/\.js$/, '')}.test.ts`,
            proves: 'up() does the thing',
        };
        checkMigrationTests(files, context);
        await checkMigrationModules(state, context);
        checkChecksums(files, context);
        checkIndexDrops(state, context);
        checkClientsClose(state, context);
        checkIndexAppliers(state, context);
        checkNoStartupMigration(state, context);
        checkBackupScript(state, context);
        checkBackupHealth(state.backups, MONGO_DUMP, context);

        const { collections, indexes, migrationFiles } = state;
        return {
            halted: false,
            counts: { collections, indexes: indexes.length, migrations: migrationFiles.length },
            summary:
                `${plural(collections.length, 'collection')}, each indexed or exempted, documented and exampled against its real type; ` +
                `${plural(indexes.length, 'index', 'indexes')} each explaining itself; ` +
                `${plural(migrationFiles.length, 'migration')} each tested, forward-only and unchanged since commit.`,
        };
    },
};
