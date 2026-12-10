/**
 * The family standards, asserted through ESLint's own resolver like the base in
 * eslint.test.js. Most of the rules are one implementation in src/eslint/rules given
 * each family's folders, so what is worth testing is that the folders arrive: a shared
 * rule that resolves in one family and not the other is how the two copies drifted before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript-eslint';

import { larry } from '../src/eslint/index.ts';
import { htmlSinkRules } from '../src/eslint/rules/html-sinks.ts';
import * as api from '../src/eslint/api/index.ts';
import * as electron from '../src/eslint/electron/index.ts';
import * as fullstack from '../src/eslint/fullstack/index.ts';
import * as library from '../src/eslint/library/index.ts';
import * as spa from '../src/eslint/spa/index.ts';
import * as tauri from '../src/eslint/tauri/index.ts';

const ROOT = '/tmp/lint-config-eslint-test';

/** The rule entry ESLint resolves for `file`, or 'absent'. */
const entryOf = async (config, file, rule) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
    if (resolved === undefined) return 'unlinted';
    return resolved.rules[rule] ?? 'absent';
};

const severityOf = async (config, file, rule) => {
    const entry = await entryOf(config, file, rule);
    return Array.isArray(entry) ? entry[0] : entry;
};

const apiConfig = (options) => larry({ preset: 'api', rootDir: ROOT, standards: api.apiStandards(options) });
const electronConfig = (options) =>
    larry({ preset: 'electron', rootDir: ROOT, standards: electron.electronStandards(options) });
const fullstackConfig = (options) =>
    larry({ preset: 'fullstack', rootDir: ROOT, standards: fullstack.fullstackStandards(options) });
const libraryConfig = (options) =>
    larry({ preset: 'library', rootDir: ROOT, standards: library.libraryStandards(options) });
const spaConfig = (options) => larry({ preset: 'spa', rootDir: ROOT, standards: spa.spaStandards(options) });
const tauriConfig = (options) => larry({ preset: 'tauri', rootDir: ROOT, standards: tauri.tauriStandards(options) });

test('every family exports the same shared selectors, not copies of them', () => {
    const shared = [
        'bannedCryptoModules',
        'configModuleSelectors',
        'noImportMetaEnv',
        'noSingleLetterDeclaration',
        'noFileURLToPath',
        'tsSourceSelectors',
        'noStoreLibraryPatterns',
        'aliasOnlyImportPatterns',
        'functionContractsPlugin',
    ];
    for (const name of shared) {
        assert.equal(electron[name], fullstack[name], name);
        assert.equal(spa[name], fullstack[name], name);
        assert.equal(tauri[name], fullstack[name], name);
    }
    for (const name of [
        'bannedCryptoModules',
        'configModuleSelectors',
        'noSingleLetterDeclaration',
        'tsSourceSelectors',
    ]) {
        assert.equal(library[name], fullstack[name], name);
    }
});

test('the shared rules reach each family’s own frontend', async () => {
    const rules = [
        '@intlify/vue-i18n/valid-plural-forms',
        '@intlify/vue-i18n/no-unknown-locale',
        'vue/require-typed-ref',
        'a11y/alt-text',
        'vue/no-v-html',
        'vue/no-unused-properties',
        'larry/no-unsanitized-html',
    ];
    for (const rule of rules) {
        assert.equal(await severityOf(electronConfig(), 'src/renderer/App.vue', rule), 2, `electron ${rule}`);
        assert.equal(await severityOf(fullstackConfig(), 'frontend/src/App.vue', rule), 2, `fullstack ${rule}`);
        assert.equal(await severityOf(spaConfig(), 'src/App.vue', rule), 2, `spa ${rule}`);
        assert.equal(await severityOf(tauriConfig(), 'src/App.vue', rule), 2, `tauri ${rule}`);
    }
});

