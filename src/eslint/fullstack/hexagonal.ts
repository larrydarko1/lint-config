/**
 * A hexagonal backend's own areas, beside the api's, which ./areas.ts re-maps to its
 * driving adapters: the core, the driven adapters, and each process's config module,
 * which sits at `src/config.ts` beside its composition root.
 */
import { outboundCallSelectors } from '../api/api.ts';
import { backendBannedImports, NOT_TESTS, syntaxBlock, testsBlock } from '../api/areas.ts';
import { driverBans, type DatabaseRules } from '../api/database-rules.ts';
import { errorHandlingSelectors } from '../api/error-handling.ts';
import { loggerCallSelectors } from '../api/logging.ts';
import type { Database } from '../database.ts';
import type { ApiLayout, FullstackLayout } from '../presets.ts';
import { noSingleLetterDeclaration } from '../rules/code-style.ts';
import { configModuleSelectors } from '../rules/env.ts';
import { importBans } from '../rules/layering.ts';
import { tsSourceSelectors } from '../rules/typescript.ts';

/** The core's AppError takes its code first: a status is HTTP's, so it has none. */
const MESSAGE_ARGS = { AppError: 1 };

/** Each process's config module: the one file of it that reads `process.env`. */
export const hexagonalConfigModules = (layout: FullstackLayout): string[] =>
    layout.workspaces.core === undefined
        ? []
        : [layout.workspaces.api, ...layout.workspaces.services].map((dir) => `${dir}/src/config.ts`);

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

    return [
        { files: [...coreSource, ...adapterSource], ignores: NOT_TESTS, rules: { 'no-console': 'error' } },
        {
            files: layout.backend,
            ignores: NOT_TESTS,
            rules: { 'larry/no-caught-message-leak': ['error', { messageArgs: MESSAGE_ARGS }] },
        },

        syntaxBlock(coreSource, [...common, ...tail]),
        testsBlock(`${core}/src`),
        { files: coreSource, rules: importBans([...bannedImports, ...drivers]) },

        syntaxBlock(adapterSource, [...outboundCallSelectors, ...common, ...selectors.application, ...tail]),
        // The database's connection, which applies the index manifest.
        syntaxBlock([api.dbModule], [...outboundCallSelectors, ...common, ...selectors.dbModule, ...tail], []),
        testsBlock(`${adapters}/src`),
        { files: adapterSource, rules: importBans([...bannedImports, ...drivers]) },
        // One outside system per folder: the database's is the one that loads its driver.
        ...(database === null || drivers.length === 0
            ? []
            : [{ files: [`${adapters}/src/${database}/**/*.ts`], rules: importBans(bannedImports) }]),

        ...hexagonalConfigModules(layout).map((file) => syntaxBlock([file], [...configModuleSelectors, ...tail], [])),
    ];
};
