/**
 * PostgreSQL's rules for a backend's areas: Kysely over one `pg.Pool` per process, in
 * `lib/db.ts`, with every value a parameter and every column named.
 */
import type { SyntaxBan } from '../rules/code-style.ts';
import type { ImportPath, RestrictedPath } from '../rules/layering.ts';
import { migrationDownBans, type DbArea } from './db.ts';

const NO_ORM =
    'No ORM. Write the query with Kysely, over the pool in lib/db.ts: an ORM hides the queries you most need to see.';

const DOWN_MESSAGE =
    'Migrations are forward-only: no down(). A reversal that loses data is not a rollback. To undo a migration, write a new forward migration.';

const noRawSql: SyntaxBan = {
    selector: "CallExpression[callee.object.name='sql'][callee.property.name='raw']:not([arguments.0.type='Literal'])",
    message:
        // eslint-disable-next-line no-template-curly-in-string -- the message quotes the template a project writes.
        'sql.raw() puts its argument into the query unescaped, so anything but a string literal is an injection. Pass a value as a parameter (sql`… ${value}`), and map an identifier chosen by a request through an allowlist: `{ newest: "created_at" }[sort]`.',
};

const noSelectAll: SyntaxBan = {
    selector: "CallExpression[callee.property.name='selectAll']",
    message:
        "Select columns by name. selectAll() sends tomorrow's password_hash column out with today's response, and nothing in the code changes when it does.",
};

const noDbInTransaction: SyntaxBan = {
    selector: ":function[params.0.name='trx'] MemberExpression[object.name='db']",
    message:
        'Inside a transaction every query goes through `trx`. A query on `db` takes another connection: it runs outside the transaction, does not see its writes, and is not rolled back with them.',
};

/** What opens connections: lib/db.ts builds them once, and the rest of the code imports `db` from it. */
export const postgresDriverImports: RestrictedPath[] = [
    {
        name: 'pg',
        message:
            'One pool per process: lib/db.ts creates it and closes it on shutdown. A second pool holds connections nobody counts against max_connections, and nobody closes. Import `db` from lib/db.ts; `import type` from pg is fine.',
    },
    {
        name: 'kysely',
        importNames: ['Kysely', 'PostgresDialect'],
        message:
            'One Kysely instance per process, in lib/db.ts, over its pool. Import `db` from there; `import type { Kysely }` is fine for a parameter.',
    },
];

export const postgresBannedImports: ImportPath[] = [
    { name: '@prisma/client', message: NO_ORM },
    { name: 'typeorm', message: NO_ORM },
    { name: 'sequelize', message: NO_ORM },
    { name: '@mikro-orm/core', message: NO_ORM },
    {
        name: 'drizzle-orm',
        message:
            'No Drizzle. Its schema in TypeScript competes with the SQL migrations as the source of truth. Write the query with Kysely, over the pool in lib/db.ts.',
    },
    {
        name: 'postgres',
        message:
            'Not postgres.js: its results carry no types, so a renamed column still compiles. Write the query with Kysely, over the pool in lib/db.ts.',
    },
];

const queries = [noRawSql, noSelectAll, noDbInTransaction];

/** Each area's selectors. */
export const postgresSelectors = (): Record<DbArea, SyntaxBan[]> => ({
    /** A `.ts` migration, written only to opt out of the transaction: forward-only. */
    migration: migrationDownBans(DOWN_MESSAGE),
    application: queries,
    dbModule: queries,
    serviceEntry: queries,
});
