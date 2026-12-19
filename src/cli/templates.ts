/**
 * The files `larry init` writes, for one family. Each is the smallest that works: the
 * shared config with what only this project knows left to its options, and every gate
 * whose options name the project's own files skipped with what it needs.
 */
import { databaseRules } from '../eslint/api/database-rules.ts';
import type { Architecture } from '../eslint/architecture.ts';
import { databaseTools, defaultDatabase, type Database } from '../eslint/database.ts';
import { standardsName } from '../eslint/family.ts';
import { isAppFamily, type Frontend, type Styling } from '../eslint/frontend.ts';
import { databaseAdapterDir } from '../eslint/fullstack/hexagonal.ts';
import {
    FULLSTACK_WORKSPACES,
    fullstackLayout,
    resolveLayout,
    type BasePaths,
    type PresetName,
} from '../eslint/presets.ts';
import { SCHEMES, type Versioning } from '../gates/lib/versioning.ts';
import { gatesFor } from '../gates/registry.ts';
import { SELF_NAME } from '../toolchain.ts';

export type Distribution = 'open' | 'closed';

/** Where a base project's source runs: the one thing about it no file says. */
export type Runtime = 'node' | 'browser' | 'both';

/** A full-stack repository's services and shared packages, as found on disk. */
export type FoundRoles = { services: string[]; shared: string[] };

type Scaffold = {
    family: PresetName;
    distribution: Distribution;
    /** How releases are numbered: the family's scheme, or the one a base project chose. */
    versioning: Versioning;
    /** What code-style reads: the source and test folders. */
    scan: string[];
    /** What duplication reads: the source folders only, since tests repeat their fixtures on purpose. */
    sources: string[];
    /** The `npm run` scripts `ci:check` and CI run, in order. */
    ciScripts: string[];
    /** The Node major the code is written for, which CI installs: the family's, or the one a base project names. */
    nodeMajor: number;
    /** The framework an app's frontend is built with, or null for a family that has none. */
    frontend: Frontend | null;
    /** How an app's frontend is styled, or null for a family that has none. */
    styling: Styling | null;
    /** What the backend stores its data in, or null for a family with no backend. */
    database: Database | null;
    /** How the backend is built, when init found it is not the family's default; null otherwise. */
    architecture: Architecture | null;
    /** The full-stack family only: the services and shared packages there. */
    roles?: FoundRoles;
    /** The base family only: the paths its eslint.config.js names, since it assumes none. */
    basePaths?: BasePaths;
};

/**
 * A gate whose required options are paths and shapes only the project knows, and what
 * it needs. init skips each one the family runs, with this as the reason.
 */
const NEEDS: Partial<Record<string, string>> = {
    'api-standards': '`routesDir`, `indexFile`, `rateLimiters`, `tokenBucket` and `schemas`',
    'contrast': '`themes`, `text` and `backgrounds`',
    'env-drift': '`services`',
    'html-standards': '`indexHtml`',
    'i18n': '`localeDir` and `configFile`',
    'metrics': '`manifests`',
    'scss-standards':
        '`themes`, `styles`, `src`, `mainScript`, `viteConfigs` (`[]` in an Angular app) and `injectedSpecifier`',
    'tailwind-standards': '`styles`, `src`, `mainScript` and `viteConfigs` (`[]` in an Angular app)',
    'security-drift': '`entry`, `config`, `envModule`, `backendDirs` and `auth`',
    'testing': '`config` and `layout`',
    'ws-standards': '`gateway`, `gatewayDir`, `serverDirs` and `rooms`',
};

/** Gates whose defaults are the full-stack layout's `api/src/…`, which an api project names itself. */
const API_NEEDS: Partial<Record<string, string>> = {
    'architecture': '`apiDir`',
    'error-handling/fullstack': '`apiDir`, `appError`, `handler`, `entry` and `codes`',
};

