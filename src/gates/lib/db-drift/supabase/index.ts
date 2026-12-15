/**
 * Supabase's drift checks. The browser talks to the database directly, so row-level security
 * is the whole of the access control: the migrations are held to it (migrations.ts), each
 * exposed table to a pgTAP test that runs as the API's roles and to the generated types, and
 * each Edge Function to saying who may call it (functions.ts), and Auth's config to the security
 * baseline (auth.ts). Then `ci:check` runs the tools that prove the rest.
 */
import fs from 'node:fs';
import path from 'node:path';

import { parse } from 'libpg-query';

import { runsCommand } from '../../gate-wiring.ts';
import { readJson, recordAt } from '../../json.ts';
import { plural } from '../../report.ts';
import type { DriftContext, DriftGroup, DriftResult } from '../group.ts';
import { checkAuth } from './auth.ts';
import { checkFunctions } from './functions.ts';
import { checkMigrations, type ExposedTable } from './migrations.ts';
import { CONFIG, exposedSchemas, MIGRATIONS, readConfig, TESTS, TYPES, type SupabaseState } from './state.ts';

/** `supabase migration new <name>`: the UTC time to the second, then the name. */
const MIGRATION_NAME = /^\d{14}_[a-z0-9_]+\.sql$/;

/** What `ci:check` must run, and why each. The Deno ones only where there are functions. */
const TOOLS: { command: RegExp; name: string; functions: boolean; why: string }[] = [
    {
        command: /\bsupabase\s+test\s+db\b/,
        name: 'supabase test db',
        functions: false,
        why: 'It runs the pgTAP tests, the only proof that each policy lets in who it should and keeps out who it should not.',
    },
    {
        command: /\bdeno\s+fmt\s+--check\b/,
        name: 'deno fmt --check',
        functions: true,
        why: 'Deno formats the functions, as Prettier does the app, and Prettier leaves them alone.',
    },
    {
        command: /\bdeno\s+lint\b/,
        name: 'deno lint',
        functions: true,
        why: 'Deno lints the functions; ESLint leaves them alone.',
    },
    {
        command: /\bdeno\s+check\b/,
        name: 'deno check',
        functions: true,
        why: "The app's typecheck reaches only the code it imports, so nothing else typechecks the functions.",
    },
    {
        command: /\bdeno\s+test\b/,
        name: 'deno test',
        functions: true,
        why: "The app's test runner never loads Deno code, so the functions' tests run only here.",
    },
];

/** The Supabase CLI fixes every path, so the group reads no options. */
export const supabaseDrift: DriftGroup<unknown> = {
    notChecked:
        'Whether a policy says what the data means (only the pgTAP tests prove that, and only for the cases they write), whether a function that uses ctx.supabaseAdmin should have used the caller’s client, whether the hosted project matches config.jsonc (`supabase config push` sends only part of it), and whether CI starts the local stack before `supabase test db`.',
    anchors: (): string[] => [CONFIG, MIGRATIONS, TESTS, TYPES],
    inspect: async (_options, context): Promise<DriftResult> => {
        const config = readConfig(context);
        if (config === null) return { halted: true };
        const onDisk = fs
            .readdirSync(path.join(context.root, MIGRATIONS))
            .filter((file) => !file.startsWith('.'))
            .sort();

        // ── 0. Every file is a migration the CLI orders by time ──────────────
        for (const file of onDisk.filter((name) => !MIGRATION_NAME.test(name))) {
            context.fail(
                `${MIGRATIONS}/${file}`,
                'is not named like a migration (`<14-digit UTC time>_<snake_name>.sql`)',
                'The CLI applies the folder in the order of the number in front, and skips a file it cannot read a version from. Create each with `supabase migration new <name>`.',
            );
        }
        const state: SupabaseState = {
            config,
            exposed: exposedSchemas(config),
            migrationsDir: MIGRATIONS,
            migrationFiles: onDisk.filter((name) => MIGRATION_NAME.test(name)),
        };

        const { tables, policies } = await checkMigrations(state, context);
        await checkTests(tables, context);
        checkTypes(tables, context);
        const functions = checkFunctions(state, context);
        checkTools(functions > 0, context);
        checkAuth(state, context);

        return {
            halted: false,
            summary:
                `${plural(tables.length, 'exposed table')} each behind row level security, tested as the API's roles and typed; ` +
                `${plural(policies, 'policy', 'policies')} each naming its role; ` +
                `${plural(functions, 'Edge Function')} each naming its callers and its origin; ` +
                `${plural(state.migrationFiles.length, 'migration')} each parsed; ` +
                'Auth’s tokens short-lived and rotated, its passwords held to the baseline.',
        };
    },
};

/** Each exposed table has a pgTAP test, and the test leaves the superuser, whom RLS never stops. */
async function checkTests(tables: ExposedTable[], { exists, read, fail }: DriftContext): Promise<void> {
    for (const { name } of tables) {
        const rel = `${TESTS}/${name}.test.sql`;

        // ── 16. Every exposed table has a test ───────────────────────────────
        if (!exists(rel)) {
            fail(
                rel,
                'is missing',
                `The policies on ${name} are its whole access control, and nothing else runs them. The test proves each role reads and writes what it should and nothing more.`,
            );
            continue;
        }

        // ── 17. It runs as the API's roles ───────────────────────────────────
        let switches = false;
        try {
            const result = await parse(read(rel));
            switches = (result.stmts ?? []).some(
                ({ stmt }) => stmt !== undefined && 'VariableSetStmt' in stmt && stmt.VariableSetStmt.name === 'role',
            );
        } catch {
            // A test that does not parse fails `supabase test db`, which reports it better.
        }
        if (!switches) {
            fail(
                rel,
                'never sets a role (`set local role authenticated;`)',
                'The tests run as postgres, which skips row level security, so a test that never leaves it passes whatever the policies say.',
            );
        }
    }
}

/** The generated types know every exposed table, so the app's queries are checked against what the migrations build. */
function checkTypes(tables: ExposedTable[], { read, fail }: DriftContext): void {
    const types = read(TYPES);
    for (const { schema, name, file } of tables) {
        // ── 18. The types are regenerated after a migration ──────────────────
        if (new RegExp(`\\b${RegExp.escape(name)}: \\{\\s*Row: \\{`).test(types)) continue;
        fail(
            TYPES,
            `has no ${schema}.${name}, which ${file} creates`,
            'The app and the functions type every query against this file, so until it is regenerated they are checked against a database that no longer exists. Run `supabase gen types typescript --local` after `supabase db reset`.',
        );
    }
}

/** `ci:check` runs the tools that check what this gate cannot. */
function checkTools(hasFunctions: boolean, { root, fail }: DriftContext): void {
    const scripts = recordAt(readJson(path.join(root, 'package.json')), 'scripts');
    const ciCheck = scripts['ci:check'];
    for (const tool of TOOLS.filter((candidate) => hasFunctions || !candidate.functions)) {
        // ── 19. ci:check runs the database's and the functions' own tools ────
        if (typeof ciCheck === 'string' && runsCommand(ciCheck, scripts, tool.command)) continue;
        fail('package.json', `ci:check does not run \`${tool.name}\``, tool.why);
    }
}
