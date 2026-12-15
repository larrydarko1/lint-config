/**
 * Supabase's migrations, read as Postgres reads them (libpg-query), for what the Data API
 * makes of them. A table in a schema the API exposes answers anyone holding the publishable
 * key, which ships in the app, so it owes row-level security in the migration that creates it
 * and policies that name the role they are for. A function or a view that runs with its
 * owner's rights skips RLS, so each owes the settings that stop it.
 */
import {
    parse,
    type AlterPolicyStmt,
    type CreateFunctionStmt,
    type CreatePolicyStmt,
    type Node,
    type RangeVar,
} from 'libpg-query';

import { isRecord, recordAt, stringAt } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import type { SupabaseState } from './state.ts';

/** A table the API exposes, and the migration that created it. */
export type ExposedTable = { name: string; schema: string; file: string };

/** What the migrations build that the tests and the types are held to. */
type MigrationSummary = { tables: ExposedTable[]; policies: number };

/** What one statement is checked against: its migration, and what that migration revokes. */
type StatementContext = {
    rel: string;
    exposed: string[];
    revoked: Map<string, Set<string>>;
    fail: DriftContext['fail'];
};

/** The `auth` functions whose value is the same for every row: wrapped in a subquery, Postgres runs them once. */
const AUTH_FUNCTIONS = new Set(['uid', 'jwt', 'role']);

/** What the user can write about themselves: `auth.jwt() -> 'user_metadata'`, and its column in `auth.users`. */
const USER_METADATA = new Set(['user_metadata', 'raw_user_meta_data']);

/** What a view's `security_invoker` is when it is on. */
const ON = new Set(['true', 'on', '1']);

const RLS_WHY =
    'The API answers every table in an exposed schema to anyone holding the publishable key, which ships in the app. Until RLS is on, they can read and write every row, and a later migration that turns it on leaves the window open between the two deploys.';

export async function checkMigrations(
    { migrationsDir, migrationFiles, exposed }: SupabaseState,
    { read, fail }: DriftContext,
): Promise<MigrationSummary> {
    const tables: ExposedTable[] = [];
    let policies = 0;
    for (const file of migrationFiles) {
        const rel = `${migrationsDir}/${file}`;
        let statements: Node[];
        try {
            const result = await parse(read(rel));
            statements = (result.stmts ?? []).flatMap((raw) => (raw.stmt === undefined ? [] : [raw.stmt]));
        } catch (err) {
            fail(
                rel,
                `does not parse: ${err instanceof Error ? err.message : String(err)}`,
                'Postgres would refuse it too, on the first `supabase db push` that runs it. And every other rule here reads the parse, so none of them has checked this migration.',
            );
            continue;
        }

        // ── 1. Every migration starts by bounding its lock wait ─────────────
        const [first] = statements;
        if (first === undefined || !('VariableSetStmt' in first) || first.VariableSetStmt.name !== 'lock_timeout') {
            fail(
                rel,
                "does not start with SET lock_timeout = '5s'",
                'An ALTER TABLE queues behind any long-running query, and every API request queues behind it: the app stops while the migration waits. A lock timeout makes the migration fail and be retried instead.',
            );
        }

        const created = statements.flatMap((node) => ('CreateStmt' in node ? [node.CreateStmt.relation] : []));
        const secured = new Set(
            statements.flatMap((node) =>
                'AlterTableStmt' in node &&
                (node.AlterTableStmt.cmds ?? []).some(
                    (cmd) => 'AlterTableCmd' in cmd && cmd.AlterTableCmd.subtype === 'AT_EnableRowSecurity',
                )
                    ? [qualified(node.AlterTableStmt.relation)]
                    : [],
            ),
        );
        const revoked = revokedExecute(statements);

        for (const relation of created) {
            const schema = relation?.schemaname ?? 'public';
            const name = relation?.relname ?? '';
            if (!exposed.includes(schema)) continue;
            tables.push({ name, schema, file });

            // ── 2. RLS on in the migration that creates the table ────────────
            if (!secured.has(`${schema}.${name}`)) {
                fail(rel, `creates ${schema}.${name} without enabling row level security`, RLS_WHY);
            }
        }

        for (const node of statements) policies += checkStatement(node, { rel, exposed, revoked, fail });
    }
    return { tables, policies };
}

