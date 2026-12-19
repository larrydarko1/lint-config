/**
 * Every gate, the families it applies to, and where its `check*` function lives. A runner
 * reads the list from here, and test/gate-registry.test.js holds it to the gate modules,
 * the package's exports and the README's gate table.
 *
 * A gate loads on first use: each one brings its own parsers (TypeScript, YAML, jscpd),
 * and running one gate should not load the rest.
 */
import type { Architecture } from '../eslint/architecture.ts';
import { BACKEND_FAMILIES, assumedDatabase, type Database } from '../eslint/database.ts';
import { APP_FAMILIES, isAppFamily, type Frontend, type Styling } from '../eslint/frontend.ts';
import type { PresetName } from '../eslint/presets.ts';
import type { Versioning } from './lib/versioning.ts';

/** A gate's `check*` function, which prints its report and sets the exit code. */
type Check<TOptions> = (options: TOptions) => void | Promise<void>;

/** What larry.config.ts says about the whole project rather than one gate. `larry check` gives each gate the ones it takes. */
export type ProjectFacts = {
    /** How releases are numbered: the family's scheme, or the one a base project names. */
    versioning: Versioning;
    /** The Node major the code is written for: the family's, or the one a base project names. */
    nodeMajor: number;
    /** The framework the app's frontend is built with, or null for a family that has none. */
    frontend: Frontend | null;
    /** How the app's frontend is styled, or null for a project with no frontend. */
    styling: Styling | null;
    /** The database the backend stores its data in, or null for a project with none. */
    database: Database | null;
    /** How the backend is built, or null for a project with none. */
    architecture: Architecture | null;
};

type FactName = keyof ProjectFacts;

type GateEntry<
    TFamilies extends readonly PresetName[],
    TOptions,
    TStyling extends Styling | undefined,
    TNeedsDatabase extends boolean,
> = {
    /** The families whose projects run this gate. */
    families: TFamilies;
    /** Loads the gate's `check*` function. */
    load: () => Promise<Check<TOptions>>;
    /** The project facts `larry check` gives it, beside its own options. */
    facts: readonly FactName[];
    /** The styling a project must use to run it, or `undefined` for a gate every styling runs. */
    styling: TStyling | undefined;
    /** Whether only a project with a database runs it: its checks are each database's own, by the database's rule groups. */
    needsDatabase: TNeedsDatabase | undefined;
};

/** The facts a gate's options take. An option that shares a fact's name but not its type is the gate's own. */
export type FactsTaken<TOptions> = {
    [TFact in FactName]: TOptions extends Pick<ProjectFacts, TFact> ? TFact : never;
}[FactName];

/** The styling a gate is for, when it is for one, and whether it is for a project with a database. */
type Scope<TStyling extends Styling | undefined, TNeedsDatabase extends boolean> = {
    styling?: TStyling;
    needsDatabase?: TNeedsDatabase;
};

/**
 * A gate whose options take a fact names it, or `larry check` would never give it one. A gate
 * for one way of styling, or only for a project with a database, says that too.
 */
type GateFlags<TOptions, TStyling extends Styling | undefined, TNeedsDatabase extends boolean> = [
    FactsTaken<TOptions>,
] extends [never]
    ? [] | [Scope<TStyling, TNeedsDatabase>]
    : [{ facts: Record<FactsTaken<TOptions>, true> } & Scope<TStyling, TNeedsDatabase>];

export type GateName = keyof typeof GATES;

/** What `name`'s `check*` function takes, as larry.config.ts gives it. */
export type GateOptions<TName extends GateName> = NonNullable<
    Parameters<Awaited<ReturnType<(typeof GATES)[TName]['load']>>>[0]
>;

/** The gates a project of `TFamily` styled with `TStyling`, storing its data in `TDatabase`, runs. */
export type FamilyGate<
    TFamily extends PresetName,
    TStyling extends Styling = 'scss',
    TDatabase extends Database | null = 'mongo',
