/**
 * `larry init <family>`: sets a project up to use this package. It writes each config
 * file, the git hooks, the CI workflow and larry.config.ts, and adds the package.json
 * scripts that run them. A file that already exists is kept as it is, and so is a script,
 * so running it again only fills in what is missing.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Architecture } from '../eslint/architecture.ts';
import { DATABASES, defaultDatabase, type Database } from '../eslint/database.ts';
import { isAppFamily, type Frontend, type Styling } from '../eslint/frontend.ts';
import { HEXAGONAL_WORKSPACES } from '../eslint/fullstack-layout.ts';
import { declaredWorkspaces } from '../eslint/layout-guard.ts';
import { FULLSTACK_WORKSPACES, type BasePaths, type PresetName } from '../eslint/presets.ts';
import { isRecord, readJson, stringAt } from '../gates/lib/json.ts';
import { FAMILY_NODE_MAJOR, NEWEST_LTS, firstMajor, isFloorOf, isNodeMajor } from '../gates/lib/node-major.ts';
import { CALVER_VERSION, FAMILY_VERSIONING, UNRELEASED_VERSION, type Versioning } from '../gates/lib/versioning.ts';
import { CANONICAL_ORDER } from '../gates/package-json.ts';
import { FORMATTED, prettify } from './format.ts';
import {
    scaffoldFiles,
    unconfiguredGates,
    type Distribution,
    type FoundRoles,
    type Runtime,
} from './templates.ts';

type Manifest = Record<string, unknown>;

export type InitOptions = {
    family: PresetName;
    /** Whether the app's own source is published, for the licenses gate. */
    distribution: Distribution;
    /** Where a base project's source runs. Null for every other family, which knows. */
    runtime: Runtime | null;
    /** How a base project's releases are numbered. Null for every other family, which fixes it. */
    versioning: Versioning | null;
};

type InitResult = {
    /** Files written, by path from the root. */
    written: string[];
    /** Files that were there already and were left alone. */
    kept: string[];
    /** Scripts and fields added to package.json. */
    added: string[];
    /** What is left for the project to do. */
    next: string[];
};

/** What npm writes for `test` when there is no test yet. It fails, so CI must not run it. */
const NPM_PLACEHOLDER_TEST = 'no test specified';

/** What runs every gate: the script init adds, or the CLI itself. `pipeline` holds the wiring to account. */
const RUNS_CHECK = /\bnpm run check(?![\w:.-])|\blarry check\b/;

/**
 * @param root The repository root.
 * @returns What was written, kept and added, and what is left to do.
 */
export async function init(root: string, options: InitOptions): Promise<InitResult> {
    const { family, distribution, runtime, versioning } = options;
    const manifestPath = path.join(root, 'package.json');
    const manifest = readManifest(root);
    const scripts = isRecord(manifest['scripts']) ? manifest['scripts'] : {};
    const test = stringAt(scripts, 'test');

    const ciScripts = [
        ...(scripts['typecheck'] === undefined ? [] : ['typecheck']),
        'lint',
        'format:check',
        ...(test === undefined || test.includes(NPM_PLACEHOLDER_TEST) ? [] : ['test']),
        'check',
    ];
    if (family === 'base' && runtime === null) {
        throw new Error('the base family needs a runtime: where its source runs.');
    }
    const scheme = family === 'base' ? versioning : FAMILY_VERSIONING[family];
    if (scheme === null) throw new Error('the base family needs a versioning scheme: how its releases are numbered.');
    const { scan, sources } = sourceFolders(root, family);
    const engines = isRecord(manifest['engines']) ? manifest['engines'] : {};
    const nodeMajor = nodeMajorOf(family, stringAt(engines, 'node'));
    const lists = dependencyLister(root, family, manifest);
    const styling: Styling | null = isAppFamily(family) ? (lists('tailwindcss') ? 'tailwind' : 'scss') : null;
    const database = detectDatabase(family, lists);
    const architecture = detectArchitecture(root, family);
    const files = scaffoldFiles({
        family,
        distribution,
        versioning: scheme,
        scan,
        sources,
        ciScripts,
        nodeMajor,
        frontend: isAppFamily(family) ? frontendOf(lists) : null,
        styling,
        database,
        architecture,
        ...(family === 'fullstack' ? { roles: foundRoles(root) } : {}),
        ...(family === 'base' && runtime !== null ? { basePaths: basePaths(root, sources, runtime) } : {}),
    });

    const result: InitResult = { written: [], kept: [], added: [], next: [] };
    for (const [file, content] of Object.entries(files)) {
        const target = path.join(root, file);
        if (fs.existsSync(target)) {
            result.kept.push(file);
            continue;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, FORMATTED.test(file) ? await prettify(file, content) : content, {
            mode: file.startsWith('.husky/') ? 0o755 : 0o644,
        });
        result.written.push(file);
    }

    const wanted: Record<string, string> = {
        'prepare': 'husky',
        'lint': 'eslint .',
        'format:check': 'prettier --check .',
        'check': 'larry check',
        'ci:check': ciScripts.map((script) => `npm run ${script}`).join(' && '),
    };
    const newScripts = Object.entries(wanted).filter(([name]) => scripts[name] === undefined);
    let updated: Manifest = manifest;
    if (newScripts.length > 0) {
        updated = { ...updated, scripts: { ...scripts, ...Object.fromEntries(newScripts) } };
        result.added.push(...newScripts.map(([name]) => `scripts.${name}`));
    }
    if (engines['node'] === undefined) {
        updated = { ...updated, engines: { ...engines, node: `>=${nodeMajor}` } };
        result.added.push('engines.node');
    }
    if (updated !== manifest) {
        fs.writeFileSync(manifestPath, await prettify('package.json', JSON.stringify(inCanonicalOrder(updated))));
    }

    result.next.push(
        ...nextSteps(root, { family, versioning: scheme, nodeMajor, styling, database }, manifest, result),
    );
    return result;
}

