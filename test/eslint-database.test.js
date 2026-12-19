/**
 * `database` in larry.config.ts, as `larry()` reads it: what a backend stores its data in.
 * MongoDB when left out; `'none'` drops the database rules from every backend area and
 * nothing else.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint, Linter } from 'eslint';

import { larry } from '../src/eslint/index.ts';
import { BACKEND_FAMILIES, DATABASES } from '../src/eslint/database.ts';
import { apiStandards } from '../src/eslint/api/index.ts';
import { fullstackStandards } from '../src/eslint/fullstack/index.ts';
import { spaStandards } from '../src/eslint/spa/index.ts';
import { postgresSelectors } from '../src/eslint/api/postgres.ts';
import { statedRoot } from './presets/stated-root.js';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A project root whose larry.config.ts holds `config`, the file's whole text. */
const rootWith = (config) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-database-'));
    roots.push(root);
    writeFileSync(path.join(root, 'larry.config.ts'), config);
    return root;
};

/** Whether a resolved rule entry is switched on. */
const isOn = (entry) => Array.isArray(entry) && entry[0] !== 'off' && entry[0] !== 0;

/**
 * The selectors and banned import names ESLint resolves for `file`, from whichever import rule is on:
 * the base one, or typescript-eslint's where a ban lets type imports through. `typeOnly` names those.
 */
const restrictionsOf = async (config, root, file) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const { rules } = await eslint.calculateConfigForFile(`${root}/${file}`);
    const syntax = rules['no-restricted-syntax'];
    const imports = [rules['no-restricted-imports'], rules['@typescript-eslint/no-restricted-imports']].find(isOn);
    const paths = imports === undefined ? [] : imports.slice(1).flatMap((entry) => entry.paths);
    return {
        selectors: isOn(syntax) ? syntax.slice(1).map((entry) => entry.selector) : [],
        imports: paths.map((p) => p.name),
        typeOnly: paths.filter((p) => p.allowTypeImports === true).map((p) => p.name),
    };
};

const MONGO_CLIENT = "NewExpression[callee.name='MongoClient']";

/** Each backend family, with a file in its api, a migration and, where it has one, a service. */
const BACKENDS = [
    ['api', apiStandards, ['src/routes/users.ts'], 'db/migrations/001-init.js'],
    [
        'fullstack',
        fullstackStandards,
        ['api/src/routes/users.ts', 'worker/src/jobs/sync.ts'],
        'db/migrations/001-init.js',
    ],
];

test("database: 'mongo' holds every backend area to the Mongo rules", async () => {
    for (const [family, standards, files, migration] of BACKENDS) {
        const root = statedRoot(family);
        const config = larry({ preset: family, rootDir: root, standards: standards() });
        for (const file of files) {
            const { selectors, imports } = await restrictionsOf(config, root, file);
            assert.ok(selectors.includes(MONGO_CLIENT) && imports.includes('mongoose'), `${family} ${file}`);
        }
        assert.ok((await restrictionsOf(config, root, migration)).selectors.length > 0, `${family} migration`);
    }
});

test("database: 'none' drops the Mongo rules from every backend area, and nothing else", async () => {
    for (const [family, standards, files, migration] of BACKENDS) {
        const root = statedRoot(family, { database: 'none' });
        const config = larry({ preset: family, rootDir: root, standards: standards() });
        for (const file of files) {
            const { selectors, imports } = await restrictionsOf(config, root, file);
            assert.ok(!selectors.includes(MONGO_CLIENT) && !imports.includes('mongoose'), `${family} ${file}`);
            assert.ok(imports.includes('bcrypt') && imports.includes('lru-cache'), `${family} ${file} keeps the rest`);
        }
        assert.deepEqual((await restrictionsOf(config, root, migration)).selectors, [], `${family} migration`);
    }
});

test('a family that stores data fails the config when it names no database, saying what to write', () => {
    const expected = {
        api: /api projects name what they store their data in: database: 'mongo', 'postgres' or 'none'\./,
        fullstack: /fullstack projects name what they store their data in: database: 'mongo', 'postgres' or 'none'\./,
        spa: /spa projects name what they store their data in: database: 'supabase' or 'none'\./,
    };
    for (const [family, message] of Object.entries(expected)) {
        assert.throws(() => larry({ preset: family, rootDir: statedRoot(family, { database: undefined }) }), message);
    }
});

test('a family with a backend fails the config when it names no architecture, saying what to write', () => {
    assert.throws(
        () => larry({ preset: 'api', rootDir: statedRoot('api', { architecture: undefined }) }),
        /api projects name how their backend is built: architecture: 'layered'\.$/,
    );
    assert.throws(
        () => larry({ preset: 'fullstack', rootDir: statedRoot('fullstack', { architecture: undefined }) }),
        /fullstack projects name how their backend is built: architecture: 'layered' or 'hexagonal'\. layered for routes, services and lib\/; hexagonal for a core package/,
    );
});

