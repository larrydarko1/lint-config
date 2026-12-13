/**
 * The migrations, read as Postgres reads them: each statement parsed by libpg-query, so a
 * comment or a string that only mentions a rule can neither satisfy nor break it. A `.sql`
 * migration is parsed whole; a `.ts` one, written only to opt out of the transaction, by
 * the SQL it passes to `pgm.sql()`.
 */
import { parse, type ColumnDef, type Node } from 'libpg-query';
import ts from 'typescript';

import type { DriftContext } from '../group.ts';
import type { PostgresState } from './options.ts';
import { typeOf } from './schema.ts';

/** One migration's statements, or null when it cannot be read. */
export type ParsedMigration = { file: string; statements: Node[] | null };

/** What a type costs, and what to write instead. */
const BANNED_TYPES: Record<string, string> = {
    timestamp:
        'Write timestamptz. `timestamp` drops the time zone, and two servers in different zones then disagree about every value.',
    json: 'Write jsonb: it is indexable and compared by value.',
    money: "Write bigint minor units (cents), or numeric. `money` depends on the server's locale.",
    varchar:
        'Write text, with a CHECK on its length when the length is a rule. The storage is the same, and the limit becomes a named rule instead of a type you migrate to change.',
    bpchar: 'Write text, with a CHECK on its length when the length is a rule. char(n) pads every value with spaces.',
    ...Object.fromEntries(
        ['serial', 'serial2', 'serial4', 'serial8', 'smallserial', 'bigserial'].map((type) => [
            type,
            'Write a uuid primary key with DEFAULT uuidv7(). A serial id is enumerable: anyone can walk the table by counting.',
        ]),
    ),
};

/** A column whose name says it holds money. */
const MONEY_COLUMN = /price|amount|cost|total|balance|fee|cash|cents/;

/** Tables and columns are snake_case: CamelCasePlugin maps them to camelCase, and back. */
const SNAKE_CASE = /^[a-z][a-z0-9_]*$/;

export async function parseMigrations(
    { migrationFiles, migrationsDir }: PostgresState,
    { read, fail }: DriftContext,
): Promise<ParsedMigration[]> {
    const parsed: ParsedMigration[] = [];
    for (const file of migrationFiles) {
        const rel = `${migrationsDir}/${file}`;
        const sql = file.endsWith('.ts') ? sqlOfModule(rel, read(rel), fail) : [read(rel)];

        // ── 1. Every statement parses ─────────────────────────────────────────
        const statements: Node[] = [];
        let failed = false;
        for (const text of sql) {
            try {
                const result = await parse(text);
                statements.push(...(result.stmts ?? []).flatMap((raw) => (raw.stmt === undefined ? [] : [raw.stmt])));
            } catch (err) {
                failed = true;
                fail(
                    rel,
                    `does not parse: ${err instanceof Error ? err.message : String(err)}`,
                    'Postgres would refuse it too, on the first deploy that runs it. And every other rule here reads the parse, so none of them has checked this migration.',
                );
            }
        }
        parsed.push({ file, statements: failed ? null : statements });
    }
    return parsed;
}

export function checkMigrationText(
    { migrationFiles, migrationsDir }: PostgresState,
    { read, fail }: DriftContext,
): void {
    // ── 2. No Down section ───────────────────────────────────────────────────
    for (const file of migrationFiles.filter((name) => name.endsWith('.sql'))) {
        if (!/^--\s*Down Migration\b/im.test(read(`${migrationsDir}/${file}`))) continue;
        fail(
            `${migrationsDir}/${file}`,
            'has a `-- Down Migration` section',
            'Migrations are forward-only. An empty section still lets `node-pg-migrate down` run and forget the migration ran, so the next `up` applies it a second time. With no section at all, `down` refuses. To undo a migration, write a new forward one.',
        );
    }
}

export function checkStatements(
    parsed: ParsedMigration[],
    { migrationsDir }: PostgresState,
    { fail }: DriftContext,
): void {
    for (const { file, statements } of parsed) {
        if (statements === null) continue;
        const rel = `${migrationsDir}/${file}`;

        // ── 3. Every migration starts by bounding its lock wait ─────────────
        const [first] = statements;
        if (first === undefined || !('VariableSetStmt' in first) || first.VariableSetStmt.name !== 'lock_timeout') {
            fail(
                rel,
                "does not start with SET lock_timeout = '5s'",
                'An ALTER TABLE queues behind any long-running query, and every new query queues behind it: the site stops while the migration waits. A lock timeout makes the migration fail and be retried instead.',
            );
        }

        for (const node of statements) {
            for (const what of statementProblems(node, file)) fail(rel, what.what, what.why);
        }
    }
}

