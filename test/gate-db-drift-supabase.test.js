/**
 * db-drift for `database: 'supabase'`: what the Data API makes of the migrations, each exposed
 * table's test and type, how each Edge Function lets a request in, and what ci:check runs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectDbDrift } from '../src/gates/db-drift.ts';

const tree = (t, files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'db-gate-sb-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [rel, body] of Object.entries(files)) {
        fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const HEAD = "set lock_timeout = '5s';\n\n";

const NOTES = `${HEAD}create table public.notes (
    id bigint generated always as identity primary key,
    owner_id uuid not null default auth.uid(),
    body text not null
);

alter table public.notes enable row level security;

create policy "owners read their notes" on public.notes
    for select to authenticated
    using ((select auth.uid()) = owner_id);

create policy "owners write their notes" on public.notes
    for insert to authenticated
    with check ((select auth.uid()) = owner_id);
`;

const MIGRATION = 'supabase/migrations/20260101000000_create_notes.sql';
const NEXT = 'supabase/migrations/20260101000100_next.sql';

const NOTES_TEST = `begin;
select plan(1);
set local role authenticated;
select is_empty('select * from public.notes', 'a stranger reads nothing');
select * from finish();
rollback;
`;

const TYPES = `export type Database = {
    public: {
        Tables: {
            notes: {
                Row: { body: string; id: number; owner_id: string };
            };
        };
    };
};
`;

const AUTH = {
    jwt_expiry: 900,
    enable_refresh_token_rotation: true,
    minimum_password_length: 8,
    password_requirements: 'lower_upper_letters_digits_symbols',
};

const CONFIG = (functions = {}, api = {}, auth = {}) =>
    JSON.stringify({
        api: { schemas: ['public', 'graphql_public'], ...api },
        auth: { ...AUTH, ...auth },
        functions: {
            classify: { verify_jwt: true, entrypoint: './functions/classify/index.ts' },
            ...functions,
        },
    });

const DENO = (overrides = {}) =>
    JSON.stringify({
        imports: { '@supabase/server': 'npm:@supabase/server@1.10.0', '@std/assert': 'jsr:@std/assert@1.0.19' },
        compilerOptions: {
            strict: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noImplicitReturns: true,
            noPropertyAccessFromIndexSignature: true,
            noUncheckedIndexedAccess: true,
            allowUnreachableCode: false,
            allowUnusedLabels: false,
            noFallthroughCasesInSwitch: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            ...overrides,
        },
    });

const handler = (options) => `import { withSupabase } from '@supabase/server';

export default {
    fetch: withSupabase(${options}, async () => Response.json({ ok: true })),
};
`;

const CLASSIFY = handler("{ auth: 'user', cors: { headers: { 'Access-Control-Allow-Origin': origin } } }");

const SCRIPTS = {
    'ci:check': 'npm run lint && npm run functions:check && npm run db:test',
    'functions:check': 'cd supabase/functions && deno fmt --check && deno lint && deno check . && deno test',
    'db:test': 'supabase test db',
};

/** A project that passes every rule, with named files replaced (or removed with null). */
const good = (overrides = {}) => {
    const files = {
        'package.json': JSON.stringify({ scripts: SCRIPTS }),
        'supabase/config.jsonc': `// The local stack.\n${CONFIG()}`,
        [MIGRATION]: NOTES,
        'supabase/tests/notes.test.sql': NOTES_TEST,
        'supabase/types/database.generated.ts': TYPES,
        'supabase/functions/deno.json': DENO(),
        'supabase/functions/deno.lock': '{}',
        'supabase/functions/classify/index.ts': CLASSIFY,
        'supabase/functions/_shared/http.ts': 'export const origin = "x";\n',
        ...overrides,
    };
    for (const [key, value] of Object.entries(files)) {
        if (value === null) delete files[key];
    }
    return files;
};

const run = (t, files) => inspectDbDrift({ root: tree(t, files), database: 'supabase' });
const whats = (result) => result.problems.map((p) => p.what);