/**
 * The project's package.json, which init cannot work without. At a terminal it is read
 * before the first question, so a project with none is told before it answers any.
 *
 * @param root The repository root.
 */
export function readManifest(root: string): Manifest {
    const manifestPath = path.join(root, 'package.json');
    if (!fs.existsSync(manifestPath)) throw new Error(`there is no package.json in ${root}. Run \`npm init\` first.`);
    const manifest = readJson(manifestPath);
    if (!isRecord(manifest)) throw new Error(`${manifestPath} does not hold a JSON object.`);
    return manifest;
}

/**
 * Whether the project depends on a package. A full-stack app's workspaces each have a
 * package.json of their own, so their dependencies count too: the ones package.json lists,
 * and the family's, which a repository may not list yet.
 */
function dependencyLister(root: string, family: PresetName, manifest: Manifest): (name: string) => boolean {
    const { frontend, api, services } = FULLSTACK_WORKSPACES;
    const workspaces =
        family === 'fullstack' ? [...new Set([...(declaredWorkspaces(root) ?? []), frontend, api, ...services])] : [];
    const manifests = [
        manifest,
        ...workspaces
            .map((workspace) => path.join(root, workspace, 'package.json'))
            .filter((file) => fs.existsSync(file))
            .map((file) => readJson(file)),
    ];
    return (name): boolean =>
        manifests.some((read) =>
            ['dependencies', 'devDependencies'].some((field) => {
                const deps = isRecord(read) ? read[field] : undefined;
                return isRecord(deps) && Object.hasOwn(deps, name);
            }),
        );
}

/** The database the client in the manifest talks to, where the family may store data there; else the family's default. */
function detectDatabase(family: PresetName, lists: (name: string) => boolean): Database | null {
    const fallback = defaultDatabase(family);
    if (fallback !== null && (lists('kysely') || lists('pg'))) return 'postgres';
    const supabase: readonly PresetName[] = DATABASES.supabase.families;
    return supabase.includes(family) && lists('@supabase/supabase-js') ? 'supabase' : fallback;
}

/** Hexagonal for a full-stack repository with a core package where its standard puts one; else the family's default, which the config leaves out. */
function detectArchitecture(root: string, family: PresetName): Architecture | null {
    return family === 'fullstack' && fs.existsSync(path.join(root, HEXAGONAL_WORKSPACES.core, 'src'))
        ? 'hexagonal'
        : null;
}

/**
 * The family's services and shared packages that are there. ESLint refuses a role naming a
 * folder with no `src/`, so a repository without a `worker/` would fail its first lint.
 */
function foundRoles(root: string): FoundRoles {
    const { services, shared } = FULLSTACK_WORKSPACES;
    const there = (dir: string): boolean => fs.existsSync(path.join(root, dir, 'src'));
    return { services: services.filter(there), shared: shared.filter(there) };
}

/** The framework an app depends on: Angular when it lists `@angular/core`, React when it lists `react`, Vue otherwise. */
function frontendOf(lists: (name: string) => boolean): Frontend {
    if (lists('@angular/core')) return 'angular';
    return lists('react') ? 'react' : 'vue';
}

/** The Node major the code is written for: the family's, or the one a base project's engines.node declares, when base may name it. */
function nodeMajorOf(family: PresetName, declared: string | undefined): number {
    if (family !== 'base') return FAMILY_NODE_MAJOR[family];
    const major = declared === undefined ? undefined : firstMajor(declared);
    return isNodeMajor(major) ? major : NEWEST_LTS;
}

/** code-style reads the source and test folders, duplication only the source ones. Those that exist, or the conventional one. */
function sourceFolders(root: string, family: PresetName): { scan: string[]; sources: string[] } {
    const exists = (dir: string): boolean => fs.existsSync(path.join(root, dir));
    const workspaces = declaredWorkspaces(root) ?? [];
    const { frontend, api, services, shared } = FULLSTACK_WORKSPACES;
    const candidates =
        family === 'fullstack'
            ? [...new Set([...workspaces, frontend, api, ...services, ...shared])]
            : ['src', ...(family === 'tauri' ? ['src-tauri/src'] : [])];
    const fallback = family === 'fullstack' ? [frontend, api] : ['src'];
    const found = candidates.filter(exists);
    const sources = found.length > 0 ? found : fallback;
    return { scan: [...sources, ...['test', 'tests', 'scripts'].filter(exists)], sources };
}