> = {
    [TName in GateName]: TFamily extends (typeof GATES)[TName]['families'][number]
        ? (typeof GATES)[TName]['styling'] extends TStyling | undefined
            ? true extends (typeof GATES)[TName]['needsDatabase']
                ? [TDatabase] extends [null]
                    ? never
                    : TName
                : TName
            : never
        : never;
}[GateName];

/** Every fact, by name. A record, so the compiler asks for a new fact here. */
const FACTS: { readonly [TFact in FactName]: TFact } = {
    versioning: 'versioning',
    nodeMajor: 'nodeMajor',
    frontend: 'frontend',
    styling: 'styling',
    database: 'database',
    architecture: 'architecture',
};

const ALL = ['api', 'base', 'electron', 'fullstack', 'library', 'spa', 'tauri', 'vs-extension'] as const;
/** The families whose suites run on Vitest. A library's run on `node --test`, which ESLint checks instead. */
const VITEST = ['api', 'electron', 'fullstack', 'spa', 'tauri', 'vs-extension'] as const;
/** The families with a frontend in the repository: an `index.html`, styles and locale files. */
const UI = APP_FAMILIES;
/** The families with an Express API: on its own (`api`) or as a workspace (`fullstack`). */
const BACKEND = BACKEND_FAMILIES;
/** The families some database is for: the backends, and an SPA on Supabase. */
const STORES_DATA = [...BACKEND_FAMILIES, 'spa'] as const;

/** Keyed by the gate's export path under `gates/`. */
export const GATES = {
    'audit': gate(ALL, async () => (await import('./audit.ts')).checkAudit),
    'changelog': gate(ALL, async () => (await import('./changelog.ts')).checkChangelog, {
        facts: { versioning: true },
    }),
    'code-style': gate(ALL, async () => (await import('./code-style.ts')).checkCodeStyle, {
        facts: { styling: true },
    }),
    'contrast': gate(UI, async () => (await import('./contrast.ts')).checkContrast),
    'dead-code': gate(ALL, async () => (await import('./dead-code.ts')).checkDeadCode, {
        facts: { database: true, architecture: true },
    }),
    'declaration-order': gate(ALL, async () => (await import('./declaration-order.ts')).checkDeclarationOrder),
    'duplication': gate(ALL, async () => (await import('./duplication.ts')).checkDuplication),
    'html-standards': gate(UI, async () => (await import('./html-standards.ts')).checkHtmlStandards, {
        facts: { frontend: true },
    }),
    'i18n': gate(UI, async () => (await import('./i18n.ts')).checkI18n, { facts: { frontend: true } }),
    'licenses': gate(ALL, async () => (await import('./licenses.ts')).checkLicenses),
    'overrides': gate(ALL, async () => (await import('./overrides.ts')).checkOverrides),
    'package-json': gate(ALL, async () => (await import('./package-json.ts')).checkPackageJson, {
        facts: { versioning: true, nodeMajor: true },
    }),
    'pipeline': gate(ALL, async () => (await import('./pipeline.ts')).checkPipeline),
    'refactoring': gate(ALL, async () => (await import('./refactoring.ts')).checkRefactoring),
    'scss-standards': gate(UI, async () => (await import('./scss-standards.ts')).checkScssStandards, {
        facts: { frontend: true },
        styling: 'scss',
    }),
    'secrets': gate(ALL, async () => (await import('./secrets.ts')).checkSecrets),
    'tailwind-standards': gate(UI, async () => (await import('./tailwind-standards.ts')).checkTailwindStandards, {
        facts: { frontend: true },
        styling: 'tailwind',
    }),
    'testing': gate(VITEST, async () => (await import('./testing.ts')).checkTesting),
    'tsconfigs': gate(ALL, async () => (await import('./tsconfigs.ts')).checkTsconfigs),
    'electron-security': gate(['electron'], async () => (await import('./electron-security.ts')).checkElectronSecurity),
    'error-handling/electron': gate(
        ['electron'],
        async () => (await import('./error-handling/electron.ts')).checkElectronErrorHandling,
    ),
    'ipc-standards': gate(['electron'], async () => (await import('./ipc-standards.ts')).checkIpcStandards),
    'tauri-security': gate(['tauri'], async () => (await import('./tauri-security.ts')).checkTauriSecurity),
    'tauri-commands': gate(['tauri'], async () => (await import('./tauri-commands.ts')).checkTauriCommands),
    'error-handling/tauri': gate(
        ['tauri'],
        async () => (await import('./error-handling/tauri.ts')).checkTauriErrorHandling,
    ),
    'extension-manifest': gate(
        ['vs-extension'],
        async () => (await import('./extension-manifest.ts')).checkExtensionManifest,
    ),
    'publish': gate(['library'], async () => (await import('./publish.ts')).checkPublish),
    'api-standards': gate(BACKEND, async () => (await import('./api-standards.ts')).checkApiStandards, {
        facts: { architecture: true },
    }),
    'architecture': gate(BACKEND, async () => (await import('./architecture.ts')).checkArchitecture, {
        facts: { architecture: true, database: true },
    }),
    'db-drift': gate(STORES_DATA, async () => (await import('./db-drift.ts')).checkDbDrift, {
        facts: { database: true },
        needsDatabase: true,
    }),
    'docker': gate(BACKEND, async () => (await import('./docker.ts')).checkDocker),
    'env-drift': gate(BACKEND, async () => (await import('./env-drift.ts')).checkEnvDrift),
    'error-handling/fullstack': gate(
        BACKEND,
        async () => (await import('./error-handling/fullstack.ts')).checkFullstackErrorHandling,
        { facts: { architecture: true, frontend: true } },
    ),
    'metrics': gate(BACKEND, async () => (await import('./metrics.ts')).checkMetrics),
    'security-drift': gate(BACKEND, async () => (await import('./security-drift.ts')).checkSecurityDrift, {
        facts: { database: true, architecture: true },
    }),
    'ws-standards': gate(BACKEND, async () => (await import('./ws-standards.ts')).checkWsStandards, {
        facts: { frontend: true, architecture: true },
    }),
};