test('the HTML sinks are banned in the code that runs in a page, not in its tests or in Node', async () => {
    const cases = [
        [electronConfig, 'src/renderer/utils/render.ts', 2],
        [electronConfig, 'src/renderer/utils/render.test.ts', 'absent'],
        [electronConfig, 'src/main/index.ts', 'absent'],
        [spaConfig, 'src/utils/render.ts', 2],
        [spaConfig, 'src/utils/__tests__/render.test.ts', 'absent'],
        [spaConfig, 'e2e/home.spec.ts', 'absent'],
        [tauriConfig, 'src/lib/render.ts', 2],
        [tauriConfig, 'src/lib/render.test.ts', 'absent'],
        [fullstackConfig, 'frontend/src/utils/render.ts', 2],
        [fullstackConfig, 'frontend/src/utils/__tests__/render.test.ts', 'absent'],
        [fullstackConfig, 'api/src/app.ts', 'absent'],
        [apiConfig, 'src/app.ts', 'absent'],
        [libraryConfig, 'src/index.ts', 'absent'],
    ];
    for (const [config, file, expected] of cases) {
        assert.equal(await severityOf(config(), file, 'larry/no-unsanitized-html'), expected, file);
    }
});

test('a RegExp built from unescaped text is banned in every family’s code, not in its tests', async () => {
    const cases = [
        [electronConfig, 'src/main/index.ts', 2],
        [electronConfig, 'src/renderer/utils/find.ts', 2],
        [electronConfig, 'src/renderer/utils/find.test.ts', 'absent'],
        [spaConfig, 'src/utils/find.ts', 2],
        [spaConfig, 'src/utils/__tests__/find.test.ts', 'absent'],
        [spaConfig, 'e2e/home.spec.ts', 'absent'],
        [tauriConfig, 'src/lib/find.ts', 2],
        [tauriConfig, 'src/lib/find.test.ts', 'absent'],
        [fullstackConfig, 'frontend/src/utils/find.ts', 2],
        [fullstackConfig, 'api/src/app.ts', 2],
        [fullstackConfig, 'frontend/src/utils/__tests__/find.test.ts', 'absent'],
        [fullstackConfig, 'api/src/routes/__tests__/media.test.ts', 'absent'],
        [apiConfig, 'src/app.ts', 2],
        [apiConfig, 'src/routes/__tests__/media.test.ts', 'absent'],
        [libraryConfig, 'src/index.ts', 2],
    ];
    for (const [config, file, expected] of cases) {
        assert.equal(await severityOf(config(), file, 'larry/no-unescaped-regexp'), expected, file);
    }
});

test('a .tsx file gets its family’s rules, and a .test.tsx the test relaxations', async () => {
    const families = [
        [electronConfig, 'src/renderer/components/Card.tsx', 'tests/renderer/Card.test.tsx'],
        [spaConfig, 'src/components/Card.tsx', 'src/components/__tests__/Card.test.tsx'],
        [tauriConfig, 'src/components/Card.tsx', 'tests/components/Card.test.tsx'],
        [fullstackConfig, 'frontend/src/components/Card.tsx', 'frontend/src/components/Card.test.tsx'],
    ];
    const sourceRules = [
        'larry/no-unsanitized-html',
        'larry/no-unescaped-regexp',
        'larry/catch-reports',
        '@typescript-eslint/explicit-function-return-type',
    ];
    for (const [config, source, testFile] of families) {
        for (const rule of sourceRules) assert.equal(await severityOf(config(), source, rule), 2, `${source} ${rule}`);
        assert.equal(await severityOf(config(), testFile, 'larry/no-unsanitized-html'), 'absent', testFile);
        assert.equal(
            await severityOf(config(), testFile, '@typescript-eslint/explicit-function-return-type'),
            'absent',
            testFile,
        );
    }
});