/**
 * What a base project's eslint.config.js names, since the family assumes nothing: the
 * source folders found, the test folders or else test files anywhere, and the scripts,
 * which run in Node whatever the source does.
 */
function basePaths(root: string, sources: string[], runtime: Runtime): BasePaths {
    const exists = (dir: string): boolean => fs.existsSync(path.join(root, dir));
    const app = sources.map((dir) => `${dir}/**/*.ts`);
    const scripts = exists('scripts') ? ['scripts/**/*.ts'] : [];
    const testDirs = ['test', 'tests'].filter(exists);
    const tests = testDirs.length > 0 ? testDirs.map((dir) => `${dir}/**/*.ts`) : ['**/*.{test,spec}.ts'];
    return {
        source: [...app, ...scripts],
        tests,
        browser: runtime === 'browser' ? app : [],
        node: runtime === 'node' ? [...app, ...scripts, ...tests] : [...scripts, ...tests],
        nodeAndBrowser: runtime === 'both' ? app : [],
    };
}

function nextSteps(
    root: string,
    project: {
        family: PresetName;
        versioning: Versioning;
        nodeMajor: number;
        styling: Styling | null;
        database: Database | null;
    },
    manifest: Manifest,
    result: InitResult,
): string[] {
    const { family, versioning, nodeMajor, styling, database } = project;
    const next: string[] = [];
    if (manifest['type'] !== 'module') {
        next.push(
            'package.json has no `"type": "module"`. The config files are ES modules, so set it, after moving any CommonJS file to .cjs.',
        );
    }
    const version = stringAt(manifest, 'version');
    if (
        versioning === 'calver' &&
        version !== undefined &&
        version !== UNRELEASED_VERSION &&
        !CALVER_VERSION.test(version)
    ) {
        next.push(
            `package.json's version is ${version}, and this project's releases are numbered by calendar: set it to ${UNRELEASED_VERSION} until the first release, then \`YYYY.M.PATCH\` for the month it ships.`,
        );
    }
    const floor = stringAt(manifest['engines'], 'node');
    if (floor !== undefined && !isFloorOf(floor, nodeMajor)) {
        const source =
            family === 'base' ? 'the `nodeMajor` larry.config.ts names' : `the one ${family} projects are written for`;
        next.push(
            `package.json's engines.node is "${floor}", but CI installs Node ${nodeMajor}, ${source}. Set engines.node to ">=${nodeMajor}"; \`larry check\` names anything else on another major.`,
        );
    }
    const workflow = path.join(root, '.github/workflows/ci.yml');
    if (result.kept.includes('.github/workflows/ci.yml') && !RUNS_CHECK.test(fs.readFileSync(workflow, 'utf8'))) {
        next.push('.github/workflows/ci.yml was there already: give it a step that runs `npm run check`.');
    }
    const ciCheck = stringAt(manifest['scripts'], 'ci:check');
    if (ciCheck !== undefined && !RUNS_CHECK.test(ciCheck)) {
        next.push('package.json had a `ci:check` already: chain `npm run check` into it.');
    }
    const skipped = unconfiguredGates(family, styling, database);
    if (result.written.includes('larry.config.ts') && skipped.length > 0) {
        next.push(
            `larry.config.ts skips ${skipped.length} gates that need paths only this project knows: ${skipped.map(([name]) => name).join(', ')}. Give each its options and remove its skip.`,
        );
    }
    if (family === 'base' && result.written.includes('eslint.config.js')) {
        next.push(
            'eslint.config.js names the folders init found, since the base family assumes none. Add the rest of the code to `paths`: a folder named there that does not exist fails the config.',
        );
    }
    if (result.written.includes('.vscodeignore')) {
        next.push(
            '.vscodeignore ships package.json, README.md, LICENSE and out/extension.cjs. Name the icon and anything else the extension reads at run time with `!`.',
        );
    }
    if (isAppFamily(family) && result.written.includes('.stylelintrc.mjs')) {
        next.push(
            `.stylelintrc.mjs ${styling === 'tailwind' ? 'sets only `styling`' : 'uses the defaults'}. The README's Stylelint table lists the options a UI usually sets.`,
        );
    }
    next.push('Run `npm install`, so `prepare` installs the git hooks, then `npx larry doctor` to check the install.');
    return next;
}

/**
 * `manifest` with its fields in the order the package-json gate holds them to, which a
 * scaffolder's template need not be in: Vite's puts `private` second. A field the order does
 * not know goes last, where it was among the others.
 */
function inCanonicalOrder(manifest: Manifest): Manifest {
    const rank = (key: string): number => {
        const at = CANONICAL_ORDER.indexOf(key);
        return at === -1 ? CANONICAL_ORDER.length : at;
    };
    return Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => rank(a) - rank(b)));
}