/** The SQL a `.ts` migration runs, from its `pgm.sql()` calls; anything else it does is a failure. */
function sqlOfModule(rel: string, source: string, fail: DriftContext['fail']): string[] {
    const calls: { method: string; first: ts.Expression | undefined }[] = [];
    const visit = (node: ts.Node): void => {
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ts.isIdentifier(node.expression.expression) &&
            node.expression.expression.text === 'pgm'
        ) {
            calls.push({ method: node.expression.name.text, first: node.arguments[0] });
        }
        ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true));

    const sql: string[] = [];
    for (const { method, first } of calls) {
        if (method === 'noTransaction') continue;
        if (method === 'sql' && first !== undefined && ts.isStringLiteralLike(first)) {
            sql.push(first.text);
            continue;
        }
        fail(
            rel,
            `calls pgm.${method}(${method === 'sql' ? 'with anything but a string literal' : ''})`,
            'A migration is SQL you can review, and the one this gate can read. Write the statement as a literal in pgm.sql(): the .ts file exists only to call pgm.noTransaction().',
        );
    }
    if (!calls.some(({ method }) => method === 'noTransaction')) {
        fail(
            rel,
            'is a .ts migration that does not call pgm.noTransaction()',
            'Migrations are .sql files, so the SQL you review is the SQL that runs. The one reason for a .ts migration is to opt out of the transaction, for CREATE INDEX CONCURRENTLY: without that call, write it as .sql.',
        );
    }
    return sql;
}

/** What is wrong with one statement. */
function statementProblems(node: Node, file: string): { what: string; why: string }[] {
    const problems: { what: string; why: string }[] = [];
    const columns: ColumnDef[] = [];
    const tables: string[] = [];

    // ── 4. No IF [NOT] EXISTS ───────────────────────────────────────────────
    const guarded =
        ('CreateStmt' in node && node.CreateStmt.if_not_exists === true) ||
        ('IndexStmt' in node && node.IndexStmt.if_not_exists === true) ||
        ('AlterTableStmt' in node &&
            (node.AlterTableStmt.missing_ok === true ||
                (node.AlterTableStmt.cmds ?? []).some(
                    (cmd) => 'AlterTableCmd' in cmd && cmd.AlterTableCmd.missing_ok === true,
                ))) ||
        ('DropStmt' in node && node.DropStmt.missing_ok === true) ||
        ('RenameStmt' in node && node.RenameStmt.missing_ok === true);
    if (guarded) {
        problems.push({
            what: 'guards a schema change with IF [NOT] EXISTS',
            why: 'The tracking table already guarantees one run. The guard turns "this environment drifted" into a silent no-op against a table of a different shape.',
        });
    }

    if ('CreateStmt' in node) {
        tables.push(node.CreateStmt.relation?.relname ?? '');
        for (const element of node.CreateStmt.tableElts ?? []) {
            if ('ColumnDef' in element) columns.push(element.ColumnDef);
        }
    }
    if ('AlterTableStmt' in node) {
        for (const cmd of node.AlterTableStmt.cmds ?? []) {
            const def = 'AlterTableCmd' in cmd ? cmd.AlterTableCmd.def : undefined;
            if (def === undefined || !('ColumnDef' in def)) continue;
            // ALTER COLUMN … TYPE names its column beside the definition.
            const name = 'AlterTableCmd' in cmd ? cmd.AlterTableCmd.name : undefined;
            columns.push(name === undefined ? def.ColumnDef : { ...def.ColumnDef, colname: name });
        }
    }
    if ('RenameStmt' in node && ['OBJECT_TABLE', 'OBJECT_COLUMN'].includes(node.RenameStmt.renameType ?? '')) {
        tables.push(node.RenameStmt.newname ?? '');
    }

    // ── 5. snake_case names ─────────────────────────────────────────────────
    for (const name of [...tables, ...columns.map((column) => column.colname ?? '')]) {
        if (SNAKE_CASE.test(name)) continue;
        problems.push({
            what: `names \`${name}\`, which is not snake_case`,
            why: "Kysely's CamelCasePlugin maps snake_case to camelCase and back. Any other name needs quoting in every hand-written query, and comes out of the generated types under a name nobody wrote.",
        });
    }

    // ── 6. Column types ─────────────────────────────────────────────────────
    for (const column of columns) {
        const type = typeOf(column.typeName);
        const name = column.colname ?? '';
        const why =
            BANNED_TYPES[type] ??
            (['float4', 'float8'].includes(type) && MONEY_COLUMN.test(name)
                ? "Write bigint minor units (cents), or numeric. A float can't hold 0.10 exactly."
                : undefined);
        if (why !== undefined) problems.push({ what: `types \`${name}\` as ${type}`, why });
        const identity = (column.constraints ?? []).some(
            (constraint) => 'Constraint' in constraint && constraint.Constraint.contype === 'CONSTR_IDENTITY',
        );
        if (identity) {
            problems.push({
                what: `makes \`${name}\` an identity column`,
                why: 'An identity is a counter, so it is enumerable: anyone can walk the table by counting. Write a uuid primary key with DEFAULT uuidv7().',
            });
        }
    }

    // ── 7. No enum types ────────────────────────────────────────────────────
    if ('CreateEnumStmt' in node) {
        problems.push({
            what: 'creates an enum type',
            why: "A value can be added to an enum but not removed or renamed without rebuilding the type. A small fixed set is a CHECK (status IN ('draft', 'published')); a growing one is a lookup table with a foreign key to it.",
        });
    }

    // ── 8. CONCURRENTLY only outside a transaction ──────────────────────────
    if ('IndexStmt' in node && node.IndexStmt.concurrent === true && file.endsWith('.sql')) {
        problems.push({
            what: 'creates an index CONCURRENTLY in a .sql migration',
            why: 'node-pg-migrate runs a .sql migration in a transaction, which CONCURRENTLY refuses, so it fails on deploy. Write it as a .ts migration that calls pgm.noTransaction(), with the statement in pgm.sql().',
        });
    }
    return problems;
}