/** What the HTML-sink rule, as a family resolves it for its browser code, says about `code`. */
const sinkProblems = async (config, code) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const { rules } = await eslint.calculateConfigForFile(`${ROOT}/src/utils/render.ts`);
    const rule = 'larry/no-unsanitized-html';
    return new Linter({ configType: 'flat' })
        .verify(code, [
            {
                languageOptions: { parser: ts.parser, sourceType: 'module' },
                plugins: { larry: { rules: htmlSinkRules } },
                rules: { [rule]: rules[rule] },
            },
        ])
        .map(({ message }) => message);
};

test('a sanitizer the project names reaches the rule, called plainly or as a method', async () => {
    const config = spaConfig({
        security: { sanitizers: [{ name: 'renderInline', why: 'Escapes before it marks up.' }] },
    });
    assert.equal((await sinkProblems(spaConfig(), 'el.innerHTML = renderInline(cell);')).length, 1);
    assert.deepEqual(await sinkProblems(spaConfig(), 'el.innerHTML = escapeHtml(cell);'), []);
    assert.deepEqual(await sinkProblems(config, 'el.innerHTML = renderInline(cell);'), []);
    assert.deepEqual(await sinkProblems(config, 'el.innerHTML = this.renderInline(cell);'), []);
    assert.equal((await sinkProblems(config, 'el.innerHTML = renderInline(a) + b;')).length, 1);
});

test('a sanitizer named without a why stops the config from loading', () => {
    for (const why of [' ', undefined]) {
        assert.throws(
            () => spaConfig({ security: { sanitizers: [{ name: 'renderInline', why }] } }),
            /security\.sanitizers: `renderInline` has no `why`/,
        );
    }
});

test('a test whose expect sits behind an if is caught in every family', async () => {
    const rule = 'vitest/no-conditional-expect';
    assert.equal(await severityOf(electronConfig(), 'tests/thing.test.ts', rule), 2, 'electron');
    assert.equal(await severityOf(fullstackConfig(), 'api/src/__tests__/thing.test.ts', rule), 2, 'fullstack');
    assert.equal(await severityOf(spaConfig(), 'src/composables/__tests__/thing.test.ts', rule), 2, 'spa');
    assert.equal(await severityOf(tauriConfig(), 'tests/composables/thing.test.ts', rule), 2, 'tauri');
    assert.equal(await severityOf(apiConfig(), 'src/routes/__tests__/thing.test.ts', rule), 2, 'api');
});

test('the globally registered router and i18n components are not undefined components', async () => {
    const [severity, { ignorePatterns }] = await entryOf(
        fullstackConfig(),
        'frontend/src/App.vue',
        'vue/no-undef-components',
    );
    assert.equal(severity, 2);
    for (const name of ['RouterView', 'router-link', 'i18n-t']) {
        assert.ok(
            ignorePatterns.some((pattern) => new RegExp(pattern).test(name)),
            name,
        );
    }
    assert.ok(!ignorePatterns.some((pattern) => new RegExp(pattern).test('MediaCard')));
});

test('the full-stack locale files are linted where Orchid and Mosaic keep them', async () => {
    const rule = '@intlify/vue-i18n/no-missing-keys-in-other-locales';
    assert.equal(await severityOf(fullstackConfig(), 'frontend/src/i18n/locales/en.json', rule), 2);
    assert.equal(await severityOf(electronConfig(), 'assets/locales/en.json', rule), 2);
});

test('the SPA keeps its locale files where the full-stack frontend does, under src/i18n', async () => {
    const rule = '@intlify/vue-i18n/no-missing-keys-in-other-locales';
    assert.equal(await severityOf(spaConfig(), 'src/i18n/locales/en.json', rule), 2);
    const moved = spaConfig({ i18n: { localeFiles: 'src/locales/*.json' } });
    assert.equal(await severityOf(moved, 'src/locales/en.json', rule), 2);
});

test('the <i18n> block message names the folder the locales are really in', async () => {
    const entry = await entryOf(
        fullstackConfig({ i18n: { localeFiles: 'web/locales/*.json' } }),
        'frontend/src/App.vue',
        'vue/no-restricted-block',
    );
    assert.match(entry[1].message, /web\/locales\/<locale>\.json/);
});

