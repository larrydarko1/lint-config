/**
 * package.json across the root and every workspace manifest:
 * ––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––
 *   1. Required metadata. The root carries identity and toolchain facts; workspaces
 *      are private and declare no engines or packageManager, which they inherit. The
 *      root's version is in the project's scheme, and a calendar-versioned project's
 *      workspaces share it.
 *   2. `^` ranges, with `~` only for TypeScript and allowlisted packages (each with a reason).
 *   3. Field order, per CANONICAL_ORDER. An unknown field fails, so the order stays total.
 *   4–6. Electron packaging (`main`, `build.files`, `os`), only where the shapes exist.
 *   7. A project depending on this package lists none of what it installs. This
 *      package pins exactly because its lockfile never reaches the projects.
 *   8. One Node major: engines.node is its `>=` floor, and @types/node describes it.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SELF_NAME, providedPackages } from '../toolchain.ts';
import { inspectElectronPackaging } from './lib/electron-packaging.ts';
import { isRecord } from './lib/json.ts';
import { inspectNodeMajor } from './lib/node-major.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, type GateFailure } from './lib/report.ts';
import { inspectToolchainInstall } from './lib/toolchain-install.ts';
import { CALVER_VERSION, SCHEMES, SEMVER_VERSION, UNRELEASED_VERSION, type Versioning } from './lib/versioning.ts';

export type PackageJsonOptions = {
    /** Defaults to the repo root resolved from the process cwd. */
    root?: string;
    /** How releases are numbered. `larry check` gives the family's, or the one a base project names. */
    versioning: Versioning;
    /** The Node major the code is written for. `larry check` gives the family's, or the one a base project names. */
    nodeMajor: number;
    /** Fields the root manifest owes: the project's identity and its toolchain facts. */
    rootRequired?: string[];
    /** Fields a workspace manifest owes. Toolchain facts are inherited from the root, so they are not here. */
    workspaceRequired?: string[];
    /** Field order. Defaults to `CANONICAL_ORDER`; a field missing from it fails. */
    canonicalOrder?: string[];
    /** Packages allowed a `~` range besides TypeScript, mapped to the reason. Anything else must be `^`. */
    tildeAllowed?: Record<string, string>;
    /**
     * Fields pinned exactly on purpose, mapped to the reason: a package whose lockfile never
     * reaches the projects installing it, such as a shared toolchain, can only give them all
     * the same versions by pinning its `dependencies`. In such a field a `^` fails instead.
     */
    exactFields?: Partial<Record<'dependencies' | 'devDependencies', string>>;
    /** Where the electron-vite config lives. Absent means the Electron rules stay silent. */
    electronViteConfig?: string;
    /**
     * What this package installs so the project does not, name → the exact version it
     * pins. Defaults to its own manifest; only consulted when the project depends on it.
     */
    provided?: Record<string, string>;
};

type PackageJsonInspection = {
    problems: GateFailure[];
    /** Every manifest read: the root, plus each workspace that has one. */
    manifests: string[];
};

type PackageJsonInput = Omit<PackageJsonOptions, 'root'> & { root: string };

/** A manifest as the file wrote it. Only the keys this gate reads by name are named. */
type Manifest = {
    private?: unknown;
    version?: unknown;
    main?: unknown;
    os?: unknown;
    workspaces?: string[];
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    build?: { files?: unknown; [key: string]: unknown };
    [key: string]: unknown;
};

const MANIFEST_SHAPE_WHY =
    'npm refuses it: `workspaces` is a list of folders, each dependency a version string, `build` a map. Every rule below would be reading a shape it does not have.';

/**
 * The canonical field order, after sort-package-json. A field absent from this list fails.
 * An editor extension's package.json is also its manifest, so the VS Code fields are here
 * too, each where sort-package-json puts it; the ones it does not know sit beside their kin.
 */