/** What db-drift needs, by the database: each one's schema lives in different files. Null where the tool fixes them all. */
const DRIFT_NEEDS: Record<Database, string | null> = {
    mongo: '`manifest`, `manifestSpecifier`, `typesFile`, `collectionTypes`, `bootstrap`, `architecture`, `examplesDir`, `migrationsDir`, `testsDir` and `checksums`',
    postgres: '`migrationsDir`, `testsDir`, `checksums`, `architecture`, `examplesDir`, `typesFile` and `dbModules`',
    supabase: null,
};

/** actions/checkout and actions/setup-node, pinned to a commit as `pipeline` requires. */
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const SETUP_NODE = 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0';

/** The jscpd format each framework's components are written in. */
const TEMPLATE_FORMAT: Record<Frontend, string> = { vue: 'vue', react: 'tsx', angular: 'markup' };

/** Every file init writes, keyed by its path from the repository root. */
export function scaffoldFiles(scaffold: Scaffold): Record<string, string> {
    const { family, frontend, styling } = scaffold;
    const ui = isAppFamily(family);
    const tailwind = styling === 'tailwind';
    /** The Tailwind entry, where the standard puts it: the styles folder of the app's source. */
    const entry = `./${family === 'fullstack' ? `${FULLSTACK_WORKSPACES.frontend}/` : ''}src/styles/index.css`;
    const extension = family === 'vs-extension';
    /** Where the build writes: an extension's bundle goes to `out/`, as the editor's own templates have it. */
    const build = extension ? 'out' : 'dist';
    // A tool writes these as it likes, or formats them itself (Deno), so Prettier leaves them alone.
    const { written, ownToolchain } = databaseTools(scaffold.database);
    const generatedDir =
        databaseAdapterDir(fullstackLayout({}, scaffold.architecture), scaffold.database) ??
        resolveLayout('api').database;
    const generated = [
        ...databaseRules(scaffold.database).generated.map((file) => `${generatedDir}/${file}`),
        ...written,
        ...ownToolchain,
    ];
    return {
        'larry.config.ts': larryConfig(scaffold),
        'eslint.config.js': lines(
            `import { larry } from '${SELF_NAME}/eslint';`,
            `import { ${standardsName(family)} } from '${SELF_NAME}/eslint/${family}';`,
            '',
            'export default larry({',
            `    preset: '${family}',`,
            '    rootDir: import.meta.dirname,',
            ...(family === 'fullstack' ? workspacesOption(scaffold.roles) : []),
            ...(scaffold.basePaths === undefined ? [] : pathsOption(scaffold.basePaths)),
            `    standards: ${standardsName(family)}(),`,
            '});',
        ),
        'prettier.config.js': tailwind
            ? lines(
                  `import { tailwindPrettierConfig } from '${SELF_NAME}/prettier';`,
                  '',
                  `export default tailwindPrettierConfig('${entry}');`,
              )
            : lines(`export { default } from '${SELF_NAME}/prettier';`),
        'commitlint.config.js': lines(
            `import { commitlint } from '${SELF_NAME}/commitlint';`,
            '',
            'export default commitlint();',
        ),
        'lint-staged.config.js': lines(
            `import { lintStaged } from '${SELF_NAME}/lint-staged';`,
            '',
            `export default lintStaged(${ui ? '{ stylelint: true }' : ''});`,
        ),
        'knip.config.js': knipConfig(family),
        ...(ui
            ? {
                  '.stylelintrc.mjs': lines(
                      `import { stylelint } from '${SELF_NAME}/stylelint';`,
                      '',
                      `export default stylelint(${tailwind ? "{ styling: 'tailwind' }" : ''});`,
                  ),
              }
            : {}),
        '.jscpd.json': `${JSON.stringify(
            {
                format: ['typescript', ...templateFormats(frontend)],
                minTokens: 50,
                ignore: ['**/node_modules/**', `**/${build}/**`],
            },
            null,
            4,
        )}\n`,
        '.prettierignore': lines('package-lock.json', build, ...generated),
        // An extension's E2E suite downloads editors into .vscode-test/, and `vsce package` writes a .vsix.
        '.gitignore': lines('node_modules', build, ...(extension ? ['.vscode-test', '*.vsix'] : []), '.env'),
        // vsce ships whatever this does not leave out, so it leaves out everything and names what ships.
        ...(extension
            ? { '.vscodeignore': lines('**', '!package.json', '!README.md', '!LICENSE', '!out/extension.cjs') }
            : {}),
        'CHANGELOG.md': lines(
            '# Changelog',
            '',
            'All notable changes to this project are documented here.',
            '',
            ...changelogIntro(scaffold.versioning),
            '',
            '## [Unreleased]',
        ),
        '.husky/pre-commit': lines('npx --no -- lint-staged'),
        '.husky/commit-msg': lines('npx --no -- commitlint --edit "$1"'),
        '.github/workflows/ci.yml': ciWorkflow(scaffold.ciScripts, scaffold.nodeMajor),
    };
}

/** The required gates init skips for `family` styled with `styling` and storing data in `database`, each with what it needs. */
export function unconfiguredGates(
    family: PresetName,
    styling: Styling | null,
    database: Database | null,
): [string, string][] {
    return gatesFor(family, styling, database).flatMap((name) => {
        const needs =
            name === 'db-drift' && database !== null
                ? (DRIFT_NEEDS[database] ?? undefined)
                : ((family === 'api' ? API_NEEDS[name] : undefined) ?? NEEDS[name]);
        return needs === undefined ? [] : [[name, needs] as [string, string]];
    });
}

/** The changelog's intro: the format, and what a version number promises under the project's scheme. */
function changelogIntro(versioning: Versioning): string[] {
    const { name, url } = SCHEMES[versioning];
    if (versioning === 'semver') {
        return [
            'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this',
            `project adheres to [${name}](${url}).`,
        ];
    }
    return [
        'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and',
        `versions follow [${name}](${url}) as \`YYYY.M.PATCH\`: the year and month a release`,
        'ships, then how many releases came before it that month. A release that needs something',
        'done to upgrade opens with `### Upgrading`.',
    ];
}

function larryConfig(scaffold: Scaffold): string {
    const { family, frontend, styling, database, distribution, scan, sources } = scaffold;
    const ceilings = `{ ${['typescript', ...templateFormats(frontend)].map((format) => `${format}: 2`).join(', ')} }`;
    const configured: [string, string][] = [
        ['code-style', `{ scan: ${list(scan)} }`],
        ...(family === 'library' ? [['dead-code', '{ publicApi: packageEntries() }'] as [string, string]] : []),
        // The editor, not an import, calls what the entry exports.
        ...(family === 'vs-extension'
            ? [['dead-code', "{ publicApi: ['src/extension.ts'] }"] as [string, string]]
            : []),
        ['duplication', `{ scan: ${list(sources)}, ceilings: ${ceilings} }`],
        ['licenses', `{ distribution: '${distribution}' }`],
    ];
    const skipped = unconfiguredGates(family, styling, database);
    return lines(
        "// The gates `larry check` runs, and each one's options. The editor lists every option a gate takes.",
        `import { defineConfig } from '${SELF_NAME}/config';`,
        ...(family === 'library' ? [`import { packageEntries } from '${SELF_NAME}/knip';`] : []),
        '',
        'export default defineConfig({',
        `    family: '${family}',`,
        ...(family === 'base'
            ? [`    versioning: '${scaffold.versioning}',`, `    nodeMajor: ${scaffold.nodeMajor},`]
            : []),
        ...(frontend !== null && frontend !== 'vue' ? [`    frontend: '${frontend}',`] : []),
        ...(styling === 'tailwind' ? ["    styling: 'tailwind',"] : []),
        ...(database !== null && database !== defaultDatabase(family) ? [`    database: '${database}',`] : []),
        ...(scaffold.architecture === null ? [] : [`    architecture: '${scaffold.architecture}',`]),
        '    gates: {',
        ...configured.map(([name, options]) => `        '${name}': ${options},`),
        ...(skipped.length > 0
            ? [
                  '        // These read files only this project can name. Give each its options and remove the skip.',
                  ...skipped.map(([name, needs]) => `        '${name}': { skip: 'Not set up yet: needs ${needs}.' },`),
              ]
            : []),
        '    },',
        '});',
    );
}

function knipConfig(family: PresetName): string {
    if (family === 'library') {
        return lines(
            `import { knip, packageEntries } from '${SELF_NAME}/knip';`,
            '',
            '// A library is used through the files behind its `exports`; the `!` keeps them entries under --production.',
            `export default knip({ entry: packageEntries().map((file) => \`\${file}!\`), project: ['src/**/*.ts!'] });`,
        );
    }
    if (family === 'vs-extension') {
        return lines(
            `import { knip } from '${SELF_NAME}/knip';`,
            '',
            '// The editor loads the bundle built from src/extension.ts, which knip cannot trace back from `main`.',
            "export default knip({ entry: ['src/extension.ts!'], project: ['src/**/*.ts!'] });",
        );
    }
    return lines(
        `import { knip } from '${SELF_NAME}/knip';`,
        '',
        "// knip's plugins find the entry points its tools declare. Name any others in `entry`.",
        'export default knip({});',
    );
}

/** The roles whose folders differ from the family's, which ESLint would refuse; a comment when none does. */
function workspacesOption(roles: FoundRoles | undefined): string[] {
    const { services, shared } = FULLSTACK_WORKSPACES;
    const found = roles ?? { services, shared };
    const moved = [
        ...(found.services.length === services.length ? [] : [`services: ${list(found.services)}`]),
        ...(found.shared.length === shared.length ? [] : [`shared: ${list(found.shared)}`]),
    ];
    if (moved.length === 0) {
        return ['    // Workspaces other than frontend, api, worker and packages/shared are named in `workspaces`.'];
    }
    return [
        '    // The roles init found. A workspace added later is named here too.',
        `    workspaces: { ${moved.join(', ')} },`,
    ];
}

function pathsOption(paths: BasePaths): string[] {
    return [
        '    // The base family assumes no layout: these are the folders init found. An area with none is [].',
        '    paths: {',
        ...Object.entries(paths)
            .filter(([area, globs]) => area !== 'nodeAndBrowser' || globs.length > 0)
            .map(([area, globs]) => `        ${area}: ${list(globs)},`),
        '    },',
    ];
}

function ciWorkflow(ciScripts: string[], nodeMajor: number): string {
    return lines(
        'name: CI',
        '',
        'on:',
        '    push:',
        '        branches: [main]',
        '    pull_request:',
        '',
        'concurrency:',
        `    group: ci-\${{ github.ref }}`,
        '    cancel-in-progress: true',
        '',
        'permissions:',
        '    contents: read',
        '',
        'jobs:',
        '    check:',
        '        runs-on: ubuntu-24.04',
        '        timeout-minutes: 20',
        '        steps:',
        `            - uses: ${CHECKOUT}`,
        `            - uses: ${SETUP_NODE}`,
        '              with:',
        `                  node-version: ${nodeMajor}`,
        '                  cache: npm',
        '            - run: npm ci',
        ...ciScripts.map((script) => `            - run: npm run ${script}`),
    );
}

const lines = (...text: string[]): string => `${text.join('\n')}\n`;

/** A string array as a literal in the file written. */
const list = (items: string[]): string => `[${items.map((item) => `'${item}'`).join(', ')}]`;

/** The jscpd format an app's components are written in, beside its TypeScript: none without a frontend. */
function templateFormats(frontend: Frontend | null): string[] {
    return frontend === null ? [] : [TEMPLATE_FORMAT[frontend]];
}