test('customLocales lets a locale that is not a language code through', async () => {
    const config = electronConfig({ i18n: { customLocales: ['brainrot'] } });
    const entry = await entryOf(config, 'assets/locales/brainrot.json', '@intlify/vue-i18n/no-unknown-locale');
    assert.deepEqual(entry[1].locales, ['brainrot']);
});

test('i18n: false drops the i18n rules in every family', async () => {
    const rule = '@intlify/vue-i18n/no-missing-keys';
    assert.equal(await severityOf(electronConfig({ i18n: false }), 'src/renderer/App.vue', rule), 'absent');
    assert.equal(await severityOf(fullstackConfig({ i18n: false }), 'frontend/src/App.vue', rule), 'absent');
    assert.equal(await severityOf(spaConfig({ i18n: false }), 'src/App.vue', rule), 'absent');
    assert.equal(await severityOf(tauriConfig({ i18n: false }), 'src/App.vue', rule), 'absent');
});

test('globalStylesheet defaults to the family’s and can be set in either', async () => {
    const rule = 'vue/enforce-style-attribute';
    const plainAllowed = async (config, file) => (await entryOf(config, file, rule))[1].allow.includes('plain');

    assert.equal(await plainAllowed(electronConfig(), 'src/renderer/App.vue'), true);
    assert.equal(await plainAllowed(fullstackConfig(), 'frontend/src/App.vue'), false);
    assert.equal(await plainAllowed(spaConfig(), 'src/App.vue'), false);
    assert.equal(
        await plainAllowed(
            fullstackConfig({ html: { globalStylesheet: ['frontend/src/App.vue'] } }),
            'frontend/src/App.vue',
        ),
        true,
    );
});

test('markerFiles defaults to the family’s and can be set in either', async () => {
    const rule = 'no-warning-comments';
    assert.equal(await severityOf(electronConfig(), 'scripts/check.ts', rule), 0);
    assert.equal(await severityOf(electronConfig({ refactoring: { markerFiles: [] } }), 'scripts/check.ts', rule), 2);
    assert.equal(await severityOf(fullstackConfig(), 'eslint.config.js', rule), 0);
});

test('a declaration file may export default in every family — the *.vue shim has to', async () => {
    const rule = 'no-restricted-exports';
    assert.equal(await severityOf(electronConfig(), 'src/renderer/shims-vue.d.ts', rule), 'absent');
    assert.equal(await severityOf(fullstackConfig(), 'frontend/src/shims-vue.d.ts', rule), 'absent');
    assert.equal(await severityOf(fullstackConfig(), 'frontend/src/main.ts', rule), 2);
    assert.equal(await severityOf(spaConfig(), 'src/shims-vue.d.ts', rule), 'absent');
    assert.equal(await severityOf(spaConfig(), 'src/main.ts', rule), 2);
    assert.equal(await severityOf(tauriConfig(), 'src/shims-vue.d.ts', rule), 'absent');
    assert.equal(await severityOf(tauriConfig(), 'src/main.ts', rule), 2);
});

test('the SPA bans console in the app, not in its tests, and consoleAllowed opens one file', async () => {
    assert.equal(await severityOf(spaConfig(), 'src/main.ts', 'no-console'), 2);
    assert.equal(await severityOf(spaConfig(), 'src/__tests__/main.test.ts', 'no-console'), 'absent');
    const config = spaConfig({ logging: { consoleAllowed: ['src/App.vue'] } });
    assert.equal(await severityOf(config, 'src/App.vue', 'no-console'), 0);
    assert.equal(await severityOf(config, 'src/main.ts', 'no-console'), 2);
});