/** Fails with exactly one problem, which matches `pattern`. */
const failsOnly = async (t, files, pattern) => {
    const result = await run(t, files);
    assert.equal(result.problems.length, 1, whats(result).join('\n'));
    assert.match(whats(result)[0], pattern);
    return result.problems[0];
};

test('a project that keeps every rule passes, and says what it checked', async (t) => {
    const result = await run(t, good());
    assert.deepEqual(whats(result), []);
    assert.match(result.summary, /1 exposed table/);
    assert.match(result.summary, /2 policies/);
    assert.match(result.summary, /1 Edge Function\b/);
    assert.match(result.summary, /Auth’s tokens short-lived and rotated/);
});

test('a moved folder stops the gate rather than passing on nothing', async (t) => {
    const result = await run(t, good({ 'supabase/types/database.generated.ts': null }));
    assert.deepEqual(whats(result), ['does not exist']);
});

test('a config that does not parse stops the gate', async (t) => {
    await failsOnly(t, good({ 'supabase/config.jsonc': '{ "api": ' }), /does not parse/);
});

test('a file the CLI cannot order is refused', async (t) => {
    await failsOnly(
        t,
        good({ 'supabase/migrations/create_more.sql': `${HEAD}select 1;`, 'supabase/migrations/.keep': '' }),
        /is not named like a migration/,
    );
});

test('a migration that does not parse is named', async (t) => {
    await failsOnly(t, good({ [NEXT]: `${HEAD}create tabel oops;` }), /does not parse/);
});

test('a migration that does not bound its lock wait fails', async (t) => {
    await failsOnly(t, good({ [NEXT]: 'select 1;' }), /does not start with SET lock_timeout/);
});

test('an exposed table needs row level security in the migration that creates it', async (t) => {
    const later = `${HEAD}create table tags (id bigint primary key);\n`;
    const problem = await failsOnly(
        t,
        good({
            [NEXT]: later,
            'supabase/tests/tags.test.sql': NOTES_TEST,
            'supabase/types/database.generated.ts': TYPES.replace('notes: {', 'tags: {\n Row: {};\n};\nnotes: {'),
        }),
        /creates public\.tags without enabling row level security/,
    );
    assert.equal(problem.file, NEXT);
});

test('a table in a schema the API does not serve owes none of it', async (t) => {
    const result = await run(
        t,
        good({ [NEXT]: `${HEAD}create schema private;\ncreate table private.log (id int);\n` }),
    );
    assert.deepEqual(whats(result), []);
});

test('the schemas the config exposes are the ones held to it', async (t) => {
    const items = `${HEAD}create table api.items (id int);\nalter table api.items enable row level security;\n`;
    assert.deepEqual(whats(await run(t, good({ [NEXT]: items }))), []);
    const result = await run(
        t,
        good({ 'supabase/config.jsonc': CONFIG({}, { schemas: ['public', 'api'] }), [NEXT]: items }),
    );
    assert.deepEqual(
        result.problems.map(({ file, what }) => `${file} ${what}`),
        [
            'supabase/tests/items.test.sql is missing',
            `supabase/types/database.generated.ts has no api.items, which ${path.basename(NEXT)} creates`,
        ],
    );
});

test('turning row level security off on an exposed table fails', async (t) => {
    await failsOnly(
        t,
        good({ [NEXT]: `${HEAD}alter table public.notes disable row level security;\n` }),
        /disables row level security on public\.notes/,
    );
});

test('a policy with no role applies to anon too', async (t) => {
    await failsOnly(
        t,
        good({ [NEXT]: `${HEAD}create policy "read" on public.notes for select using (true);\n` }),
        /applies to every role \(policy read\)/,
    );
});

test('auth.uid() outside a subquery runs once per row', async (t) => {
    await failsOnly(
        t,
        good({
            [NEXT]: `${HEAD}create policy "del" on public.notes for delete to authenticated using (auth.uid() = owner_id);\n`,
        }),
        /calls auth\.uid\(\) outside a subquery/,
    );
});

