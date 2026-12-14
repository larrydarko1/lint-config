/** The options PostgreSQL's drift checks take, and the state each check reads. */
import type { BackupOptions } from '../backup-health.ts';
import type { DbService } from '../group.ts';

export type PostgresDriftOptions = {
    /** The migrations node-pg-migrate runs: `.sql`, or `.ts` to opt out of the transaction. */
    migrationsDir: string;
    testsDir: string;
    /** The committed checksum file that makes a merged migration immutable. */
    checksums: string;
    /** The schema reference doc. */
    architecture: string;
    /** One example row per table, `<table>.json`. */
    examplesDir: string;
    /** kysely-codegen's output, held to the schema the migrations build. */
    typesFile: string;
    /** Each process's module that creates its pool, which bounds every query and every idle transaction. */
    dbModules: string[];
    /** Backup health. Omit in a repo with no backup pipeline — and say so in the shim. */
    backups?: BackupOptions;
    /** Every process that holds a connection, as the shared checks read it too. */
    services?: DbService[];
    /** The backup script, which must dump one moment and fail loudly rather than dump nothing. */
    ops?: { backup?: { file: string } };
};

/** PostgreSQL's options with their defaults filled in, and the migrations on disk. */
export type PostgresState = Omit<PostgresDriftOptions, 'services'> &
    Required<Pick<PostgresDriftOptions, 'services'>> & {
        /** The migration files, sorted as node-pg-migrate runs them. */
        migrationFiles: string[];
    };