export const CANONICAL_ORDER: string[] = [
    'name',
    'displayName',
    'version',
    'description',
    'categories',
    'keywords',
    'homepage',
    'bugs',
    'license',
    'qna',
    'author',
    'contributors',
    'funding',
    'sponsor',
    'publisher',
    'pricing',
    'type',
    'files',
    'main',
    // electron-builder reads this for the Linux .desktop file name.
    'desktopName',
    'browser',
    'module',
    'types',
    'typings',
    'exports',
    'sideEffects',
    'imports',
    'bin',
    'man',
    'directories',
    'repository',
    'scripts',
    // What the editor reads to load the extension: its strings, what it adds, when it starts, where it may run.
    'l10n',
    'contributes',
    'activationEvents',
    'capabilities',
    'extensionKind',
    'api',
    'enabledApiProposals',
    'config',
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'peerDependenciesMeta',
    'optionalDependencies',
    'bundleDependencies',
    'extensionPack',
    'extensionDependencies',
    'overrides',
    'resolutions',
    // npm's install-script allow-list: dependency policy, read with the overrides above it.
    'allowScripts',
    // sort-package-json's order for these two.
    'packageManager',
    'engines',
    'os',
    'cpu',
    'private',
    'publishConfig',
    'workspaces',
    // Tool config blocks last: they are the largest and the least often read.
    'browserslist',
    'build',
    'lint-staged',
    'vsce',
    // How the marketplace presents an extension.
    'icon',
    'badges',
    'galleryBanner',
    'preview',
    'markdown',
];

/** Ranges that are not a version at all — a workspace link, a tarball, a git URL. */
const NOT_A_RANGE = /^(?:workspace:|file:|link:|npm:|git\+|https?:|github:|\*$)/;

/** Toolchain facts only the root declares. */
const ROOT_ONLY_FIELDS = ['engines', 'packageManager'];

/** Packages every project takes with `~`, mapped to the reason. */
const BUILT_IN_TILDE: Record<string, string> = {
    typescript:
        'A new TypeScript minor brings new type errors, and the typescript-eslint this package installs supports it only in a later release. `~` keeps TypeScript on the minor the two were tested on together.',
};

