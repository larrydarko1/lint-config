/**
 * The options each gate takes, by name, so `larry check` can refuse one it does not: an option
 * a release removed, or a misspelt one, would otherwise be passed to the gate and never read.
 * The options types are gone by the time larry.config.ts runs, so the names are listed here,
 * and the compiler holds the list to those types both ways.
 */
import type { RequiredGate, RequiredUnder, StatedDatabase } from '../config.ts';
import type { Database } from '../eslint/database.ts';
import type { GateName } from '../gates/registry.ts';
import { everyOption, everyRefusal, type DatabaseName } from './option-lists.ts';
import { MOVED_OPTIONS, RENAMED_OPTIONS, type RenamedOption } from './renames.ts';

/** Every gate's options. A name the gate does not take is a type error, and so is one left out. */
const OPTION_NAMES = everyOption({
    'audit': ['allowlist', 'failSeverities', 'omit', 'today'],
    'changelog': [],
    'code-style': [
        'aliasedRoots',
        'baseline',
        'casing',
        'globalStyles',
        'headers',
        'lineCap',
        'scan',
        'styleExplanations',
    ],
    'contrast': ['backgrounds', 'minRatio', 'scan', 'text', 'textAliases', 'themes'],
    'dead-code': ['adaptersDir', 'budgets', 'checksDir', 'notMachineChecked', 'publicApi'],
    'declaration-order': ['exclude', 'importOrder', 'sourceRoots'],
    'duplication': ['ceilings', 'config', 'crossCloneAllowed', 'ignoreDirs', 'maxCloneTokens', 'perRoot', 'scan'],
    'html-standards': ['baseStylesheet', 'csp', 'indexHtml', 'placeholderOrigin', 'require'],
    'i18n': ['configFile', 'configNotes', 'customLocales', 'localeDir', 'reference'],
    'licenses': ['allowLicenses', 'allowlist', 'distribution', 'includeDev', 'today'],
    'overrides': ['allowlist', 'today'],
    'package-json': [
        'canonicalOrder',
        'electronViteConfig',
        'exactFields',
        'provided',
        'rootRequired',
        'tildeAllowed',
        'workspaceRequired',
    ],
    'pipeline': ['checksDir', 'ciWorkflow'],
    'refactoring': ['claudeCode', 'ignore', 'linted', 'skipFiles'],
    'scss-standards': [
        'componentLocalVars',
        'emitters',
        'fontDir',
        'fontFaceFile',
        'html',
        'injectedSpecifier',
        'injectionGuard',
        'mainScript',
        'packageJson',
        'src',
        'styles',
        'themes',
        'viteConfigs',
    ],
    'secrets': ['allowlist'],
    'tailwind-standards': [
        'componentLocalVars',
        'fontDir',
        'html',
        'mainScript',
        'packageJson',
        'src',
        'styles',
        'viteConfigs',
    ],
    'testing': [
        'apiClient',
        'config',
        'coverageSummary',
        'domEnvironment',
        'e2e',
        'excludes',
        'layout',
        'otherRunners',
        'serverErrors',
        'thresholds',
        'vmBaseline',
    ],
    'tsconfigs': [
        'base',
        'baseFlags',
        'browserProjects',
        'browserSources',
        'environmental',
        'ignore',
        'nodeTyped',
        'nonEmitting',
        'sections',
    ],
    'electron-security': ['mainDir', 'preloadDir', 'rendererDir', 'vHtml'],
    'error-handling/electron': ['cleanupRequired', 'mainDir', 'mainIndex', 'rendererDir'],
    'ipc-standards': ['contract', 'contractType', 'mainIndex', 'preload', 'receiverTypes', 'renderer', 'servicesDir'],
    'tauri-security': ['tauriDir'],
    'tauri-commands': ['bridgeDir', 'commandsDir', 'errorCodes', 'errorFile', 'tauriDir'],
    'error-handling/tauri': ['bridgeDir', 'tauriDir', 'webviewDir'],
    'extension-manifest': ['entry', 'src'],
    'publish': [],
    'architecture': ['adaptersDir', 'apiDir', 'coreDir', 'serviceDirs', 'sharedDirs'],
    'api-standards': [
        'apiClient',
        'clientFactory',
        'compositionRoot',
        'contract',
        'indexFile',
        'jobs',
        'mountPrefix',
        'optionalAuth',
        'packageJson',
        'rateLimiters',
        'requestId',
        'responses',
        'routesDir',
        'schemas',
        'tiers',
        'tokenBucket',
    ],
    'db-drift': [
        'appDirs',
        'architecture',
        'backups',
        'bootstrap',
        'checksums',
        'collectionTypes',
        'collectionsExport',
        'dbModules',
        'examplesDir',
        'indexAppliers',
        'indexExports',
        'manifest',
        'manifestSpecifier',
        'migrationsDir',
        'noIndexByDesign',
        'ops',
        'packageManifests',
        'services',
        'testsDir',
        'ttlFields',
        'typesFile',
    ],
    'docker': [
        'buildContext',
        'buildWorkflow',
        'deployments',
        'dockerDir',
        'dockerignore',
        'glibc',
        'kustomization',
        'nonrootBases',
        'packageJson',
    ],
    'env-drift': ['businessDirs', 'canonicalGroups', 'exampleFiles', 'gitignore', 'ignored', 'services', 'sharedEnv'],
    'error-handling/fullstack': [
        'allowedStatus',
        'apiDir',
        'appError',
        'appErrorBanDirs',
        'client',
        'codes',
        'coreDirs',
        'directCodeEmitters',
        'entry',
        'frontendDir',
        'handler',
        'handlerBranches',
        'localeDir',
        'notSecurityEvents',
        'parseLevel400',
        'securityEventCodes',
        'serviceDirs',
    ],
    'metrics': [
        'gaugeRefresh',
        'headlessServices',
        'healthzHandlers',
        'kubeLinter',
        'listenBeforeInit',
        'livezHandlers',
        'manifests',
        'metricModules',
        'monitoringNamespace',
        'ownWorkloads',
        'queueConsumers',
        'routeLabel',
        'unboundedLabels',
        'workflow',
    ],
    'security-drift': [
        'auth',
        'backendDirs',
        'compositionRoot',
        'config',
        'credentials',
        'derivations',
        'entry',
        'envModule',
        'fileRoutes',
        'nginx',
        'regexDirs',
        'traefik',
        'unauthenticatedMounts',
    ],
    'ws-standards': [
        'authModule',
        'client',
        'clientDirs',
        'compositionRoot',
        'connectionKey',
        'events',
        'gateway',
        'gatewayDir',
        'messageKeyPrefix',
        'pushFn',
        'redisAdapter',
        'rooms',
        'serverDirs',
        'sessionTeardown',
        'teardownFn',
        'tokenAccessor',
    ],
});