test('the SPA wires its own areas: crypto, import.meta.env and the test relaxations', async () => {
    const app = await entryOf(spaConfig(), 'src/App.vue', 'no-restricted-syntax');
    const selectors = app.slice(1).map((entry) => entry.selector);
    assert.ok(selectors.includes(spa.noImportMetaEnv.selector), 'import.meta.env');
    assert.ok(selectors.includes(spa.noFileURLToPath.selector), 'fileURLToPath');
    const imports = await entryOf(spaConfig(), 'src/App.vue', 'no-restricted-imports');
    assert.ok(
        imports[1].paths.some((path) => path.name === 'bcrypt'),
        'crypto',
    );
    const suite = 'src/components/__tests__/Card.test.ts';
    assert.equal(await severityOf(spaConfig(), suite, 'vue/require-typed-ref'), 0);
    assert.deepEqual(
        (await entryOf(spaConfig(), suite, 'no-restricted-syntax')).slice(1).map((entry) => entry.selector),
        [...spa.tsSourceSelectors, spa.noSingleLetterDeclaration, spa.noFileURLToPath].map((entry) => entry.selector),
    );
});

test('SPA tests sit beside their code, so they are named like it and need no return types', async () => {
    const file = 'src/composables/__tests__/useTheme.test.ts';
    assert.equal(await severityOf(spaConfig(), file, '@typescript-eslint/naming-convention'), 2);
    assert.equal(await severityOf(spaConfig(), file, '@typescript-eslint/explicit-function-return-type'), 'absent');
    assert.equal(
        await severityOf(
            spaConfig(),
            'src/composables/useTheme.ts',
            '@typescript-eslint/explicit-function-return-type',
        ),
        2,
    );
});

test('the SPA lints its tool configs as Node and leaves public/ alone', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: spaConfig(), cwd: ROOT });
    const vite = await eslint.calculateConfigForFile(`${ROOT}/vite.config.ts`);
    assert.ok('process' in vite.languageOptions.globals);
    const app = await eslint.calculateConfigForFile(`${ROOT}/src/main.ts`);
    assert.ok(!('process' in app.languageOptions.globals));
    assert.equal(await eslint.isPathIgnored(`${ROOT}/public/demos/app.js`), true);
});

test('every family bans same-directory relative imports, not only parent ones', () => {
    const groups = electron.aliasOnlyImportPatterns.flatMap((pattern) => pattern.group);
    assert.ok(groups.includes('./*'));
    assert.ok(groups.includes('../*'));
});

/** Whether `patterns` bans an import of `specifier`, asked of ESLint's own rule. */
const bans = (patterns, specifier) =>
    new Linter({ configType: 'flat' }).verify(`import x from '${specifier}';`, [
        {
            languageOptions: { sourceType: 'module' },
            rules: { 'no-restricted-imports': ['error', { patterns }] },
        },
    ]).length > 0;

test('a package ban covers the package and its subpaths, not a local module of the same name', () => {
    const cases = [
        [
            electron.rendererBannedImports.patterns,
            ['electron', 'electron/main', 'fs/promises', 'node:fs'],
            ['@/schemas/electron', './fs', '@/utils/path'],
        ],
        [
            electron.schemasBannedImports.patterns,
            ['vue', '@vue/reactivity', 'electron-log/main', '@angular/core', '@jsverse/transloco'],
            ['@/renderer/vue', 'vue-demi', '@/renderer/angular', 'rxjs'],
        ],
        [
            electron.mainBannedImports.patterns,
            ['vue', 'pinia', '@/renderer/App.vue', '@angular/common/http', 'react-dom/client'],
            ['@/main/vue-bridge', 'angular-json-parser'],
        ],
        [
            fullstack.sharedPackageBannedImports.patterns,
            ['mongodb', 'mongodb/lib/x', 'vue-router', '@types/express', '@angular/core', '@jsverse/transloco'],
            ['@/lib/mongodb', './express', 'vue-demi', 'rxjs'],
        ],
        [fullstack.noStoreLibraryPatterns, ['pinia', 'vuex/dist/vuex'], ['@/composables/pinia']],
    ];
    for (const [patterns, banned, allowed] of cases) {
        for (const specifier of banned) assert.ok(bans(patterns, specifier), `${specifier} should be banned`);
        for (const specifier of allowed) assert.ok(!bans(patterns, specifier), `${specifier} should be allowed`);
    }
});