/** Inspect every manifest in the repo without printing. */
export function inspectPackageJson({
    root,
    versioning,
    nodeMajor,
    rootRequired = [],
    workspaceRequired = [],
    canonicalOrder = CANONICAL_ORDER,
    tildeAllowed = {},
    exactFields = {},
    electronViteConfig = 'electron.vite.config.ts',
    provided = providedPackages(),
}: PackageJsonInput): PackageJsonInspection {
    const { problems, fail } = collectFailures();
    for (const name of Object.keys(tildeAllowed).filter((key) => Object.hasOwn(BUILT_IN_TILDE, key))) {
        fail(
            'larry.config.ts',
            `\`tildeAllowed\` lists \`${name}\`, which every project takes with \`~\``,
            'This gate allows it everywhere and gives the reason itself, so the entry only repeats it: delete it.',
        );
    }
    const allowed = { tildeAllowed: { ...BUILT_IN_TILDE, ...tildeAllowed }, exactFields };

    const read = (rel: string): Manifest => {
        const json: unknown = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
        if (isManifest(json)) return json;
        fail(rel, 'is not a package.json npm can read', MANIFEST_SHAPE_WHY);
        return {};
    };
    const rootPkg = read('package.json');

    const manifests = [
        { file: 'package.json', pkg: rootPkg, required: rootRequired, isRoot: true },
        ...(rootPkg.workspaces ?? [])
            .map((dir) => ({ file: path.posix.join(dir, 'package.json'), required: workspaceRequired, isRoot: false }))
            .filter((m) => fs.existsSync(path.join(root, m.file)))
            .map((m) => ({ ...m, pkg: read(m.file) })),
    ];

    for (const { file, pkg, required, isRoot } of manifests) {
        const keys = Object.keys(pkg);

        // ── 1. Required metadata ────────────────────────────────────────────
        for (const field of required) {
            const value = pkg[field];
            if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
                fail(
                    file,
                    `is missing the required field \`${field}\``,
                    'Identity, provenance and toolchain facts — the fields a reader or a build tool has no other source for.',
                );
            }
        }

        if (pkg.private !== undefined && pkg.private !== true) {
            fail(
                file,
                '`private` is not `true`',
                'It is the only guard against a stray `npm publish` of something never meant for the registry.',
            );
        }

        const copied = isRoot ? [] : ROOT_ONLY_FIELDS.filter((field) => pkg[field] !== undefined);
        for (const field of copied) {
            fail(
                file,
                `declares \`${field}\`, which a workspace inherits from the root`,
                "One `npm install` at the root installs every workspace, so the root's `engines` and `packageManager` already speak for this package, and CI and the Docker images are held to the root's. A copy here can only drift from them: delete it.",
            );
        }

        if (isRoot && typeof pkg.version === 'string') {
            const problem = versionProblem(pkg.version, versioning);
            if (problem !== null) fail(file, ...problem);
        }
        if (versioning === 'calver' && !isRoot && pkg.version !== undefined && pkg.version !== rootPkg.version) {
            fail(
                file,
                `\`version\` (${JSON.stringify(pkg.version)}) is not the root's (${JSON.stringify(rootPkg.version)})`,
                'A deployed project ships as one release, so one number names all of it. The bump commit sets it in every package.json.',
            );
        }

        // ── 2. Semver prefixes ──────────────────────────────────────────────
        const ranges = (['dependencies', 'devDependencies'] as const).flatMap((field) =>
            Object.entries(pkg[field] ?? {}).map(([name, range]) => ({ field, name, range })),
        );
        for (const dependency of ranges) {
            const problem = rangeProblem(dependency, allowed);
            if (problem !== null) fail(file, ...problem);
        }

        // ── 3. Field order ──────────────────────────────────────────────────
        const unplaced = keys.filter((k) => !canonicalOrder.includes(k));
        if (unplaced.length > 0) {
            fail(
                file,
                `has field(s) this gate does not know where to sort: ${unplaced.join(', ')}`,
                'Add them to `canonicalOrder` at the position they belong, so the ordering rule stays total rather than quietly skipping them.',
            );
        }

        const ranked = keys.filter((k) => canonicalOrder.includes(k));
        const sorted = [...ranked].sort((a, b) => canonicalOrder.indexOf(a) - canonicalOrder.indexOf(b));
        if (ranked.join(',') !== sorted.join(',')) {
            const at = ranked.findIndex((k, i) => k !== sorted[i]);
            fail(
                file,
                `field order diverges at \`${ranked[at]}\` (expected \`${sorted[at]}\`)`,
                `Canonical order is: ${sorted.join(', ')}`,
            );
        }
    }

    // ── 4–6. Electron packaging ─────────────────────────────────────────────
    problems.push(...inspectElectronPackaging(root, rootPkg, electronViteConfig));

    // ── 7. The lint toolchain comes from this package ───────────────────────
    // Only in a project that depends on it: a project copy would shadow the pinned one.
    const dependsOnSelf = [rootPkg.dependencies, rootPkg.devDependencies].some(
        (deps) => deps !== undefined && Object.hasOwn(deps, SELF_NAME),
    );

    if (dependsOnSelf) problems.push(...inspectToolchainInstall(root, manifests, provided));

    // ── 8. One Node major ───────────────────────────────────────────────────
    problems.push(...inspectNodeMajor(manifests, nodeMajor));

    return { problems, manifests: manifests.map((m) => m.file) };
}