/** Checks one statement, and counts the policy it creates. */
function checkStatement(node: Node, { rel, exposed, revoked, fail }: StatementContext): number {
    const isExposed = (target: string): boolean => exposed.includes(target.split('.')[0] ?? '');
    if ('AlterTableStmt' in node) {
        const target = qualified(node.AlterTableStmt.relation);
        const off = (node.AlterTableStmt.cmds ?? []).some(
            (cmd) => 'AlterTableCmd' in cmd && cmd.AlterTableCmd.subtype === 'AT_DisableRowSecurity',
        );
        if (off && isExposed(target)) fail(rel, `disables row level security on ${target}`, RLS_WHY);
    }
    if ('CreatePolicyStmt' in node || 'AlterPolicyStmt' in node) {
        const policy = 'CreatePolicyStmt' in node ? node.CreatePolicyStmt : node.AlterPolicyStmt;
        for (const { what, why } of policyProblems(policy)) {
            fail(rel, `${what} (policy ${policy.policy_name ?? ''})`, why);
        }
    }
    if ('CreateFunctionStmt' in node && runsAsOwner(node.CreateFunctionStmt)) {
        for (const { what, why } of definerProblems(node.CreateFunctionStmt, revoked)) fail(rel, what, why);
    }
    if ('ViewStmt' in node) {
        const view = qualified(node.ViewStmt.view);
        const invoker = (node.ViewStmt.options ?? []).some(
            (option) =>
                'DefElem' in option &&
                option.DefElem.defname === 'security_invoker' &&
                (option.DefElem.arg === undefined || isOn(option.DefElem.arg)),
        );
        // ── 6. A view runs as its caller ─────────────────────────────────────
        if (isExposed(view) && !invoker) {
            fail(
                rel,
                `creates the view ${view} without security_invoker = true`,
                "A view runs with its owner's rights unless it says otherwise, and its owner skips RLS: the API would hand every row of the tables under it to anyone holding the publishable key. Write `create view … with (security_invoker = true) as …`.",
            );
        }
    }
    // ── 7. No materialized view where the API can read it ────────────────────
    if ('CreateTableAsStmt' in node && node.CreateTableAsStmt.objtype === 'OBJECT_MATVIEW') {
        const view = qualified(node.CreateTableAsStmt.into?.rel);
        if (isExposed(view)) {
            fail(
                rel,
                `creates the materialized view ${view} in an exposed schema`,
                'A materialized view cannot have row level security, so every row in it is readable through the API. Create it in a schema the API does not expose, and reach it through a security-invoker view or a function.',
            );
        }
    }
    return 'CreatePolicyStmt' in node ? 1 : 0;
}

/** `schema.name`, with the schema Postgres creates an unqualified name in. */
const qualified = (relation: RangeVar | undefined): string =>
    `${relation?.schemaname ?? 'public'}.${relation?.relname ?? ''}`;

/** What is wrong with one policy: who it is for, and what it reads. */
function policyProblems(policy: CreatePolicyStmt | AlterPolicyStmt): { what: string; why: string }[] {
    const problems: { what: string; why: string }[] = [];

    // ── 3. A policy names its role ──────────────────────────────────────────
    const forEveryone = (policy.roles ?? []).some(
        (role) => 'RoleSpec' in role && role.RoleSpec.roletype === 'ROLESPEC_PUBLIC',
    );
    if (forEveryone) {
        problems.push({
            what: 'applies to every role',
            why: 'A policy with no `to` clause is for `public`, which `anon` is part of, so a rule written for signed-in users also answers anyone with the publishable key. Write `to authenticated` (or `to anon`), so who it is for is part of the rule.',
        });
    }

    const bare: string[] = [];
    const metadata: string[] = [];
    walk([policy.qual, policy.with_check], (key, value, wrapped) => {
        const text = stringAt(value, 'sval') ?? '';
        if (USER_METADATA.has(text)) metadata.push(text);
        if (key !== 'FuncCall' || wrapped) return;
        const [schema, name] = names(value['funcname']);
        if (schema === 'auth' && name !== undefined && AUTH_FUNCTIONS.has(name)) bare.push(`auth.${name}()`);
    });

    // ── 4. auth.uid() is read once per query ────────────────────────────────
    for (const call of new Set(bare)) {
        problems.push({
            what: `calls ${call} outside a subquery`,
            why: `Postgres runs it again for every row the query reads. Write \`(select ${call})\`: the value is the same for every row, and a subquery makes Postgres compute it once.`,
        });
    }

    // ── 5. No rule reads what the user wrote about themselves ───────────────
    if (metadata.length > 0) {
        problems.push({
            what: 'reads user_metadata',
            why: 'Any signed-in user can rewrite their own user_metadata with `supabase.auth.updateUser()`, so a rule that reads it lets them grant themselves the access. Keep roles and permissions in app_metadata, which only the server can write, or in a table of your own.',
        });
    }
    return problems;
}