test('an altered policy is held to the same rules', async (t) => {
    await failsOnly(
        t,
        good({
            [NEXT]: `${HEAD}alter policy "owners read their notes" on public.notes using (auth.uid() = owner_id);\n`,
        }),
        /calls auth\.uid\(\) outside a subquery/,
    );
});

test('a policy that reads user_metadata lets users grant themselves access', async (t) => {
    await failsOnly(
        t,
        good({
            [NEXT]: `${HEAD}create policy "admins" on public.notes for select to authenticated
                using ((select auth.jwt()) -> 'user_metadata' ->> 'role' = 'admin');\n`,
        }),
        /reads user_metadata/,
    );
});

test('a view in an exposed schema runs as its caller', async (t) => {
    const view = 'create view public.recent as select * from public.notes;\n';
    await failsOnly(t, good({ [NEXT]: `${HEAD}${view}` }), /creates the view public\.recent without security_invoker/);
    const invoker = 'create view public.recent with (security_invoker = true) as select * from public.notes;\n';
    assert.deepEqual(whats(await run(t, good({ [NEXT]: `${HEAD}${invoker}` }))), []);
});

test('a materialized view stays out of exposed schemas', async (t) => {
    await failsOnly(
        t,
        good({ [NEXT]: `${HEAD}create materialized view public.counts as select count(*) from public.notes;\n` }),
        /creates the materialized view public\.counts in an exposed schema/,
    );
});

const DEFINER = (settings, revoke) => `${HEAD}create function private.touch() returns trigger
    language plpgsql security definer ${settings}
    as $$ begin return new; end; $$;
${revoke}`;

test('a security definer function fixes its search path and is revoked from the API', async (t) => {
    const revoke = 'revoke execute on function private.touch() from public, anon;\n';
    assert.deepEqual(whats(await run(t, good({ [NEXT]: DEFINER("set search_path = ''", revoke) }))), []);
    await failsOnly(t, good({ [NEXT]: DEFINER('', revoke) }), /security definer without set search_path = ''/);
    await failsOnly(
        t,
        good({ [NEXT]: DEFINER("set search_path = ''", 'revoke execute on function private.touch() from public;\n') }),
        /without revoking execute from anon/,
    );
});

test('each exposed table has a test, and the test leaves the superuser', async (t) => {
    const problem = await failsOnly(
        t,
        good({ 'supabase/tests/notes.test.sql': null, 'supabase/tests/helpers.sql': '' }),
        /is missing/,
    );
    assert.equal(problem.file, 'supabase/tests/notes.test.sql');
    await failsOnly(
        t,
        good({ 'supabase/tests/notes.test.sql': NOTES_TEST.replace('set local role authenticated;\n', '') }),
        /never sets a role/,
    );
});

test('the generated types know every exposed table', async (t) => {
    await failsOnly(
        t,
        good({ 'supabase/types/database.generated.ts': TYPES.replace('notes:', 'old_notes:') }),
        /has no public\.notes, which .* creates/,
    );
});

test('ci:check runs the database tests and the functions’ own tools', async (t) => {
    await failsOnly(
        t,
        good({ 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, 'db:test': 'echo skipped' } }) }),
        /ci:check does not run `supabase test db`/,
    );
    const result = await run(
        t,
        good({ 'package.json': JSON.stringify({ scripts: { ...SCRIPTS, 'functions:check': 'deno check .' } }) }),
    );
    assert.deepEqual(whats(result), [
        'ci:check does not run `deno fmt --check`',
        'ci:check does not run `deno lint`',
        'ci:check does not run `deno test`',
    ]);
});

test('a project without functions owes no Deno tools', async (t) => {
    const files = good({ 'package.json': JSON.stringify({ scripts: { 'ci:check': 'supabase test db' } }) });
    for (const rel of Object.keys(files).filter((key) => key.startsWith('supabase/functions/'))) delete files[rel];
    assert.deepEqual(whats(await run(t, files)), []);
});

