/**
 * An Express service's areas: the restricted syntax and imports for its source, routes,
 * gateway, error handler, database and config modules, and its `lib/`. The API family
 * gives them its own layout; the full-stack family gives them the api workspace's.
 *
 * `no-restricted-syntax` and `no-restricted-imports` are last-match-wins, so each area
 * names the whole list it wants.
 */
import type { ApiLayout } from '../presets.ts';
import { noSingleLetterDeclaration, testCodeSelectors } from '../rules/code-style.ts';
import { configModuleSelectors } from '../rules/env.ts';
import {
    importBans,
    layeredImports,
    libBannedImportPatterns,
    type ImportPath,
    type RestrictedPath,
} from '../rules/layering.ts';
import { bannedCryptoModules } from '../rules/security.ts';
import { tsSourceSelectors } from '../rules/typescript.ts';
import { apiBannedImports, apiRoutesOnlySelectors, httpServiceSelectors, proxyWorkBannedImports } from './api.ts';
import { driverBans, type DatabaseRules } from './database-rules.ts';
import { scriptEnvSelectors } from './db.ts';
import { errorHandlingSelectors } from './error-handling.ts';
import { loggerCallSelectors, noDirectErrorResponse } from './logging.ts';
import { wsEventNameSelectors, wsGatewayBannedImports, wsGatewaySelectors } from './ws.ts';

type ApiAreaOptions = {
    /** The rules of the database the service stores its data in. */
    db: DatabaseRules;
    redis: boolean;
    ws: boolean;
    /** Named in a message: where a returned shape is declared, and who compiles against it. */
    namedShapes: string;
};

/** Tests sit beside the code, so every area below leaves them out. */
export const NOT_TESTS = ['**/__tests__/**', '**/*.test.ts', '**/*.spec.ts'];

const E2E = ['e2e/**/*.ts'];

export const syntaxBlock = (files: string[], selectors: object[], ignores: string[] = NOT_TESTS): object => ({
    files,
    ...(ignores.length > 0 ? { ignores } : {}),
    rules: { 'no-restricted-syntax': ['error', ...selectors] },
});

/** The suites beside a source folder's code, which every area above them leaves out. */
export const testsBlock = (src: string): object =>
    syntaxBlock([`${src}/**/__tests__/**/*.ts`, `${src}/**/*.test.ts`, `${src}/**/*.spec.ts`], testCodeSelectors, []);

/** The modules a backend's own code may not import, by which of its dependencies it has. */
export const backendBannedImports = ({ db, redis }: { db: DatabaseRules; redis: boolean }): ImportPath[] => [
    ...bannedCryptoModules,
    ...db.bannedImports,
    ...(redis ? apiBannedImports : proxyWorkBannedImports),
];

/** Every module a backend file is banned, the database's drivers included: lib's own blocks lift the drivers. */
export const backendImportBans = (options: { db: DatabaseRules; redis: boolean }): RestrictedPath[] => [
    ...backendBannedImports(options),
    ...driverBans(options.db),
];

export const apiAreas = (layout: ApiLayout, options: ApiAreaOptions): object[] => {
    const { db: rules, redis, ws, namedShapes } = options;
    const source = [`${layout.src}/**/*.ts`];
    const gateway = [`${layout.gateway}/**/*.ts`];
    const selectors = rules.selectors(layout);
    const db = selectors.application;
    /** Every area of the service shares these; each block below adds or swaps its own. */
    const common = [
        ...httpServiceSelectors({ appError: layout.appError, namedShapes }),
        ...loggerCallSelectors,
        ...errorHandlingSelectors,
        ...tsSourceSelectors,
        noSingleLetterDeclaration,
    ];
    const bannedImports = backendBannedImports({ db: rules, redis });
    const drivers = driverBans(rules);

    return [
        { files: source, ignores: NOT_TESTS, rules: { 'no-console': 'error' } },
        // A caught error's message reaches a log, never a response.
        { files: source, ignores: NOT_TESTS, rules: { 'larry/no-caught-message-leak': 'error' } },

        syntaxBlock(source, [...common, noDirectErrorResponse, ...db]),
        syntaxBlock([`${layout.routes}/**/*.ts`], [...common, ...apiRoutesOnlySelectors, noDirectErrorResponse, ...db]),
        // The handler is where an error becomes a response, so it answers directly.
        syntaxBlock([layout.errorHandler], [...common, ...db], []),
        ...(rules.roles.includes('dbModule')
            ? [syntaxBlock([layout.dbModule], [...common, noDirectErrorResponse, ...selectors.dbModule], [])]
            : []),
        ...(ws
            ? [
                  syntaxBlock(gateway, [
                      ...wsGatewaySelectors,
                      ...wsEventNameSelectors,
                      ...common,
                      noDirectErrorResponse,
                      ...db,
                  ]),
              ]
            : []),
        syntaxBlock([layout.config], [...configModuleSelectors, ...tsSourceSelectors, noSingleLetterDeclaration], []),
        testsBlock(layout.src),

        { files: source, rules: importBans([...bannedImports, ...drivers]) },
        {
            files: [`${layout.lib}/**/*.ts`],
            ignores: NOT_TESTS,
            rules: layeredImports([...bannedImports, ...drivers], [], libBannedImportPatterns),
        },
        // The one module that opens the database's connections.
        ...(drivers.length > 0
            ? [
                  {
                      files: [layout.dbModule],
                      rules: layout.dbModule.startsWith(`${layout.lib}/`)
                          ? layeredImports(bannedImports, [], libBannedImportPatterns)
                          : importBans(bannedImports),
                  },
              ]
            : []),
        ...(ws
            ? [{ files: gateway, rules: importBans([...bannedImports, ...drivers, ...wsGatewayBannedImports]) }]
            : []),
    ];
};

/**
 * The repository's Node code outside the service: end-to-end suites, ops scripts and
 * migrations, which sit at the root in both families.
 *
 * @param layout `database` holds the migrations.
 * @param db The rules of the database the migrations run against.
 * @param generatedDir Where the database's tools write their files: `database` too, unless
 *   the code reading them lives elsewhere, as a hexagonal backend's database adapter does.
 */
export const nodeRepoAreas = (
    layout: Pick<ApiLayout, 'database' | 'indexManifest' | 'documentTypes'>,
    db: DatabaseRules,
    generatedDir: string = layout.database,
): object[] => [
    ...(db.generated.length > 0 ? [{ ignores: db.generated.map((file) => `${generatedDir}/${file}`) }] : []),
    syntaxBlock(E2E, testCodeSelectors, []),
    syntaxBlock(['scripts/**/*.ts'], scriptEnvSelectors, []),
    ...(db.migrations.length > 0
        ? [
              {
                  files: db.migrations.map((glob) => `${layout.database}/${glob}`),
                  rules: {
                      'no-restricted-syntax': ['error', ...db.selectors(layout).migration],
                      'no-restricted-imports': ['error', { paths: db.bannedImports }],
                  },
              },
          ]
        : []),
];
