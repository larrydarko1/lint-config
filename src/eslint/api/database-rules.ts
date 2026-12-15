/**
 * Each database group's rules for a backend's areas, and the stack a database gets: its
 * groups' rules in order, `shared` first. A project with no database gets none.
 */
import { DATABASES, type Database, type DatabaseGroup } from '../database.ts';
import type { SyntaxBan } from '../rules/code-style.ts';
import type { ImportPath, RestrictedPath } from '../rules/layering.ts';
import { dbBannedImports, mongoSelectors, sharedBannedImports, type DbArea, type DbMessagePaths } from './db.ts';
import { postgresBannedImports, postgresDriverImports, postgresSelectors } from './postgres.ts';

export type DatabaseRules = {
    /** The layout entries the rules are aimed at, so each must exist. */
    roles: readonly 'dbModule'[];
    /** Modules the backend's own code and its migrations may not import. */
    bannedImports: readonly ImportPath[];
    /** Modules only the db module may load; the rest of the code may import their types. */
    driverImports: readonly RestrictedPath[];
    /** Migration files, under the layout's `database` folder. */
    migrations: readonly string[];
    /** Each area's selectors, with the messages pointing at `paths`. */
    selectors: (paths: DbMessagePaths) => Record<DbArea, SyntaxBan[]>;
    /** Files a tool writes, under the layout's `database` folder, which ESLint skips. */
    generated: readonly string[];
};

const NO_SELECTORS: Record<DbArea, SyntaxBan[]> = { migration: [], application: [], dbModule: [], serviceEntry: [] };

const NO_RULES: DatabaseRules = {
    roles: [],
    bannedImports: [],
    driverImports: [],
    migrations: [],
    selectors: (): Record<DbArea, SyntaxBan[]> => NO_SELECTORS,
    generated: [],
};

const GROUP_RULES: Record<DatabaseGroup, DatabaseRules> = {
    shared: { ...NO_RULES, bannedImports: sharedBannedImports },
    mongo: {
        ...NO_RULES,
        roles: ['dbModule'],
        bannedImports: dbBannedImports,
        migrations: ['migrations/**/*.js'],
        selectors: mongoSelectors,
    },
    postgres: {
        roles: ['dbModule'],
        bannedImports: postgresBannedImports,
        driverImports: postgresDriverImports,
        // SQL migrations are not JavaScript: only one written to opt out of the transaction is.
        migrations: ['migrations/**/*.ts'],
        selectors: postgresSelectors,
        // kysely-codegen writes interfaces, as no hand-written type is.
        generated: ['types.generated.ts'],
    },
    // An SPA has no backend areas for these to aim at: its database rules are db-drift's.
    supabase: NO_RULES,
};

/** The driver bans, with `import type` let through. */
export const driverBans = (rules: DatabaseRules): RestrictedPath[] =>
    rules.driverImports.map((entry) => ({ ...entry, allowTypeImports: true }));

/** The rules `database` gets: its groups' rules, stacked in order. */
export function databaseRules(database: Database | null): DatabaseRules {
    const groups = database === null ? [] : DATABASES[database].groups.map((group) => GROUP_RULES[group]);
    return {
        roles: groups.flatMap((group) => group.roles),
        bannedImports: groups.flatMap((group) => group.bannedImports),
        driverImports: groups.flatMap((group) => group.driverImports),
        migrations: groups.flatMap((group) => group.migrations),
        generated: groups.flatMap((group) => group.generated),
        selectors: (paths): Record<DbArea, SyntaxBan[]> => {
            const each = groups.map((group) => group.selectors(paths));
            return {
                migration: each.flatMap((area) => area.migration),
                application: each.flatMap((area) => area.application),
                dbModule: each.flatMap((area) => area.dbModule),
                serviceEntry: each.flatMap((area) => area.serviceEntry),
            };
        },
    };
}