/**
 * The gates a project of `family` runs, in the order they are listed above.
 * @param styling How its frontend is styled: SCSS for an app when not given, for a listing that has no project to ask.
 * @param database What it stores data in: the family's assumed database when not given, for the same reason.
 */
export function gatesFor<TFamily extends PresetName>(
    family: TFamily,
    styling: Styling | null = isAppFamily(family) ? 'scss' : null,
    database: Database | null = assumedDatabase(family),
): FamilyGate<TFamily, Styling, Database | null>[] {
    return Object.keys(GATES)
        .filter(isGateName)
        .filter((name): name is FamilyGate<TFamily, Styling, Database | null> => {
            // Widened from the literal tuple each entry keeps.
            const families: readonly PresetName[] = GATES[name].families;
            const forStyling: Styling | undefined = GATES[name].styling;
            const needsDatabase: boolean | undefined = GATES[name].needsDatabase;
            return (
                families.includes(family) &&
                (forStyling === undefined || forStyling === styling) &&
                (needsDatabase !== true || database !== null)
            );
        });
}

/** One entry. A helper rather than a literal so each keeps its own families and options in its type. */
function gate<
    const TFamilies extends readonly PresetName[],
    TOptions,
    const TStyling extends Styling | undefined = undefined,
    const TNeedsDatabase extends boolean = false,
>(
    families: TFamilies,
    load: () => Promise<Check<TOptions>>,
    ...flags: GateFlags<TOptions, TStyling, TNeedsDatabase>
): GateEntry<TFamilies, TOptions, TStyling, TNeedsDatabase> {
    const [named]: readonly ({ facts?: object } & Scope<TStyling, TNeedsDatabase>)[] = flags;
    return {
        families,
        load,
        facts: Object.values(FACTS).filter((fact) => named?.facts !== undefined && Object.hasOwn(named.facts, fact)),
        styling: named?.styling,
        needsDatabase: named?.needsDatabase,
    };
}

const isGateName = (name: string): name is GateName => Object.hasOwn(GATES, name);
