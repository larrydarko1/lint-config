/**
 * The full-stack family's own areas, the ones neither single-package family has: the
 * api workspace's layout as the API family's areas read it, the services beside the api,
 * the shared packages, and the frontend's side of the wire contract.
 */
import { frontendSelectors, outboundCallSelectors } from '../api/api.ts';
import { backendBannedImports, NOT_TESTS, syntaxBlock, testsBlock } from '../api/areas.ts';
import { driverBans, type DatabaseRules } from '../api/database-rules.ts';
import { errorHandlingSelectors } from '../api/error-handling.ts';
import { loggerCallSelectors } from '../api/logging.ts';
import { wsEventNameSelectors, wsSocketClientBannedImports } from '../api/ws.ts';
import type { Database } from '../database.ts';
import { resolveLayout, type ApiLayout, type FullstackLayout } from '../presets.ts';
import { noFileURLToPath, noSingleLetterDeclaration } from '../rules/code-style.ts';
import { configModuleSelectors } from '../rules/env.ts';
import { importBans, layeredImports, libBannedImportPatterns } from '../rules/layering.ts';
import { bannedCryptoModules } from '../rules/security.ts';
import { tsSourceSelectors } from '../rules/typescript.ts';
import type { ApiClientRules } from '../spa/areas.ts';
import { sharedPackageBannedImports } from './boundaries.ts';

/**
 * The api workspace as the API family lays out a service, with the index manifest and
 * the document types in the first shared package, where every workspace imports them.
 * A hexagonal api holds only its driving adapters and its composition root: `http/` keeps
 * the layered `routes/` and `middleware/` inside it, the error class is the core's, and
 * the database's connection is its adapter's, in the folder named for the database.
 */
export const apiWorkspaceLayout = (layout: FullstackLayout, database: Database | null = null): ApiLayout => {
    const {
        api,
        shared: [shared],
        core,
        adapters,
    } = layout.workspaces;
    const src = `${api}/src`;
    const manifest =
        shared === undefined
            ? {}
            : { indexManifest: `${shared}/src/db/indexes.ts`, documentTypes: `${shared}/src/db/collections.ts` };
    if (core === undefined || adapters === undefined) return resolveLayout('api', { src, ...manifest });
    return resolveLayout('api', {
        src,
        routes: `${src}/adapters/http/routes`,
        gateway: `${src}/adapters/socket`,
        config: `${src}/config.ts`,
        errorHandler: `${src}/adapters/http/middleware/error-handler.ts`,
        appError: `${core}/src/domain/errors.ts`,
        dbModule: `${adapters}/src/${database ?? 'db'}/db.ts`,
        ...manifest,
    });
};

/** Named in a message: where a returned shape is declared, so both ends compile against it. */
export const sharedShapes = (layout: FullstackLayout): string => {
    const [shared] = layout.workspaces.shared;
    return shared === undefined
        ? 'and export it from the module that returns it, so every caller compiles against one definition'
        : `in ${shared} so the API and the frontend both compile against it`;
};

/**
 * A Node process outside the request cycle: it makes outbound calls but serves no HTTP,
 * and its one database client is in its own `src/lib/db.ts`, as the api's is. Only the
 * api applies the index manifest, so `createIndex` stays banned there.
 * @param db The rules of the database the project stores its data in.
 */
export const serviceAreas = (
    dir: string,
    messagePaths: Pick<ApiLayout, 'indexManifest' | 'documentTypes'>,
    db: DatabaseRules,
): object[] => {
    const source = [`${dir}/src/**/*.ts`];
    const lib = `${dir}/src/lib`;
    const selectors = db.selectors(messagePaths);
    const common = [...outboundCallSelectors, ...loggerCallSelectors, ...errorHandlingSelectors];
    const tail = [...tsSourceSelectors, noSingleLetterDeclaration];
    const bannedImports = backendBannedImports({ db, redis: true });
    const drivers = driverBans(db);

    return [
        { files: source, ignores: NOT_TESTS, rules: { 'no-console': 'error' } },
        { files: source, ignores: NOT_TESTS, rules: { 'larry/no-caught-message-leak': 'error' } },
        syntaxBlock(source, [...common, ...selectors.application, ...tail]),
        syntaxBlock([`${lib}/db.ts`], [...common, ...selectors.serviceEntry, ...tail], []),
        syntaxBlock([`${lib}/config.ts`], [...configModuleSelectors, ...tail], []),
        testsBlock(`${dir}/src`),
        { files: source, rules: importBans([...bannedImports, ...drivers]) },
        {
            files: [`${lib}/**/*.ts`],
            ignores: NOT_TESTS,
            rules: layeredImports([...bannedImports, ...drivers], [], libBannedImportPatterns),
        },
        // The one module that opens this process's connections.
        ...(drivers.length > 0
            ? [{ files: [`${lib}/db.ts`], rules: layeredImports(bannedImports, [], libBannedImportPatterns) }]
            : []),
    ];
};

/** A framework-neutral package every workspace imports: it loads no Vue, no server framework, no driver. */
export const sharedAreas = (dir: string): object[] => {
    const source = [`${dir}/src/**/*.ts`];
    return [
        syntaxBlock(source, [...tsSourceSelectors, noSingleLetterDeclaration, noFileURLToPath]),
        testsBlock(`${dir}/src`),
        { files: source, rules: layeredImports(bannedCryptoModules, [], sharedPackageBannedImports.patterns) },
    ];
};

/** The frontend's side of the API contract: what it may read off a response, and its one socket. */
export const apiClientRules = (layout: FullstackLayout): ApiClientRules => ({
    selectors: [...frontendSelectors, ...wsEventNameSelectors],
    bannedImports: wsSocketClientBannedImports,
    socketModule: `${layout.workspaces.frontend}/src/api/socket.ts`,
});
