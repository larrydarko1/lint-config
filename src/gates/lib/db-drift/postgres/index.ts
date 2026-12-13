/**
 * PostgreSQL's drift checks. The migrations are the schema's one definition site, so the
 * checks replay them (schema.ts) and hold everything else to the result: the keys (keys.ts),
 * the docs (documentation.ts), the generated types (types.ts). Then each process's pool and
 * lifecycle (services.ts) and the backups (backups.ts). They run in this file's order, so the
 * problems list in the same order whatever module holds the check.
 */
import fs from 'node:fs';
import path from 'node:path';

import { plural } from '../../report.ts';
import { checkBackupHealth } from '../backup-health.ts';
import type { DriftGroup, DriftResult } from '../group.ts';
import { checkChecksums, checkMigrationTests, type MigrationFiles } from '../migration-files.ts';
import { checkBackupScript } from './backups.ts';
import { checkDocumentation } from './documentation.ts';
import { checkKeys } from './keys.ts';
import { checkMigrationText, checkStatements, parseMigrations } from './migrations.ts';
import type { PostgresDriftOptions, PostgresState } from './options.ts';
import { replaySchema } from './schema.ts';
import { checkServices, checkTimeouts } from './services.ts';
import { checkGeneratedTypes } from './types.ts';

export type { PostgresDriftOptions } from './options.ts';

/** `node-pg-migrate create --migration-filename-format utc`: the UTC time to the millisecond, then the name. */
const MIGRATION_NAME = /^(\d{17})_([a-z0-9]+(?:-[a-z0-9]+)*)\.(sql|ts)$/;

/** pg_dump's backups, as latest.json counts them. */
const PG_DUMP = { dumpTool: 'pg_dump', totalField: 'totalRows', unit: 'rows' };

export const postgresDrift: DriftGroup<PostgresDriftOptions> = {
    notChecked:
        'Whether an index is the RIGHT index for the queries that run, whether a CHECK constraint says what the data means, whether a migration is genuinely idempotent against real data, whether the live database matches the migrations the gate replays, and whether the restore actually works — only running one proves that.',
    anchors: ({ typesFile, architecture, examplesDir, migrationsDir, testsDir, dbModules }): string[] => [
        typesFile,
        architecture,
        examplesDir,
        migrationsDir,
        testsDir,
        ...dbModules,
    ],
    inspect: async (options, context): Promise<DriftResult> => {
        const { fail } = context;
        // node-pg-migrate skips dotfiles, the checksum record among them.
        const onDisk = fs
            .readdirSync(path.join(context.root, options.migrationsDir))
            .filter((file) => !file.startsWith('.'))
            .sort();

        // ── 0. Every file is a migration node-pg-migrate orders by time ──────
        for (const file of onDisk.filter((name) => !MIGRATION_NAME.test(name))) {
            fail(
                `${options.migrationsDir}/${file}`,
                'is not named like a migration (`<17-digit UTC time>_<kebab-name>.sql`)',
                'node-pg-migrate runs every file in the folder, in the order of the number in front. Create each with `node-pg-migrate create <name> --migration-filename-format utc --migration-file-language sql`, so the number is the time it was written and one format orders them all.',
            );
        }
        const state: PostgresState = {
            ...options,
            services: options.services ?? [],
            migrationFiles: onDisk.filter((name) => MIGRATION_NAME.test(name)),
        };

        checkMigrationText(state, context);
        const parsed = await parseMigrations(state, context);
        checkStatements(parsed, state, context);
        const schema = replaySchema(
            parsed.flatMap(({ file, statements }) => (statements ?? []).map((node) => ({ node, file }))),
        );
        // A migration that does not parse leaves the schema unknown, so nothing is held to it.
        if (parsed.every((migration) => migration.statements !== null)) {
            checkKeys(schema, state, context);
            checkDocumentation(schema, state, context);
            checkGeneratedTypes(schema, state, context);
        }

        const files: MigrationFiles = {
            ...state,
            testName: (file): string => `${file.replace(MIGRATION_NAME, '$2')}.test.ts`,
            proves: 'it does the thing',
        };
        checkMigrationTests(files, context);
        checkChecksums(files, context);
        checkTimeouts(parsed, state, context);
        checkServices(state, context);
        checkBackupScript(state, context);
        checkBackupHealth(state.backups, PG_DUMP, context);

        const foreignKeys = [...schema.values()].reduce((sum, table) => sum + table.foreignKeys.length, 0);
        return {
            halted: false,
            summary:
                `${plural(schema.size, 'table')}, each keyed, documented, exampled and typed as the migrations build it; ` +
                `${plural(foreignKeys, 'foreign key')} each indexed, with its ON DELETE written out; ` +
                `${plural(state.migrationFiles.length, 'migration')} each parsed, tested, forward-only and unchanged since commit.`,
        };
    },
};
