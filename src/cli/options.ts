/**
 * The options each gate takes, by name, so `larry check` can refuse one it does not: an option
 * a release removed, or a misspelt one, would otherwise be passed to the gate and never read.
 * The options types are gone by the time larry.config.ts runs, so the names are listed here,
 * and the compiler holds the list to those types both ways.
 */
import type { RequiredGate } from '../config.ts';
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
 * The gates larry.config.ts must name. The types refuse a config that leaves one out, but nothing
 * typechecks larry.config.ts in CI, and the gate would then run without the options it needs.
 * A record, so the compiler holds it to the types both ways.
 */
const REQUIRED: Readonly<Record<RequiredGate, true>> = {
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
    'db-drift': true,
    'env-drift': true,
    'security-drift': true,
    'ws-standards': true,
};

/** Whether larry.config.ts must name `gate`, with its options or a reason to skip it. */
export const isRequired = (gate: GateName): boolean => Object.hasOwn(REQUIRED, gate);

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
            return `"${gate}" has no option \`${name}\`: it was removed, or is misspelt. ${takes}.`;
        });
}

/** Returns the lists as given. A function so the compiler can name the options a list leaves out. */
function everyOption<const TLists extends OptionLists>(lists: TLists & Unlisted<TLists> & NoSkipOption): TLists {
    return lists;
}
