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
import { ESLint } from 'eslint';

import { larry } from '../src/eslint/index.ts';
import { DATABASES } from '../src/eslint/database.ts';
import { apiStandards } from '../src/eslint/api/index.ts';
import { fullstackStandards } from '../src/eslint/fullstack/index.ts';
import { spaStandards } from '../src/eslint/spa/index.ts';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A project root whose larry.config.ts holds `config`, the file's whole text. */
const rootWith = (config) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-database-'));
    roots.push(root);
    writeFileSync(path.join(root, 'larry.config.ts'), config);
    return root;
};

/** The selectors and banned import names ESLint resolves for `file`. */
const restrictionsOf = async (config, root, file) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: root });
    const { rules } = await eslint.calculateConfigForFile(`${root}/${file}`);
    const syntax = rules['no-restricted-syntax'];
    const imports = rules['no-restricted-imports'];
    return {
        selectors: Array.isArray(syntax) ? syntax.slice(1).map((entry) => entry.selector) : [],
        imports: Array.isArray(imports) ? imports.slice(1).flatMap((entry) => entry.paths.map((p) => p.name)) : [],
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

test('a backend stores its data in MongoDB when larry.config.ts names no database', async () => {
    for (const [family, standards, files, migration] of BACKENDS) {
        const root = rootWith(`export default { family: '${family}' };\n`);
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
        const root = rootWith(`export default { family: '${family}', database: 'none' };\n`);
        const config = larry({ preset: family, rootDir: root, standards: standards() });
        for (const file of files) {
            const { selectors, imports } = await restrictionsOf(config, root, file);
            assert.ok(!selectors.includes(MONGO_CLIENT) && !imports.includes('mongoose'), `${family} ${file}`);
            assert.ok(imports.includes('bcrypt') && imports.includes('lru-cache'), `${family} ${file} keeps the rest`);
        }
        assert.deepEqual((await restrictionsOf(config, root, migration)).selectors, [], `${family} migration`);
    }
});

test('database is for a family with a backend, and one larry() knows', () => {
    const spa = rootWith("export default { family: 'spa', database: 'mongo' };\n");
    assert.throws(
        () => larry({ preset: 'spa', rootDir: spa, standards: spaStandards() }),
        /database is for a family with a backend: api, fullstack\. A spa project has none: remove the line\./,
    );
    const api = rootWith("export default { family: 'api', database: 'mysql' };\n");
    assert.throws(
        () => larry({ preset: 'api', rootDir: api, standards: apiStandards() }),
        /database is 'mongo' or 'none', not "mysql"\./,
    );
});

test('apiStandards({ mongo }) points at larry.config.ts, where the database is named now', () => {
    assert.throws(() => apiStandards({ mongo: false }), /moved to larry\.config\.ts.*database: 'none'/);
});

test('every database stacks the shared group first and its own last, each group once', () => {
    for (const [name, { groups }] of Object.entries(DATABASES)) {
        assert.equal(groups[0], 'shared', `${name} starts with the shared group`);
        assert.equal(groups.at(-1), name, `${name} ends with its own group`);
        assert.equal(new Set(groups).size, groups.length, `${name} names each group once`);
    }
});