/** What a function that runs with its owner's rights owes: a fixed search path, and no caller it was not meant for. */
function definerProblems(fn: CreateFunctionStmt, revoked: Map<string, Set<string>>): { what: string; why: string }[] {
    const problems: { what: string; why: string }[] = [];
    const name = functionName(fn.funcname);
    const searchPath = (fn.options ?? []).flatMap((option) =>
        'DefElem' in option &&
        option.DefElem.defname === 'set' &&
        option.DefElem.arg !== undefined &&
        'VariableSetStmt' in option.DefElem.arg &&
        option.DefElem.arg.VariableSetStmt.name === 'search_path'
            ? [option.DefElem.arg.VariableSetStmt.args ?? []]
            : [],
    );
    const empty = searchPath.some(
        (args) =>
            args.length === 1 &&
            args[0] !== undefined &&
            'A_Const' in args[0] &&
            (args[0].A_Const.sval?.sval ?? '') === '',
    );

    // ── 8. A security definer function fixes its search path ───────────────
    if (!empty) {
        problems.push({
            what: `makes ${name} security definer without set search_path = ''`,
            why: "It runs with its owner's rights, and an unqualified name in it resolves through the caller's search path: a caller who can create an object of that name in an earlier schema runs their code as the owner. Write `set search_path = ''` and qualify every name (`public.notes`).",
        });
    }

    // ── 9. And is revoked from everyone it is not for ──────────────────────
    const from = revoked.get(name) ?? new Set<string>();
    const missing = ['public', 'anon'].filter((role) => !from.has(role));
    if (missing.length > 0) {
        problems.push({
            what: `makes ${name} security definer without revoking execute from ${missing.join(' and ')}`,
            why: "Postgres lets every role execute a new function, and Supabase grants it to anon in the public schema besides, so the API would let anyone with the publishable key call it with its owner's rights. Write `revoke execute on function … from public, anon;` in the same migration, then grant it to the role it is for.",
        });
    }
    return problems;
}

/** Whether `fn` is `security definer`. */
const runsAsOwner = (fn: CreateFunctionStmt): boolean =>
    (fn.options ?? []).some(
        (option) =>
            'DefElem' in option &&
            option.DefElem.defname === 'security' &&
            option.DefElem.arg !== undefined &&
            'Boolean' in option.DefElem.arg &&
            option.DefElem.arg.Boolean.boolval === true,
    );

/** Each function's name, and the roles its migration revokes EXECUTE from. */
function revokedExecute(statements: Node[]): Map<string, Set<string>> {
    const revoked = new Map<string, Set<string>>();
    for (const node of statements) {
        if (!('GrantStmt' in node)) continue;
        const grant = node.GrantStmt;
        // No privileges listed is ALL, which EXECUTE is part of.
        const execute = (grant.privileges ?? []).every(
            (privilege) => 'AccessPriv' in privilege && privilege.AccessPriv.priv_name === 'execute',
        );
        if (grant.is_grant === true || grant.objtype !== 'OBJECT_FUNCTION' || !execute) continue;
        const roles = (grant.grantees ?? []).flatMap((grantee) =>
            'RoleSpec' in grantee
                ? [grantee.RoleSpec.roletype === 'ROLESPEC_PUBLIC' ? 'public' : (grantee.RoleSpec.rolename ?? '')]
                : [],
        );
        for (const object of grant.objects ?? []) {
            if (!('ObjectWithArgs' in object)) continue;
            const name = functionName(object.ObjectWithArgs.objname);
            revoked.set(name, new Set([...(revoked.get(name) ?? []), ...roles]));
        }
    }
    return revoked;
}

/** `schema.name` from a function's name list, with the schema an unqualified one is created in. */
function functionName(list: Node[] | undefined): string {
    const parts = names(list);
    return parts.length === 1 ? `public.${parts[0] ?? ''}` : parts.join('.');
}

/** The strings in a name list: `auth.uid` is `['auth', 'uid']`. */
const names = (list: unknown): string[] =>
    (Array.isArray(list) ? list : []).flatMap((item: unknown) => {
        const value = stringAt(recordAt(item, 'String'), 'sval');
        return value === undefined ? [] : [value];
    });

/** Whether an option's value turns it on: `true`, `on` or `1`, as a string or a boolean. */
const isOn = (arg: Node): boolean =>
    ('Boolean' in arg && arg.Boolean.boolval === true) ||
    ('String' in arg && ON.has((arg.String.sval ?? '').toLowerCase())) ||
    ('Integer' in arg && arg.Integer.ival === 1);

/** Visits every object under `node` by its key, saying whether a subquery wraps it. */
function walk(
    node: unknown,
    visit: (key: string, value: Record<string, unknown>, wrapped: boolean) => void,
    wrapped = false,
): void {
    if (Array.isArray(node)) {
        for (const item of node) walk(item, visit, wrapped);
        return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
        if (isRecord(value)) visit(key, value, wrapped);
        walk(value, visit, wrapped || key === 'SubLink');
    }
}