/** Run the gate and print. */
export function checkPackageJson({ root = REPO_ROOT, ...rest }: PackageJsonOptions): void {
    const report = createGateReport({ name: 'package.json' });
    const { problems, manifests } = inspectPackageJson({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    report.done({
        summary: `${manifests.length} manifest(s): required metadata, a ${rest.versioning} version, semver ranges, Node ${rest.nodeMajor} in engines.node and @types/node, canonical field order, the lint toolchain${fs.existsSync(path.join(root, rest.electronViteConfig ?? 'electron.vite.config.ts')) ? ', Electron entry point and packaging' : ''}.`,
        notMachineChecked:
            'Dependency CATEGORY grouping — JSON has no comments, so the groups the standard asks for cannot be read back out of the file. Review that by hand.',
    });
}

/** What is wrong with the root's version under the project's scheme, as `[what, why]`, or null. */
function versionProblem(version: string, versioning: Versioning): [string, string] | null {
    const { name, shape } = SCHEMES[versioning];
    if (versioning === 'semver') {
        if (SEMVER_VERSION.test(version)) return null;
        return [
            `\`version\` ("${version}") is not semver`,
            `This project's releases are numbered by ${name}: ${shape}. The release workflow builds the tag and the installer filenames from it, and a version outside the scheme makes a tag nobody can order.`,
        ];
    }
    if (version === UNRELEASED_VERSION || CALVER_VERSION.test(version)) return null;
    return [
        `\`version\` ("${version}") is not a calendar version`,
        `This project's releases are numbered by ${name}: ${shape}, or \`${UNRELEASED_VERSION}\` until the first release. The release workflow builds the tag from it.`,
    ];
}

/** What is wrong with one dependency's range, as `[what, why]`, or null when nothing is. */
function rangeProblem(
    dependency: { field: 'dependencies' | 'devDependencies'; name: string; range: string },
    allowed: Required<Pick<PackageJsonOptions, 'tildeAllowed' | 'exactFields'>>,
): [string, string] | null {
    const { field, name, range } = dependency;
    if (NOT_A_RANGE.test(range)) return null;
    const tildeReason = Object.hasOwn(allowed.tildeAllowed, name) ? allowed.tildeAllowed[name] : undefined;

    if (range.startsWith('~')) {
        if (tildeReason !== undefined) return null;
        return [
            `${field}.${name} is "${range}" — a \`~\` range is not on the allowlist`,
            'Patch-only is a deliberate decision. Add it to `tildeAllowed` with the reason, or use `^`.',
        ];
    }
    if (tildeReason !== undefined) {
        return [`${field}.${name} is "${range}" — it is on the \`~\` allowlist`, tildeReason];
    }

    const exactReason = allowed.exactFields[field];
    if (exactReason !== undefined) {
        if (SEMVER_VERSION.test(range)) return null;
        return [`${field}.${name} is "${range}", in a field pinned exactly`, exactReason];
    }
    if (range.startsWith('^')) return null;
    if (SEMVER_VERSION.test(range.replace(/^=?v?/, ''))) {
        return [
            `${field}.${name} is pinned exactly to "${range}"`,
            'An exact pin opts out of security patches while adding nothing — package-lock.json is what actually pins the installed tree.',
        ];
    }
    return [
        `${field}.${name} is "${range}", not a \`^\` range`,
        '`^` and the version it was tested on is how every range here is written: its floor is what was tested, and its ceiling is the next breaking major. Other spellings lose one of the two: `>=24` and `latest` have no ceiling, `<27` has no floor, and `1.2.x` is a `~` range, which needs its reason in `tildeAllowed`.',
    ];
}

const isStringRecord = (value: unknown): boolean =>
    isRecord(value) && Object.values(value).every((v) => typeof v === 'string');

/** The fields this gate walks into, each the type npm reads it as. */
function isManifest(json: unknown): json is Manifest {
    if (!isRecord(json)) return false;
    const { workspaces, dependencies, devDependencies, build } = json;
    return (
        (workspaces === undefined ||
            (Array.isArray(workspaces) && workspaces.every((dir) => typeof dir === 'string'))) &&
        [dependencies, devDependencies].every((field) => field === undefined || isStringRecord(field)) &&
        (build === undefined || isRecord(build))
    );
}