test('the API family exports the full-stack backend selectors, not copies of them', () => {
    const shared = [
        'bannedCryptoModules',
        'configModuleSelectors',
        'noSingleLetterDeclaration',
        'noFileURLToPath',
        'tsSourceSelectors',
        'functionContractsPlugin',
        'apiRoutesOnlySelectors',
        'apiBannedImports',
        'dbBannedImports',
        'loggerCallSelectors',
        'noDirectErrorResponse',
        'errorHandlingSelectors',
        'libBannedImportPatterns',
        'wsGatewaySelectors',
        'wsEventNameSelectors',
        'wsGatewayBannedImports',
    ];
    for (const name of shared) assert.equal(api[name], fullstack[name], name);
    // Same rules, with the messages pointed at a single package's files.
    for (const name of ['apiSourceSelectors', 'dbApiWorkerSelectors', 'dbDbTsSelectors']) {
        assert.deepEqual(
            api[name].map((entry) => entry.selector),
            fullstack[name].map((entry) => entry.selector),
            name,
        );
        for (const { message } of api[name]) {
            assert.doesNotMatch(message, /api\/src|packages\/shared|shared package/, name);
        }
    }
});

/** The selectors and banned import names ESLint resolves for `file`. */
const restrictionsOf = async (config, file) => {
    const syntax = await entryOf(config, file, 'no-restricted-syntax');
    const imports = await entryOf(config, file, 'no-restricted-imports');
    return {
        selectors: Array.isArray(syntax) ? syntax.slice(1).map((entry) => entry.selector) : [],
        imports: Array.isArray(imports)
            ? imports.slice(1).flatMap((entry) => entry.paths.map((path) => path.name))
            : [],
    };
};

test('every API area resolves its whole list, since the last matching block replaces the rest', async () => {
    const has = (list, entries) => entries.every((entry) => list.includes(entry.selector));
    const routes = await restrictionsOf(apiConfig(), 'src/routes/users.ts');
    assert.ok(has(routes.selectors, api.apiSourceSelectors), 'AppError and the wire rules');
    assert.ok(has(routes.selectors, api.apiRoutesOnlySelectors), 'the routes-only rules');
    assert.ok(has(routes.selectors, api.dbApiWorkerSelectors), 'the Mongo rules');
    assert.ok(has(routes.selectors, api.loggerCallSelectors), 'the logger rules');
    assert.ok(has(routes.selectors, [api.noDirectErrorResponse]), 'errors go through AppError');
    for (const name of ['bcrypt', 'mongoose', 'express-rate-limit', 'lru-cache', 'compression']) {
        assert.ok(routes.imports.includes(name), name);
    }

    const gateway = await restrictionsOf(apiConfig(), 'src/gateway/socket.ts');
    assert.ok(has(gateway.selectors, api.wsGatewaySelectors) && has(gateway.selectors, api.apiSourceSelectors));
    assert.ok(gateway.imports.includes('@/lib/app-error.js') && gateway.imports.includes('mongoose'));

    // The handler answers errors directly, and lib/db.ts is where the client is built.
    const handler = await restrictionsOf(apiConfig(), 'src/middleware/error-handler.ts');
    assert.ok(!has(handler.selectors, [api.noDirectErrorResponse]) && has(handler.selectors, api.apiSourceSelectors));
    const db = await restrictionsOf(apiConfig(), 'src/lib/db.ts');
    assert.ok(
        has(db.selectors, api.dbDbTsSelectors) && !db.selectors.includes("NewExpression[callee.name='MongoClient']"),
    );

    const config = await restrictionsOf(apiConfig(), 'src/lib/config.ts');
    assert.ok(has(config.selectors, api.configModuleSelectors) && !has(config.selectors, api.apiSourceSelectors));
    assert.equal((await restrictionsOf(apiConfig(), 'db/migrations/001-init.js')).selectors.length > 0, true);
});

