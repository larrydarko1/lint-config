/**
 * The database a project stores its data in, named once in larry.config.ts as `database`:
 * `larry()` reads it from there and `larry check` gives it to the gates. A project with
 * none says `'none'`; a family no database is for leaves the line out.
 *
 * Each database is a stack of rule groups: the rules every database shares, then its own.
 * ESLint's rules (api/database-rules.ts) and db-drift's checks (gates/lib/db-drift/) are each
 * kept in a record over every group, so a group cannot be added without both.
 */
import type { PresetName } from './presets.ts';

/**
 * A set of database rules: the ones every database shares, or one database's own. A group
 * exists by being in some database's stack, so none is defined that nothing runs.
 */
export type DatabaseGroup = (typeof DATABASES)[Database]['groups'][number];

/** A database lint-config has rules for. */
export type Database = keyof typeof DATABASES;

/** A family some database is for, so one whose larry.config.ts may name it. */
export type DatabaseFamily = (typeof DATABASES)[Database]['families'][number];

type DatabaseEntry = {
    /** Its rule groups, in the order they stack: `shared` first, its own last. */
    groups: readonly string[];
    /** The families whose projects may store their data in it. */
    families: readonly PresetName[];
};

export const BACKEND_FAMILIES = ['api', 'fullstack'] as const satisfies readonly PresetName[];

export const DATABASES = {
    /** MongoDB through the native driver. */
    mongo: { groups: ['shared', 'mongo'], families: BACKEND_FAMILIES },
    /** PostgreSQL through Kysely over pg, with SQL migrations run by node-pg-migrate. */
    postgres: { groups: ['shared', 'postgres'], families: BACKEND_FAMILIES },
} as const satisfies Record<string, DatabaseEntry>;

/** What a family some database is for stores its data in when larry.config.ts names none. */
const DEFAULT_DATABASE: Database = 'mongo';

/** What larry.config.ts writes for a project with no database. */
const NO_DATABASE = 'none';

/** Every family some database is for. */
const DATABASE_FAMILIES: readonly PresetName[] = [
    ...new Set(Object.values(DATABASES).flatMap((entry): readonly PresetName[] => entry.families)),
];

/**
 * @param family The project's family.
 * @param stated `database` as larry.config.ts states it, `undefined` when left out.
 * @returns The database, null for a project with none, or what is wrong with the value.
 */
export function databaseOf(family: PresetName, stated: unknown): { database: Database | null } | { problem: string } {
    if (!DATABASE_FAMILIES.includes(family)) {
        return stated === undefined
            ? { database: null }
            : {
                  problem: `database is for a family with a backend: ${DATABASE_FAMILIES.join(', ')}. A ${family} project has none: remove the line.`,
              };
    }
    if (stated === NO_DATABASE) return { database: null };
    if (stated !== undefined && !isDatabase(stated)) {
        const names = [...Object.keys(DATABASES), NO_DATABASE].map((name) => `'${name}'`);
        return {
            problem: `database is ${names.slice(0, -1).join(', ')} or ${names.at(-1)}, not ${JSON.stringify(stated)}.`,
        };
    }
    return { database: stated ?? DEFAULT_DATABASE };
}

/**
 * The database larry.config.ts names, held to the family.
 * @param config The config's file name and its `database`, or null for a project without one.
 */
export function resolveDatabase(
    preset: PresetName,
    config: { file: string; database: unknown } | null,
): Database | null {
    const found = databaseOf(preset, config?.database);
    if ('problem' in found) throw new Error(`${config?.file ?? 'larry.config.ts'}: ${found.problem}`);
    return found.database;
}

/** The database a project of `family` stores its data in when larry.config.ts names none. */
export const defaultDatabase = (family: PresetName): Database | null =>
    DATABASE_FAMILIES.includes(family) ? DEFAULT_DATABASE : null;

const isDatabase = (value: unknown): value is Database => Object.keys(DATABASES).some((name) => name === value);
