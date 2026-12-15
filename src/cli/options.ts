/**
 * The options each gate takes, by name, so `larry check` can refuse one it does not: an option
 * a release removed, or a misspelt one, would otherwise be passed to the gate and never read.
 * The options types are gone by the time larry.config.ts runs, so the names are listed here,
 * and the compiler holds the list to those types both ways.
 */
import type { RequiredGate, RequiredUnder, StatedDatabase } from '../config.ts';
import type { Database } from '../eslint/database.ts';
import type { FactsTaken, GateName, GateOptions } from '../gates/registry.ts';
import { MOVED_OPTIONS, RENAMED_OPTIONS, type RenamedOption } from './renames.ts';

/** What larry.config.ts may set: `root` is where the config sits, and a project fact comes from its top level. */
type OptionName<TName extends GateName> = Exclude<KeyOf<GateOptions<TName>>, 'root' | FactsTaken<GateOptions<TName>>>;

/** Every key of every member: a gate whose options differ by database takes each database's. */
type KeyOf<TOptions> = TOptions extends unknown ? keyof TOptions : never;

type OptionLists = { readonly [TName in GateName]: readonly OptionName<TName>[] };

/** Each gate's options the list leaves out, as a property the compiler then asks for by name. */
type Unlisted<TLists extends OptionLists> = {
    [TName in GateName]: [Exclude<OptionName<TName>, TLists[TName][number]>] extends [never]
        ? unknown
        : { unlisted: Exclude<OptionName<TName>, TLists[TName][number]> };
};

/** larry.config.ts reads `skip` as skipping the gate, so an option of that name could never be set. */
type NoSkipOption = {
    [TName in GateName]: 'skip' extends OptionName<TName>
        ? { renameSkip: 'larry.config.ts reads `skip` as skipping the gate' }
        : unknown;
};

/** A project's database as larry.config.ts writes it, `none` included. */
type DatabaseName = Database | 'none';

/** The options a project on `TKey` sets for `TName`, or never for a gate it does not run. */
type OptionsOn<TName extends GateName, TKey extends DatabaseName> = Extract<
    GateOptions<TName>,
    { database: TKey extends 'none' ? null : TKey }
>;

/** The options of `TName` a project on `TKey` cannot set, though a project on another database can. */
type RefusedOn<TName extends GateName, TKey extends DatabaseName> = TKey extends DatabaseName
    ? [OptionsOn<TName, TKey>] extends [never]
        ? never
        : Exclude<OptionName<TName>, KeyOf<OptionsOn<TName, TKey>>>
    : never;

/** Each gate whose options differ by database, and what each database refuses. */
type RefusalLists = {
    readonly [TName in GateName as [RefusedOn<TName, DatabaseName>] extends [never] ? never : TName]: {
        readonly [TKey in DatabaseName as [RefusedOn<TName, TKey>] extends [never] ? never : TKey]: readonly RefusedOn<
            TName,
            TKey
        >[];
    };
};

/** Each refusal a list leaves out, as a property the compiler then asks for by name. */
type UnlistedRefusals<TLists extends RefusalLists> = {
    [TName in keyof RefusalLists]: {
        [TKey in keyof RefusalLists[TName]]: [
            Exclude<RefusedOn<TName, TKey & DatabaseName>, ListedIn<TLists[TName], TKey>>,
        ] extends [never]
            ? unknown
            : { unlisted: Exclude<RefusedOn<TName, TKey & DatabaseName>, ListedIn<TLists[TName], TKey>> };
    };
};

type ListedIn<TByDatabase, TKey> = TKey extends keyof TByDatabase
    ? TByDatabase[TKey] extends readonly (infer TName)[]
        ? TName
        : never
    : never;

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
    'dead-code': ['budgets', 'checksDir', 'notMachineChecked', 'publicApi'],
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
        'drainOrder',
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
        'connectionKey',
        'emitHelpers',
        'events',
        'gateway',
        'gatewayDir',
        'messageKeyPrefix',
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
            if (moved !== undefined) return `"${gate}".${name} moved to ${moved.to}.`;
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

/** Returns the lists as given. A function so the compiler can name the options a list leaves out. */
function everyOption<const TLists extends OptionLists>(lists: TLists & Unlisted<TLists> & NoSkipOption): TLists {
    return lists;
}

/** Returns the lists as given. A function so the compiler can name the refusals a list leaves out. */
function everyRefusal<const TLists extends RefusalLists>(lists: TLists & UnlistedRefusals<TLists>): TLists {
    return lists;
}

const isRequiredGate = (gate: GateName): gate is RequiredGate => Object.hasOwn(REQUIRED, gate);