/** The messages ESLint reports for `code` in `file`, under the import rules the config resolves there. */
const importProblems = async (config, file, code) => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: config, cwd: ROOT });
    const { rules } = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
    const pick = (rule) => (rules[rule] === undefined ? {} : { [rule]: rules[rule] });
    return new Linter({ configType: 'flat' }).verify(code, [
        {
            languageOptions: { parser: ts.parser, sourceType: 'module' },
            plugins: { '@typescript-eslint': ts.plugin },
            rules: { ...pick('no-restricted-imports'), ...pick('@typescript-eslint/no-restricted-imports') },
        },
    ]);
};

/** A file where a layering ban applies, and a module from the layer it may not load. */
const LAYERING_CASES = [
    [apiConfig, 'src/lib/cache.ts', '@/services/users'],
    [spaConfig, 'src/utils/format.ts', '@/lib/http'],
    [fullstackConfig, 'api/src/lib/cache.ts', '@/services/users'],
    [fullstackConfig, 'worker/src/lib/queue.ts', '@/services/jobs'],
    [fullstackConfig, 'frontend/src/utils/format.ts', '@/lib/http'],
    [fullstackConfig, 'packages/shared/src/db/collections.ts', 'mongodb'],
    [fullstackConfig, 'packages/shared/src/types.ts', 'vue'],
];

test('a layering ban lets `import type` through, and a module ban does not', async () => {
    for (const [config, file, layer] of LAYERING_CASES) {
        const typeOnly = await importProblems(config(), file, `import type { Thing } from '${layer}';`);
        assert.equal(typeOnly.length, 0, `${file}: a type import is erased`);
        assert.equal((await importProblems(config(), file, `import { thing } from '${layer}';`)).length, 1, file);
        const crypto = await importProblems(config(), file, "import type { Options } from 'bcrypt';");
        assert.equal(crypto.length, 1, `${file}: crypto stays absolute`);
    }
});

test('the API switches drop only their own rules', async () => {
    const plain = apiConfig({ mongo: false, redis: false, ws: false });
    const routes = await restrictionsOf(plain, 'src/routes/users.ts');
    assert.ok(!routes.selectors.includes("NewExpression[callee.name='MongoClient']"), 'mongo: false');
    assert.ok(!routes.imports.includes('mongoose'), 'mongo: false');
    assert.ok(!routes.imports.includes('lru-cache') && !routes.imports.includes('express-rate-limit'), 'redis: false');
    assert.ok(
        routes.imports.includes('compression') && routes.imports.includes('bcrypt'),
        'the proxy and crypto bans stay',
    );
    assert.ok(routes.selectors.includes(api.apiSourceSelectors[0].selector), 'the HTTP rules stay');
    const gateway = await restrictionsOf(plain, 'src/gateway/socket.ts');
    assert.ok(!gateway.selectors.includes(api.wsGatewaySelectors[0].selector), 'ws: false');
    assert.deepEqual((await restrictionsOf(plain, 'db/migrations/001-init.js')).selectors, [], 'mongo: false');
});

test('the API is all Node: no browser globals, no Vue, and its tests are named like its code', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: apiConfig(), cwd: ROOT });
    const source = await eslint.calculateConfigForFile(`${ROOT}/src/index.ts`);
    assert.ok('process' in source.languageOptions.globals);
    assert.ok(!('window' in source.languageOptions.globals));
    // Prettier's config still lists the Vue formatting rules as off; the plugin itself is not loaded.
    assert.ok(!('vue' in source.plugins));
    assert.equal(await severityOf(apiConfig(), 'src/index.ts', 'no-console'), 2);
    assert.equal(await severityOf(apiConfig(), 'src/index.ts', 'larry/no-caught-message-leak'), 2);
    assert.equal(await severityOf(apiConfig(), 'src/__tests__/index.test.ts', 'no-console'), 'absent');
    assert.equal(
        await severityOf(apiConfig(), 'src/routes/__tests__/users.test.ts', '@typescript-eslint/naming-convention'),
        2,
    );
});

