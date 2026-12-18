/**
 * A hexagonal backend's own areas, beside the api's, which ./areas.ts re-maps to its
 * driving adapters: the core, the driven adapters, and each process's config module,
 * which sits at `src/config.ts` beside its composition root. Then which part may import
 * which: every arrow points at the core, and the core names nothing outside itself.
 */
import { outboundCallSelectors } from '../api/api.ts';
import { backendBannedImports, NOT_TESTS, syntaxBlock, testsBlock } from '../api/areas.ts';
import { driverBans, type DatabaseRules } from '../api/database-rules.ts';
import { errorHandlingSelectors } from '../api/error-handling.ts';
import { loggerCallSelectors } from '../api/logging.ts';
import type { Database } from '../database.ts';
import type { ApiLayout, FullstackLayout } from '../presets.ts';
import { noSingleLetterDeclaration } from '../rules/code-style.ts';
import type { SyntaxBan } from '../rules/code-style.ts';
import { configModuleSelectors } from '../rules/env.ts';
import { importBans, layeredImports, type RestrictedPath } from '../rules/layering.ts';
import { tsSourceSelectors } from '../rules/typescript.ts';

/** The core's AppError takes its code first: a status is HTTP's, so it has none. */
const MESSAGE_ARGS = { AppError: 1 };

/** The domain is the core's synchronous half: what it decides, a test checks with a plain call. */
const domainSync: SyntaxBan = {
    selector: ":function[async=true], AwaitExpression, ForOfStatement[await=true], Identifier[name='Promise']",
    message:
        "The domain is synchronous: no `async`, no `await`, no Promise. It takes the values a use case loaded and returns what to save, so every rule is tested with a plain call. Waiting on a port is the application's job.",
};

/** The frameworks, stores and queue the core never names, beside the database's drivers. A `/*` name is a scope. */
const TECHNOLOGY = ['express', 'socket.io', 'mongodb', 'ioredis', 'bullmq', '@aws-sdk/*'];

/** What a driving adapter never calls itself: it is handed a use case, whose adapters do. */
const drivingStores = {
    regex: '^(?:mongodb|ioredis)(?:/|$)|^@aws-sdk/',
    message:
        'A driving adapter never talks to the database, a cache or storage: it calls a use case, whose driven adapters do. A client it needs (Redis for a rate limit) is handed in by the composition root, so a type may cross with `import type`.',
};

const WHY = {
    core: 'The core depends on nothing outside itself: every arrow points at it. Shared is reached through its package, and an adapter is handed in by the composition root, never imported.',
    domain: "The domain is the core's innermost part: the application calls it, never the other way round. A rule that needs a port or a use case belongs in application/.",
    utils: "utils/ is pure functions not about this app's domain: input in, output out. Move a function that needs anything else to the part that uses it.",
    workspace:
        "Another workspace is reached through its package entry, never by a path: a path skips the package's public list and breaks when either side moves.",
    driving:
        'A driving adapter is handed the config, the logger and any client by the composition root that builds it, and reaches the core through its package entry. Importing the wiring back is how an import cycle starts, where a module can be read before it has finished loading, as `undefined`.',
};

/** Each package the core never names, types included: the ESLint ban, and the list its package.json may not hold. */
export const coreTechnology = (db: DatabaseRules): string[] => [
    ...TECHNOLOGY,
    ...db.driverImports.map(({ name }) => name),
];

/** Each process's config module: the one file of it that reads `process.env`. */
export const hexagonalConfigModules = (layout: FullstackLayout): string[] =>
    layout.workspaces.core === undefined
        ? []
        : [layout.workspaces.api, ...layout.workspaces.services].map((dir) => `${dir}/src/config.ts`);

/** The database's driven adapter, the only code that reads the types its tools generate, so they are written beside it. */
export const databaseAdapterDir = (layout: FullstackLayout, database: Database | null): string | null =>
    layout.workspaces.adapters === undefined || database === null
        ? null
        : `${layout.workspaces.adapters}/src/${database}`;

/**
 * @param api The api's layout, whose `dbModule` is the database adapter's connection.
 * @param database Names the driven adapter folder that holds the database's driver.
 */
