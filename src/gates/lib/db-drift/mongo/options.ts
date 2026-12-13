/** The options MongoDB's drift checks take, and the state each check reads. */
import type { DbService } from '../group.ts';

/** One entry of the index manifest, reduced to what this gate reads. */
export type IndexSpec = {
    collection: string;
    keys?: Record<string, unknown>;
    options?: { expireAfterSeconds?: number };
    /** Which query or constraint the index serves. The standard requires it on every entry. */
    why?: string;
};

type BackupOptions = {
    /** The restore-drill log. An untested backup is not a backup. */
    drills: string;
    /** The fixed-path manifest of the most recent backup. */
    latest?: string;
    /** The dump directory, which git must ignore. */
    dir?: string;
    /** How stale a drill may be before it warns. Default: 90. */
    maxAgeDays?: number;
};

export type MongoDriftOptions = {
    /** The index manifest — the one definition site. Imported, not parsed. */
    manifest: string;
    /** How the bootstrap migration imports it, e.g. `@acme/shared/db/indexes`. */
    manifestSpecifier: string;
    /** The export holding the collection list. Default: `COLLECTIONS`. */
    collectionsExport?: string;
    /** The exports holding index specs. Default: `['INDEXES']`. */
    indexExports?: string[];
    /** The module declaring the document types. */
    typesFile: string;
    /** Collection name → the type that declares its document shape. */
    collectionTypes: Record<string, string>;
    /** Collections that deliberately carry no index, mapped to the reason. */
    noIndexByDesign?: Record<string, string>;
    /** Field names that mean an index is meant to expire documents. */
    ttlFields?: string[];
    /** The migration that creates the collections on a fresh database. */
    bootstrap: string;
    /** The schema reference doc. */
    architecture: string;
    examplesDir: string;
    migrationsDir: string;
    testsDir: string;
    /** The committed checksum file that makes a merged migration immutable. */
    checksums: string;
    /** Source directories to sweep for an index dropped outside a migration. */
    appDirs?: string[];
    /** Where the manifest is applied at boot; may be split across processes. */
    indexAppliers?: { file: string; applies: string[]; fn?: string }[];
    /** Backup health. Omit in a repo with no backup pipeline — and say so in the shim. */
    backups?: BackupOptions;
    /** Every process that holds a connection, as the shared checks read it too. */
    services?: DbService[];
    /** The backup script, which must fail loudly rather than dump nothing. */
    ops?: { backup?: { file: string } };
};

/** MongoDB's options with their defaults filled in, and what the registry and the disk hold. */
export type MongoState = Omit<MongoDriftOptions, Defaulted> &
    Required<Pick<MongoDriftOptions, Defaulted>> & {
        collections: string[];
        indexes: IndexSpec[];
        /** The collections some index entry names. */
        indexed: Set<string>;
        /** The migration files, sorted as migrate-mongo runs them. */
        migrationFiles: string[];
    };

type Defaulted = 'collectionsExport' | 'indexExports' | 'noIndexByDesign' | 'ttlFields' | 'appDirs' | 'services';