test('a library is all Node: no browser globals, no Vue, and its suites in test/ may be JavaScript', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: libraryConfig(), cwd: ROOT });
    for (const file of ['src/index.ts', 'test/index.test.js', 'test/index.test.ts']) {
        const resolved = await eslint.calculateConfigForFile(`${ROOT}/${file}`);
        assert.ok('process' in resolved.languageOptions.globals, file);
        assert.ok(!('window' in resolved.languageOptions.globals), file);
        assert.ok(!('vue' in resolved.plugins), file);
    }
    // Type-aware where there are types: a JavaScript suite gets the untyped rules only.
    assert.equal(await severityOf(libraryConfig(), 'test/index.test.ts', '@typescript-eslint/no-floating-promises'), 2);
    assert.equal(
        await severityOf(libraryConfig(), 'test/index.test.js', '@typescript-eslint/no-floating-promises'),
        'absent',
    );
    assert.equal(await severityOf(libraryConfig(), 'dist/index.js', 'no-console'), 'unlinted');
});

test('a library neither prints nor exits, except where a file says printing is its job', async () => {
    assert.equal(await severityOf(libraryConfig(), 'src/index.ts', 'no-console'), 2);
    assert.equal(await severityOf(libraryConfig(), 'test/index.test.js', 'no-console'), 'absent');
    const cli = libraryConfig({ logging: { consoleAllowed: ['src/cli.ts'] } });
    assert.equal(await severityOf(cli, 'src/cli.ts', 'no-console'), 0);
    assert.equal(await severityOf(cli, 'src/index.ts', 'no-console'), 2);

    const [severity, ...banned] = await entryOf(libraryConfig(), 'src/cli.ts', 'no-restricted-properties');
    assert.equal(severity, 2);
    assert.deepEqual(banned, [library.noProcessExit]);
});

test('a library reads process.env only in tests, scripts, tool configs and the files it names', async () => {
    const rule = 'no-process-env';
    assert.equal(await severityOf(libraryConfig(), 'src/index.ts', rule), 2);
    for (const file of ['test/index.test.js', 'scripts/release.ts', 'eslint.config.js']) {
        assert.equal(await severityOf(libraryConfig(), file, rule), 0, file);
    }
    const child = libraryConfig({ env: { processEnvAllowed: ['src/spawn.ts'] } });
    assert.equal(await severityOf(child, 'src/spawn.ts', rule), 0);
});

test('a library exports by name, except the shareable configs a tool loads by default export', async () => {
    const rule = 'no-restricted-exports';
    assert.equal(await severityOf(libraryConfig(), 'src/prettier.ts', rule), 2);
    const shareable = libraryConfig({ defaultExportAllowed: ['src/prettier.ts'] });
    assert.equal(await severityOf(shareable, 'src/prettier.ts', rule), 'absent');
});

test('a node:test suite cannot be focused, skipped or parked, and asserts strictly', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, baseConfig: libraryConfig(), cwd: ROOT });
    const [result] = await eslint.lintText(
        [
            "import { test, describe, it } from 'node:test';",
            "import assert from 'node:assert';",
            "test.only('a', () => assert.equal(1, 1));",
            "describe.skip('b', () => {});",
            "test('c', { todo: true }, () => {});",
            "// test('d', () => {});",
            "test('e', () => assert.ok(true));",
            // A reference wires a runner; only a call parks a case.
            'globalThis.itOnly = it.only;',
        ].join('\n'),
        { filePath: `${ROOT}/test/thing.test.js` },
    );
    const byLine = result.messages.map(({ line, ruleId }) => `${line} ${ruleId}`);
    assert.deepEqual(byLine, [
        '2 no-restricted-imports',
        '3 no-restricted-syntax',
        '4 no-restricted-syntax',
        '5 no-restricted-syntax',
        '6 vitest/no-commented-out-tests',
    ]);
});