test('database names one the family stores its data in, and one larry() knows', () => {
    const spa = statedRoot('spa', { database: 'mongo' });
    assert.throws(
        () => larry({ preset: 'spa', rootDir: spa, standards: spaStandards() }),
        /in spa projects, database is 'supabase' or 'none', not "mongo"\./,
    );
    const supabase = statedRoot('spa', { database: 'supabase' });
    assert.doesNotThrow(() => larry({ preset: 'spa', rootDir: supabase, standards: spaStandards() }));
    const onApi = statedRoot('api', { database: 'supabase' });
    assert.throws(
        () => larry({ preset: 'api', rootDir: onApi, standards: apiStandards() }),
        /in api projects, database is 'mongo', 'postgres' or 'none', not "supabase"\./,
    );
    const api = statedRoot('api', { database: 'mysql' });
    assert.throws(
        () => larry({ preset: 'api', rootDir: api, standards: apiStandards() }),
        /database is 'mongo', 'postgres' or 'none', not "mysql"\./,
    );
});

test('apiStandards({ mongo }) points at larry.config.ts, where the database is named now', () => {
    assert.throws(() => apiStandards({ mongo: false }), /moved to larry\.config\.ts.*database: 'none'/);
});

test("a backend's database stacks the shared group first, and every database its own last, each group once", () => {
    for (const [name, { groups, families }] of Object.entries(DATABASES)) {
        const backend = families.some((family) => BACKEND_FAMILIES.includes(family));
        assert.equal(groups[0] === 'shared', backend, `${name} starts with the shared group only on a backend`);
        assert.equal(groups.at(-1), name, `${name} ends with its own group`);
        assert.equal(new Set(groups).size, groups.length, `${name} names each group once`);
    }
});

const SELECT_ALL = "CallExpression[callee.property.name='selectAll']";

/** Each backend family's db modules, where the driver is created, and a file that only queries. */
const POSTGRES_BACKENDS = [
    ['api', apiStandards, ['src/lib/db.ts'], ['src/routes/users.ts'], 'db/migrations/20260101000000000_init.ts'],
    [
        'fullstack',
        fullstackStandards,
        ['api/src/lib/db.ts', 'worker/src/lib/db.ts'],
        ['api/src/routes/users.ts', 'worker/src/jobs/sync.ts'],
        'db/migrations/20260101000000000_init.ts',
    ],
];

test("database: 'postgres' swaps the Mongo rules for its own in every backend area", async () => {
    for (const [family, standards, dbModules, queries, migration] of POSTGRES_BACKENDS) {
        const root = statedRoot(family, { database: 'postgres' });
        const config = larry({ preset: family, rootDir: root, standards: standards() });
        for (const file of [...dbModules, ...queries]) {
            const { selectors, imports } = await restrictionsOf(config, root, file);
            assert.ok(selectors.includes(SELECT_ALL) && !selectors.includes(MONGO_CLIENT), `${family} ${file}`);
            assert.ok(imports.includes('@prisma/client') && !imports.includes('mongoose'), `${family} ${file}`);
            assert.ok(imports.includes('uuid') && imports.includes('bcrypt'), `${family} ${file} keeps the rest`);
        }
        assert.ok((await restrictionsOf(config, root, migration)).selectors.length > 0, `${family} migration`);
    }
});

test('the Postgres driver is imported in the db module only, and as a type anywhere', async () => {
    for (const [family, standards, dbModules, queries] of POSTGRES_BACKENDS) {
        const root = statedRoot(family, { database: 'postgres' });
        const config = larry({ preset: family, rootDir: root, standards: standards() });
        for (const file of dbModules) {
            const { imports } = await restrictionsOf(config, root, file);
            assert.ok(!imports.includes('pg') && !imports.includes('kysely'), `${family} ${file} creates the pool`);
        }
        for (const file of queries) {
            const { typeOnly } = await restrictionsOf(config, root, file);
            assert.deepEqual(typeOnly.sort(), ['kysely', 'pg'], `${family} ${file}`);
        }
    }
});

test('a db module moved out of lib/ loads the driver, with neither import rule refusing it', async () => {
    const root = statedRoot('api', { database: 'postgres' });
    const config = larry({
        preset: 'api',
        rootDir: root,
        layout: { dbModule: 'src/db.ts' },
        standards: apiStandards(),
    });
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const { rules } = await eslint.calculateConfigForFile(`${root}/src/db.ts`);
    // Both rules, since a block that switches one on must not leave the other's older list running.
    const banned = [rules['no-restricted-imports'], rules['@typescript-eslint/no-restricted-imports']]
        .filter(isOn)
        .flatMap((entry) => entry.slice(1).flatMap((options) => options.paths.map((p) => p.name)));
    assert.ok(banned.includes('bcrypt') && banned.includes('@prisma/client'), 'keeps the rest');
    assert.ok(!banned.includes('pg') && !banned.includes('kysely'), banned.join(', '));
});