/**
 * The gates larry.config.ts must name: under every database, or, for a gate whose options differ
 * by database, under the ones listed. The types refuse a config that leaves one out, but nothing
 * typechecks larry.config.ts in CI, and the gate would then run without the options it needs.
 * A record, so the compiler holds it to the types both ways.
 */
const REQUIRED: {
    readonly [TName in RequiredGate]: [Exclude<StatedDatabase, RequiredUnder<TName>>] extends [never]
        ? true
        : readonly RequiredUnder<TName>[];
} = {
    'code-style': true,
    'contrast': true,
    'duplication': true,
    'html-standards': true,
    'i18n': true,
    'licenses': true,
    'scss-standards': true,
    'tailwind-standards': true,
    'testing': true,
    'api-standards': true,
    // A Supabase project's layout is the CLI's, so it has nothing to name.
    'db-drift': ['mongo', 'postgres'],
    'env-drift': true,
    'security-drift': ['mongo', 'postgres', 'none'],
    'ws-standards': true,
};

/**
 * The options another database's rules read, by the database that refuses them. OPTION_NAMES
 * takes every database's, so without this a project would set one and the gate never read it.
 */
const REFUSED_ON: Partial<Record<GateName, Partial<Record<DatabaseName, readonly string[]>>>> = everyRefusal({
    'db-drift': {
        mongo: ['dbModules'],
        postgres: [
            'appDirs',
            'bootstrap',
            'collectionTypes',
            'collectionsExport',
            'indexAppliers',
            'indexExports',
            'manifest',
            'manifestSpecifier',
            'noIndexByDesign',
            'ttlFields',
        ],
        // The CLI fixes every path, and Supabase runs no server of the project's to shut down.
        supabase: OPTION_NAMES['db-drift'],
    },
    'security-drift': { none: ['regexDirs'] },
});