test('deno.json pins every import to one version', async (t) => {
    const imports = { '@supabase/server': 'npm:@supabase/server@^1.10.0' };
    const deno = JSON.stringify({ ...JSON.parse(DENO()), imports });
    await failsOnly(t, good({ 'supabase/functions/deno.json': deno }), /imports @supabase\/server .* not one exact/);
});

test('deno.json repeats the base checking flags, and the lock is committed', async (t) => {
    await failsOnly(
        t,
        good({ 'supabase/functions/deno.json': DENO({ noUncheckedIndexedAccess: false }) }),
        /does not set compilerOptions\.noUncheckedIndexedAccess to true/,
    );
    await failsOnly(t, good({ 'supabase/functions/deno.lock': null }), /is missing/);
    await failsOnly(t, good({ 'supabase/functions/deno.json': null }), /is missing/);
});

test('the config says what the gateway checks for each function', async (t) => {
    await failsOnly(
        t,
        good({ 'supabase/config.jsonc': CONFIG({ classify: {} }) }),
        /does not set functions\.classify\.verify_jwt/,
    );
});

test('a function names who may call it, and the gateway lets them through', async (t) => {
    const origin = "cors: { headers: { 'Access-Control-Allow-Origin': origin } }";
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': handler(`{ ${origin} }`) }),
        /does not name its auth mode/,
    );
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': handler(`{ auth: ['user', 'publishable'], ${origin} }`) }),
        /accepts publishable while the config sets verify_jwt/,
    );
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': 'export default { fetch: () => new Response() };\n' }),
        /does not pass an object literal to withSupabase/,
    );
});

test("a function's CORS names an origin, or is off", async (t) => {
    const star = "{ auth: 'user', cors: { headers: { 'access-control-allow-origin': '*' } } }";
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': handler(star) }),
        /Access-Control-Allow-Origin other than \*/,
    );
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': handler("{ auth: 'user' }") }),
        /Access-Control-Allow-Origin other than \*/,
    );
    const off = handler("{ auth: 'user', cors: 'disabled' }");
    assert.deepEqual(whats(await run(t, good({ 'supabase/functions/classify/index.ts': off }))), []);
});

test('each deployable function has its entry, and shared folders are not functions', async (t) => {
    await failsOnly(
        t,
        good({ 'supabase/functions/classify/index.ts': null, 'supabase/functions/classify/x.ts': '' }),
        /is missing/,
    );
});

test('Auth hands out short-lived, rotated tokens', async (t) => {
    const config = (auth) => ({ 'supabase/config.jsonc': CONFIG({}, {}, auth) });
    await failsOnly(t, good(config({ jwt_expiry: 3600 })), /sets auth\.jwt_expiry to 3600, not at most 900/);
    await failsOnly(t, good(config({ jwt_expiry: undefined })), /to nothing \(Auth then uses 3600\)/);
    await failsOnly(t, good(config({ jwt_expiry: '900' })), /to "900"/);
    await failsOnly(t, good(config({ enable_refresh_token_rotation: false })), /enable_refresh_token_rotation to true/);
    assert.deepEqual(whats(await run(t, good(config({ jwt_expiry: 300 })))), []);
});

test("Auth refuses a password the baseline would, whatever the app's form checks", async (t) => {
    const config = (auth) => ({ 'supabase/config.jsonc': CONFIG({}, {}, auth) });
    await failsOnly(t, good(config({ minimum_password_length: 6 })), /minimum_password_length to 6, not at least 8/);
    await failsOnly(t, good(config({ minimum_password_length: undefined })), /to nothing \(Auth then takes 6\)/);
    await failsOnly(
        t,
        good(config({ password_requirements: 'lower_upper_letters_digits' })),
        /password_requirements to "lower_upper_letters_digits_symbols"/,
    );
    assert.deepEqual(whats(await run(t, good(config({ minimum_password_length: 12 })))), []);
});