test("a Postgres project's generated types are not linted, and a Mongo project lints the same file", async () => {
    const postgres = statedRoot('api', { database: 'postgres' });
    const eslint = new ESLint({
        overrideConfigFile: true,
        baseConfig: larry({ preset: 'api', rootDir: postgres, standards: apiStandards() }),
        cwd: postgres,
    });
    assert.equal(await eslint.isPathIgnored(`${postgres}/db/types.generated.ts`), true);
    const mongo = statedRoot('api');
    const mongoLint = new ESLint({
        overrideConfigFile: true,
        baseConfig: larry({ preset: 'api', rootDir: mongo, standards: apiStandards() }),
        cwd: mongo,
    });
    assert.equal(await mongoLint.isPathIgnored(`${mongo}/db/types.generated.ts`), false);
});

test('a Postgres query takes values as parameters and names its columns and tables in the source', () => {
    const linter = new Linter();
    const rules = { 'no-restricted-syntax': ['error', ...postgresSelectors().application] };
    const reported = (code) => linter.verify(`${code};`, { rules }).map((message) => message.message);
    const refused = {
        'sql.raw(sort)': 'sql.raw() and CompiledQuery.raw()',
        'sql.raw(`order by ${sort}`)': 'sql.raw() and CompiledQuery.raw()',
        'CompiledQuery.raw(text, [id])': 'sql.raw() and CompiledQuery.raw()',
        'sql.ref(field)': 'sql.ref(), sql.id(), sql.table() and db.dynamic',
        "sql.id('public', table)": 'sql.ref(), sql.id(), sql.table() and db.dynamic',
        'sql.table(name)': 'sql.ref(), sql.id(), sql.table() and db.dynamic',
        'db.dynamic.ref(sort)': 'sql.ref(), sql.id(), sql.table() and db.dynamic',
        'trx.dynamic.table(name)': 'sql.ref(), sql.id(), sql.table() and db.dynamic',
        'sql.lit(email)': 'sql.lit() writes the value into the SQL text',
    };
    for (const [code, start] of Object.entries(refused)) {
        const messages = reported(code);
        assert.ok(messages.length === 1 && messages[0].startsWith(start), `${code}: ${messages.join(' | ')}`);
    }
    const allowed = [
        "sql.raw('now()')",
        'CompiledQuery.raw(`select id from users where email = $1`, [email])',
        "sql.ref('users.created_at')",
        "sql.id('public', 'users')",
        "db.dynamic.ref('created_at')",
        'sql.lit(10)',
        'sql`select id from users where email = ${email}`',
        "db.selectFrom('users').select('id').orderBy({ newest: 'created_at', title: 'title' }[sort])",
    ];
    for (const code of allowed) assert.deepEqual(reported(code), [], code);
});

test("database: 'supabase' leaves the CLI's types to the CLI, and still lints the functions", async () => {
    const ignored = async (root) => {
        const eslint = new ESLint({
            overrideConfigFile: true,
            baseConfig: larry({ preset: 'spa', rootDir: root, standards: spaStandards() }),
            cwd: root,
        });
        return {
            types: await eslint.isPathIgnored(`${root}/supabase/types/database.generated.ts`),
            functions: await eslint.isPathIgnored(`${root}/supabase/functions/notes/index.ts`),
        };
    };
    assert.deepEqual(await ignored(statedRoot('spa', { database: 'supabase' })), {
        types: true,
        functions: false,
    });
    assert.deepEqual(await ignored(statedRoot('spa')), { types: false, functions: false });
});

test('architecture names one the family is built as, and one larry() knows', () => {
    const hexagonalApi = statedRoot('api', { architecture: 'hexagonal' });
    assert.throws(
        () => larry({ preset: 'api', rootDir: hexagonalApi, standards: apiStandards() }),
        /in api projects, architecture is 'layered', not "hexagonal"\./,
    );
    const spa = statedRoot('spa', { architecture: 'layered' });
    assert.throws(
        () => larry({ preset: 'spa', rootDir: spa, standards: spaStandards() }),
        /architecture is for a family with a backend/,
    );
    const computed = rootWith(
        "const a = 'layered';\nexport default { family: 'api', database: 'mongo', architecture: a };\n",
    );
    assert.throws(
        () => larry({ preset: 'api', rootDir: computed, standards: apiStandards() }),
        /write `architecture` as a string in the object itself/,
    );
});