/** Whether larry.config.ts must name `gate`, with its options or a reason to skip it, for a project storing its data in `database`. */
export function isRequired(gate: GateName, database: Database | null): boolean {
    if (!isRequiredGate(gate)) return false;
    const under: true | readonly StatedDatabase[] = REQUIRED[gate];
    return under === true || under.includes(database ?? 'none');
}

/**
 * @param gate The gate the options are for.
 * @param options Its options, as larry.config.ts gives them.
 * @param renames Old names, which renamedOptionProblems reports with their new one.
 * @returns A problem for each option the gate does not take.
 */
export function unknownOptionProblems(
    gate: GateName,
    options: Record<string, unknown>,
    renames: readonly RenamedOption[] = RENAMED_OPTIONS,
): string[] {
    const known: readonly string[] = OPTION_NAMES[gate];
    const renamed = new Set(renames.filter((rename) => rename.gate === gate).map((rename) => rename.from));
    const takes =
        known.length === 0
            ? `"${gate}" takes no options`
            : `"${gate}" takes ${known.map((name) => `\`${name}\``).join(', ')}`;
    return Object.keys(options)
        .filter((name) => !known.includes(name) && !renamed.has(name))
        .map((name) => {
            if (name === 'root') return `"${gate}".root can't be set: a gate runs on the folder larry.config.ts is in.`;
            if (name === 'skip') {
                return `"${gate}".skip skips the gate, and takes the reason: { skip: 'why this project does not run it' }.`;
            }
            if (name === 'versioning') {
                return `"${gate}".versioning can't be set: the family numbers its releases, or a base config's top-level \`versioning\`.`;
            }
            if (name === 'nodeMajor') {
                return `"${gate}".nodeMajor can't be set: the family fixes the Node major, or a base config's top-level \`nodeMajor\`.`;
            }
            const moved = MOVED_OPTIONS.find((option) => option.gate === gate && option.from === name);
            if (moved !== undefined) {
                return `"${gate}".${name} moved to ${moved.to}.${moved.upgradeDeletes === true ? ' `npx larry upgrade` deletes the line.' : ''}`;
            }
            if (name === 'frontend') {
                return `"${gate}".frontend can't be set: the config's top-level \`frontend\` names the framework for every gate.`;
            }
            if (name === 'styling') {
                return `"${gate}".styling can't be set: the config's top-level \`styling\` names it for every gate.`;
            }
            if (name === 'architecture') {
                return `"${gate}".architecture can't be set: the config's top-level \`architecture\` names it for every gate.`;
            }
            return `"${gate}" has no option \`${name}\`: it was removed, or is misspelt. ${takes}.`;
        });
}

/** A problem for each option `gate` takes on another database but not on the project's. */
export function databaseOptionProblems(
    gate: GateName,
    options: Record<string, unknown>,
    database: Database | null,
): string[] {
    const key = database ?? 'none';
    const refused = REFUSED_ON[gate]?.[key] ?? [];
    return Object.keys(options)
        .filter((name) => refused.includes(name))
        .map(
            (name) =>
                `"${gate}".${name} is not read with \`database: '${key}'\`: another database's rules take it. Delete the line, or check \`database\`.`,
        );
}

const isRequiredGate = (gate: GateName): gate is RequiredGate => Object.hasOwn(REQUIRED, gate);
