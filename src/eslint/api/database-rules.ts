/**
 * Each database group's rules for a backend's areas, and the stack a database gets: its
 * groups' rules in order, `shared` first. A project with no database gets none.
 */
import { DATABASES, type Database, type DatabaseGroup } from '../database.ts';
import type { SyntaxBan } from '../rules/code-style.ts';
import type { ImportPath } from '../rules/layering.ts';
import { dbBannedImports, mongoSelectors, type DbArea, type DbMessagePaths } from './db.ts';

export type DatabaseRules = {
    /** The layout entries the rules are aimed at, so each must exist. */
    roles: readonly 'dbModule'[];
    /** Modules the backend's own code and its migrations may not import. */
    bannedImports: readonly ImportPath[];
    /** Migration files, under the layout's `database` folder. */
    migrations: readonly string[];
    /** Each area's selectors, with the messages pointing at `paths`. */
    selectors: (paths: DbMessagePaths) => Record<DbArea, SyntaxBan[]>;
};

const NO_SELECTORS: Record<DbArea, SyntaxBan[]> = { migration: [], application: [], dbModule: [], serviceEntry: [] };

const NO_RULES: DatabaseRules = {
    roles: [],
    bannedImports: [],
    migrations: [],
    selectors: (): Record<DbArea, SyntaxBan[]> => NO_SELECTORS,
};

const GROUP_RULES: Record<DatabaseGroup, DatabaseRules> = {
    // None yet: each rule so far is aimed at a MongoDB API or names MongoDB in its message.
    shared: NO_RULES,
    mongo: {
        roles: ['dbModule'],
        bannedImports: dbBannedImports,
        migrations: ['migrations/**/*.js'],
        selectors: mongoSelectors,
    },
};

/** The rules `database` gets: its groups' rules, stacked in order. */
export function databaseRules(database: Database | null): DatabaseRules {
    const groups = database === null ? [] : DATABASES[database].groups.map((group) => GROUP_RULES[group]);
    return {
        roles: groups.flatMap((group) => group.roles),
        bannedImports: groups.flatMap((group) => group.bannedImports),
        migrations: groups.flatMap((group) => group.migrations),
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
