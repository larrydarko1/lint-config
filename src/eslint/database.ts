/**
 * The database a project stores its data in, named once in larry.config.ts as `database`:
 * `larry()` reads it from there and `larry check` gives it to the gates. A family some
 * database is for names one, or `'none'`; a family no database is for leaves the line out.
 *
 * Each database is a stack of rule groups: for a backend's, the rules every backend's
 * database shares, then its own. ESLint's rules (api/database-rules.ts) and db-drift's checks
 * (gates/lib/db-drift/) are each kept in a record over every group, so a group cannot be
 * added without both.
 */
import type { PresetName } from './presets.ts';

/**
 * A set of database rules: the ones every database shares, or one database's own. A group
 * exists by being in some database's stack, so none is defined that nothing runs.
 */
export type DatabaseGroup = (typeof DATABASES)[Database]['groups'][number];

/** A database lint-config has rules for. */
export type Database = keyof typeof DATABASES;

/** A database a backend family may name: the ones whose rules are about a Node process holding a connection. */
export type BackendDatabase = {
    [TDatabase in Database]: (typeof BACKEND_FAMILIES)[number] extends (typeof DATABASES)[TDatabase]['families'][number]
        ? TDatabase
        : never;
}[Database];

/** A rule group some backend's database stacks. */
export type BackendGroup = (typeof DATABASES)[BackendDatabase]['groups'][number];

/** A family some database is for, so one whose larry.config.ts may name it. */
export type DatabaseFamily = (typeof DATABASES)[Database]['families'][number];

type DatabaseEntry = {
    /** Its rule groups, in the order they stack: `shared` first for a backend's, its own last. */
    groups: readonly string[];
    /** The families whose projects may store their data in it. */
    families: readonly PresetName[];
    /**
     * Files its CLI writes, from the repository root, which ESLint, Prettier and dead-code's
     * export check leave alone. A backend's live in its own database folder instead (api/database-rules.ts).
     */
    written: readonly string[];
    /** Folders another toolchain formats and resolves imports for, which Prettier and knip leave alone. ESLint still lints them. */
    ownToolchain: readonly string[];
    /** Commands its scripts run that no npm package provides, which knip then does not report. */
    binaries: readonly string[];
};

export const BACKEND_FAMILIES = ['api', 'fullstack'] as const satisfies readonly PresetName[];

export const DATABASES = {
    /** MongoDB through the native driver. */
    mongo: { groups: ['shared', 'mongo'], families: BACKEND_FAMILIES, written: [], ownToolchain: [], binaries: [] },
    /** PostgreSQL through Kysely over pg, with SQL migrations run by node-pg-migrate. */
    postgres: {
        groups: ['shared', 'postgres'],
        families: BACKEND_FAMILIES,
        written: [],
        ownToolchain: [],
        binaries: [],
    },
    /**
     * Supabase, which is the SPA's backend: Postgres behind row-level security, with Edge
     * Functions on Deno. Deno formats, lints and checks the functions, and the Supabase CLI
     * writes the types and runs the database's tests.
     */
    supabase: {
        groups: ['supabase'],
        families: ['spa'],
        written: ['supabase/types/database.generated.ts'],
        ownToolchain: ['supabase/functions'],
        binaries: ['supabase'],
    },
} as const satisfies Record<string, DatabaseEntry>;

/** What a backend is assumed to store its data in where no project names one: `larry init`'s guess when the manifest lists no client, and what `gatesFor` lists by. */
const BACKEND_ASSUMED: Database = 'mongo';

/** Widened, so any family can be looked up in it. */
const BACKENDS: readonly PresetName[] = BACKEND_FAMILIES;

/** What larry.config.ts writes for a project with no database. */
export const NO_DATABASE = 'none';

/** Every family some database is for. */
const DATABASE_FAMILIES: readonly PresetName[] = [
    ...new Set(Object.values(DATABASES).flatMap((entry): readonly PresetName[] => entry.families)),
];

/**
 * @param family The project's family.
 * @param stated `database` as larry.config.ts states it, `undefined` when left out.
 * @returns The database, null for a project with none, or what is wrong with the value, a missing one included.
 */
export function databaseOf(family: PresetName, stated: unknown): { database: Database | null } | { problem: string } {
    if (!isDatabaseFamily(family)) {
        return stated === undefined
            ? { database: null }
            : {
                  problem: `database is for these families: ${DATABASE_FAMILIES.join(', ')}. ${family} projects have none: remove the line.`,
              };
    }
    if (stated === NO_DATABASE) return { database: null };
    const names = [...databasesFor(family), NO_DATABASE].map((name) => `'${name}'`);
    const choices = `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
    if (stated === undefined) {
        return { problem: `${family} projects name what they store their data in: database: ${choices}.` };
    }
    if (!isDatabase(stated) || !databasesFor(family).includes(stated)) {
        return { problem: `in ${family} projects, database is ${choices}, not ${JSON.stringify(stated)}.` };
    }
    return { database: stated };
}

/**
 * The database larry.config.ts names, held to the family.
 * @param config The config's file name and its `database`.
 */
export function resolveDatabase(preset: PresetName, config: { file: string; database: unknown }): Database | null {
    const found = databaseOf(preset, config.database);
    if ('problem' in found) throw new Error(`${config.file}: ${found.problem}`);
    return found.database;
}

/** Whether a project of `family` names a database, so its larry.config.ts has the line. */
export const isDatabaseFamily = (family: PresetName): boolean => DATABASE_FAMILIES.includes(family);

/** The database a project of `family` is assumed to store its data in where none is named: mongo for a backend, none for any other. */
export const assumedDatabase = (family: PresetName): Database | null =>
    BACKENDS.includes(family) ? BACKEND_ASSUMED : null;

/** What `database`'s own tools write and check, and the commands they run: nothing for none. */
export const databaseTools = (
    database: Database | null,
): Pick<DatabaseEntry, 'written' | 'ownToolchain' | 'binaries'> =>
    database === null ? { written: [], ownToolchain: [], binaries: [] } : DATABASES[database];

/** The databases a project of `family` may name. */
export const databasesFor = (family: PresetName): Database[] =>
    Object.keys(DATABASES)
        .filter(isDatabase)
        .filter((name) => {
            const families: readonly PresetName[] = DATABASES[name].families;
            return families.includes(family);
        });

const isDatabase = (value: unknown): value is Database => Object.keys(DATABASES).some((name) => name === value);