export const hexagonalAreas = (
    layout: FullstackLayout,
    api: ApiLayout,
    db: DatabaseRules,
    database: Database | null,
): object[] => {
    const { core, adapters } = layout.workspaces;
    if (core === undefined || adapters === undefined) return [];
    const coreSource = [`${core}/src/**/*.ts`];
    const adapterSource = [`${adapters}/src/**/*.ts`];
    const selectors = db.selectors(api);
    const common = [...loggerCallSelectors, ...errorHandlingSelectors];
    const tail = [...tsSourceSelectors, noSingleLetterDeclaration];
    const bannedImports = backendBannedImports({ db, redis: true });
    const drivers = driverBans(db);
    const domain = `${core}/src/domain`;
    const application = `${core}/src/application`;

    return [
        { files: [...coreSource, ...adapterSource], ignores: NOT_TESTS, rules: { 'no-console': 'error' } },
        {
            files: layout.backend,
            ignores: NOT_TESTS,
            rules: { 'larry/no-caught-message-leak': ['error', { messageArgs: MESSAGE_ARGS }] },
        },

        syntaxBlock(coreSource, [...common, ...tail]),
        syntaxBlock([`${domain}/**/*.ts`], [...common, domainSync, ...tail]),
        testsBlock(`${core}/src`),
        { files: coreSource, rules: layeredImports(bannedImports, [technologyBan(coreTechnology(db))], []) },
        within(`${core}/src/**/*.ts`, `${core}/src`, [`${core}/src`], 'The core', WHY.core),
        within(`${domain}/**/*.ts`, `${core}/src`, [domain, `${core}/src/utils`], 'The domain', WHY.domain),
        within(`${core}/src/utils/**/*.ts`, `${core}/src`, [`${core}/src/utils`], 'utils/', WHY.utils),
        {
            files: coreSource,
            ignores: NOT_TESTS,
            rules: {
                'larry/domain-entry': [
                    'error',
                    { roots: [domain, application], src: `${core}/src`, crossing: 'index', noun: 'domain' },
                ],
            },
        },
        { files: [`${domain}/*/index.ts`, `${application}/*/index.ts`], rules: { 'larry/reexport-only': 'error' } },

        syntaxBlock(adapterSource, [...outboundCallSelectors, ...common, ...selectors.application, ...tail]),
        // The database's connection, which applies the index manifest.
        syntaxBlock([api.dbModule], [...outboundCallSelectors, ...common, ...selectors.dbModule, ...tail], []),
        testsBlock(`${adapters}/src`),
        { files: adapterSource, rules: importBans([...bannedImports, ...drivers]) },
        // One outside system per folder: the database's is the one that loads its driver.
        ...(database === null || drivers.length === 0
            ? []
            : [{ files: [`${adapters}/src/${database}/**/*.ts`], rules: importBans(bannedImports) }]),
        within(`${adapters}/src/**/*.ts`, `${adapters}/src`, [`${adapters}/src`], 'A driven adapter', WHY.workspace),
        within(`${adapters}/src/utils/**/*.ts`, `${adapters}/src`, [`${adapters}/src/utils`], 'utils/', WHY.utils),
        adapterEntry(`${adapters}/src/**/*.ts`, `${adapters}/src`, `${adapters}/src`, ['utils', '__tests__']),

        ...[layout.workspaces.api, ...layout.workspaces.services].flatMap((dir) =>
            processImports(dir, [...bannedImports, ...drivers]),
        ),

        ...hexagonalConfigModules(layout).map((file) => syntaxBlock([file], [...configModuleSelectors, ...tail], [])),
    ];
};

const within = (files: string, src: string, roots: string[], part: string, why: string): object => ({
    files: [files],
    ignores: NOT_TESTS,
    rules: { 'larry/import-within': ['error', { roots, src, part, why }] },
});

const adapterEntry = (files: string, src: string, root: string, except: string[]): object => ({
    files: [files],
    ignores: NOT_TESTS,
    rules: { 'larry/domain-entry': ['error', { roots: [root], src, crossing: 'never', noun: 'adapter', except }] },
});

/** A process's own `src/`: its driving adapters, its composition root and its config. */
const processImports = (dir: string, paths: RestrictedPath[]): object[] => {
    const src = `${dir}/src`;
    const adapters = `${src}/adapters`;
    return [
        within(`${src}/**/*.ts`, src, [src], 'A process', WHY.workspace),
        within(`${adapters}/**/*.ts`, src, [adapters, `${src}/utils`], 'A driving adapter', WHY.driving),
        within(`${src}/utils/**/*.ts`, src, [`${src}/utils`], 'utils/', WHY.utils),
        adapterEntry(`${adapters}/**/*.ts`, src, adapters, ['__tests__']),
        { files: [`${adapters}/**/*.ts`], ignores: NOT_TESTS, rules: layeredImports(paths, [], [drivingStores]) },
    ];
};

/** A package name's pattern: its dots escaped, and a scope's `/*` any package in it. */
const packagePattern = (name: string): string => name.replaceAll('.', '\\.').replace(/\/\*$/, '/.+');

const technologyBan = (names: string[]): { regex: string; message: string } => ({
    regex: `^(?:${names.map(packagePattern).join('|')})(?:/|$)`,
    message:
        "The core knows no technology, not even a type: a port that takes an `ObjectId` or returns a driver's row is that driver's port, and the in-memory adapter would have to fake it. Name the core's own types, shared's and the standard library's, and let the adapter convert.",
});
