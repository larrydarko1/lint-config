/**
 * The database a project's backend stores its data in, named once in larry.config.ts as
 * `database`: `larry()` reads it from there and `larry check` gives it to the gates. The
 * families with an Express backend default to MongoDB, and one without a database says
 * `'none'`. The other families have no backend to name one for.
 */
import type { PresetName } from './presets.ts';

/** MongoDB through the native driver. */
export type Database = (typeof DATABASES)[number];

/** A family with an Express backend, so one that chooses its database. */
export type BackendFamily = (typeof BACKEND_FAMILIES)[number];

const DATABASES = ['mongo'] as const;

/** What larry.config.ts writes for a backend with no database. */
const NO_DATABASE = 'none';

export const BACKEND_FAMILIES = ['api', 'fullstack'] as const satisfies readonly PresetName[];

/**
 * @param family The project's family.
 * @param stated `database` as larry.config.ts states it, `undefined` when left out.
 * @returns The database, null for a project with none, or what is wrong with the value.
 */
export function databaseOf(family: PresetName, stated: unknown): { database: Database | null } | { problem: string } {
    if (!isBackendFamily(family)) {
        return stated === undefined
            ? { database: null }
            : {
                  problem: `database is for a family with a backend: ${BACKEND_FAMILIES.join(', ')}. A ${family} project has none: remove the line.`,
              };
    }
    if (stated === NO_DATABASE) return { database: null };
    if (stated !== undefined && !isDatabase(stated)) {
        const names = [...DATABASES, NO_DATABASE].map((name) => `'${name}'`);
        return {
            problem: `database is ${names.slice(0, -1).join(', ')} or ${names.at(-1)}, not ${JSON.stringify(stated)}.`,
        };
    }
    return { database: stated ?? 'mongo' };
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

export const isBackendFamily = (family: string): family is BackendFamily =>
    BACKEND_FAMILIES.some((name) => name === family);

const isDatabase = (value: unknown): value is Database => DATABASES.some((name) => name === value);
