/**
 * A backend's folder layout, the half of its architecture ESLint cannot see: ESLint reads
 * what a file imports, not which files exist. For a layered backend:
 *   1. Every service domain is a folder: no `.ts` file directly under `services/`.
 *   2. Every domain folder has an `index.ts`, its public list.
 *   3. No module named `helpers`, `misc` or `common`, in the backend or a shared package.
 *   4. Every folder of a worker's `src/`, other than `lib/` and `utils/`, is a job with an `index.ts`.
 *   5. A file directly in a backend's `src/` is an entry point: `index.ts`, or one a package.json script runs.
 * A hexagonal backend's own rules are in ./lib/hexagonal-layout.ts; rules 3 and 5 hold for it
 * too, with `config.ts` an entry point beside the composition root.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Architecture } from '../eslint/architecture.ts';
import type { Database } from '../eslint/database.ts';
import { walkFiles } from './lib/files.ts';
import { hexagonalLayout, type LayoutReader } from './lib/hexagonal-layout.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, plural, type GateFailure } from './lib/report.ts';

export type ArchitectureOptions = {
    /** Repository root. */
    root?: string;
    /** How the backend is built, from larry.config.ts. */
    architecture: Architecture | null;
    /** The database, from larry.config.ts: a hexagonal backend's adapter for it opens the connection. */
    database: Database | null;
    /** The HTTP service's sources. Defaults to `api/src`. */
    apiDir?: string;
    /** The sources of each process outside the request cycle. Defaults to `worker/src` where it exists. */
    serviceDirs?: string[];
    /** The shared packages' sources. Defaults to `packages/shared/src` where it exists. */
    sharedDirs?: string[];
    /** A hexagonal backend's core sources. Defaults to `packages/core/src`. */
    coreDir?: string;
    /** A hexagonal backend's driven adapters' sources. Defaults to `packages/adapters/src`. */
    adaptersDir?: string;
};

type ArchitectureInspection = {
    problems: GateFailure[];
    counts: { domains: number; jobs: number; adapters: number; files: number };
};

/** A name that says nothing accepts anything. */
const VAGUE = /^(helpers?|misc|common)\.ts$/;

/** The files directly in a backend's `src/` that need no script to run them. */
const ENTRY_FILES: Record<Architecture, string[]> = { layered: ['index.ts'], hexagonal: ['index.ts', 'config.ts'] };

/** The folders of a process's `src/` that are not jobs. */
const NOT_JOBS = new Set(['lib', 'utils', '__tests__']);

export function inspectArchitecture(input: ArchitectureOptions): ArchitectureInspection {
    const { root = REPO_ROOT, architecture, apiDir = 'api/src' } = input;
    const { coreDir = 'packages/core/src', adaptersDir = 'packages/adapters/src' } = input;
    const { problems, fail } = collectFailures();
    const counts = { domains: 0, jobs: 0, adapters: 0, files: 0 };
    if (architecture === null) return { problems, counts };
    const hexagonal = architecture === 'hexagonal';

    const isDir = (rel: string): boolean =>
        fs.statSync(path.join(root, rel), { throwIfNoEntry: false })?.isDirectory() === true;
    const given = (dirs: string[] | undefined, fallback: string): string[] =>
        dirs ?? (isDir(fallback) ? [fallback] : []);
    const serviceDirs = given(input.serviceDirs, 'worker/src');
    const sharedDirs = given(input.sharedDirs, 'packages/shared/src');

    const named = [
        apiDir,
        ...(hexagonal ? [coreDir, adaptersDir] : []),
        ...(input.serviceDirs ?? []),
        ...(input.sharedDirs ?? []),
    ];
    const unfound = named.filter((rel) => !isDir(rel));
    for (const rel of unfound) {
        fail(
            rel,
            'not found (moved or renamed?)',
            "Every rule here reads it, so they would all pass without testing anything. The defaults are the full-stack layout (`api/src`, `worker/src`, `packages/shared/src`, and a hexagonal backend's `packages/core/src` and `packages/adapters/src`): name the real folders with `apiDir`, `serviceDirs`, `sharedDirs`, `coreDir` and `adaptersDir`.",
        );
    }
    if (unfound.length > 0) return { problems, counts };

    const entries = (rel: string): fs.Dirent[] =>
        fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const reader: LayoutReader = { root, fail, entries, isDir };
    if (hexagonal) {
        const processDirs = [apiDir, ...serviceDirs];
        Object.assign(counts, hexagonalLayout(reader, { coreDir, adaptersDir, processDirs, database: input.database }));
    } else {
        Object.assign(counts, layeredLayout(reader, apiDir, serviceDirs));
    }

    // ── 5. Loose files in a backend's src/ are entry points ────────────────────
    for (const dir of [apiDir, ...serviceDirs]) {
        const scripts = scriptText(root, dir);
        for (const entry of entries(dir)) {
            if (!entry.isFile() || !entry.name.endsWith('.ts') || ENTRY_FILES[architecture].includes(entry.name)) {
                continue;
            }
            const stem = path.basename(entry.name, '.ts');
            if (new RegExp(`(^|[\\s/])${RegExp.escape(stem)}\\.[cm]?[jt]s\\b`).test(scripts)) continue;
            fail(
                `${dir}/${entry.name}`,
                'a loose file in src/ that no script runs',
                `A file directly in \`src/\` is an entry point: ${ENTRY_FILES[architecture].map((name) => `\`${name}\``).join(' or ')}, or a command a package.json script runs (\`npm run nightly\` → \`src/nightly.ts\`). Anything else belongs in ${hexagonal ? 'an adapter or the core' : "a layer's folder"}, where its import rules reach it. If it is a command, add the script that runs it.`,
            );
        }
    }

    // ── 3. No vague module names ───────────────────────────────────────────────
    for (const dir of [apiDir, ...serviceDirs, ...sharedDirs, ...(hexagonal ? [coreDir, adaptersDir] : [])]) {
        for (const rel of walkFiles(root, dir, { match: /\.ts$/ })) {
            counts.files += 1;
            if (!VAGUE.test(path.basename(rel))) continue;
            fail(
                rel,
                `a module named \`${path.basename(rel, '.ts')}\``,
                'A name that says nothing accepts anything, so a pure escaper ends up beside a function that needs the database driver. Name the module for what its functions do (`regex.ts`, `file-names.ts`), and split it where they do different things.',
            );
        }
    }

    return { problems, counts };
}

export function checkArchitecture(options: ArchitectureOptions): void {
    const report = createGateReport({ name: 'Architecture' });
    const { problems, counts } = inspectArchitecture(options);
    for (const { file, what, why } of problems) report.fail(file, what, why);

    if (options.architecture === null) {
        report.done({
            summary: 'Architecture: nothing read — a project without a backend has no layout to check.',
            notMachineChecked: 'the whole layout.',
        });
        return;
    }
    if (options.architecture === 'hexagonal') {
        report.done({
            summary: `Architecture OK — ${plural(counts.domains, 'core domain')} and ${plural(counts.adapters, 'adapter')}, each a folder; the core holds only its two halves and names no technology in its package.json; each process holds its driving adapters; no vague module name in ${plural(counts.files, 'file')}.`,
            notMachineChecked:
                'whether a use case is one action per file, whether each port is shaped by the questions the core asks, and whether every driven port has its in-memory adapter and contract suite. Imports between the parts are ESLint’s to check.',
        });
        return;
    }
    report.done({
        summary: `Architecture OK — ${plural(counts.domains, 'service domain')} and ${plural(counts.jobs, 'job')}, each a folder with an index.ts; loose src/ files are entry points; no vague module name in ${plural(counts.files, 'file')}.`,
        notMachineChecked:
            'whether each module sits in the right layer for what it does, and whether a domain is split along the lines the business draws. Imports between the layers are ESLint’s to check.',
    });
}

/** A layered backend's domains and jobs: rules 1, 2 and 4. */
function layeredLayout(reader: LayoutReader, apiDir: string, serviceDirs: string[]): { domains: number; jobs: number } {
    const { root, fail, entries, isDir } = reader;
    const counts = { domains: 0, jobs: 0 };
    // ── 1–2. Every domain a folder, with its index ─────────────────────────────
    const services = `${apiDir}/services`;
    for (const entry of isDir(services) ? entries(services) : []) {
        const rel = `${services}/${entry.name}`;
        if (entry.isFile() && entry.name.endsWith('.ts')) {
            fail(
                rel,
                'a service module outside a domain folder',
                `Every domain is a folder, even with one file: \`services/${path.basename(entry.name, '.ts')}/index.ts\` re-exporting it. The import path is then the same from the first day, and splitting the domain later changes no other file; a flat file that grows into a folder moves every import of it.`,
            );
            continue;
        }
        if (!entry.isDirectory() || entry.name === '__tests__') continue;
        counts.domains += 1;
        if (fs.existsSync(path.join(root, rel, 'index.ts'))) continue;
        fail(
            rel,
            'a domain with no index.ts',
            "The index is the domain's public list: other domains, routes and the gateway import through it, so the domain can split or rename its files without editing its neighbours. Add `index.ts` re-exporting what they use.",
        );
    }

    // ── 4. Every folder of a worker's src/ is a job ────────────────────────────
    for (const dir of serviceDirs) {
        for (const entry of entries(dir)) {
            if (!entry.isDirectory() || NOT_JOBS.has(entry.name)) continue;
            counts.jobs += 1;
            if (!fs.existsSync(path.join(root, dir, entry.name, 'index.ts'))) {
                fail(
                    `${dir}/${entry.name}`,
                    'a job folder with no index.ts',
                    'A process outside the request cycle is wired by its entry file, and each folder beside `lib/` and `utils/` is one of its jobs. Its `index.ts` exposes what the entry file calls (`startAggregate`, `stopAggregate`), so the job can split into files without moving its import.',
                );
            }
        }
    }
    return counts;
}

/** Every script of the folder's package.json and the root's, where an entry point is named. */
function scriptText(root: string, src: string): string {
    const manifests = [path.join(root, path.dirname(src), 'package.json'), path.join(root, 'package.json')];
    return [...new Set(manifests)]
        .flatMap((file) => {
            if (!fs.existsSync(file)) return [];
            const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
            const scripts: unknown =
                typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'scripts') : undefined;
            return typeof scripts === 'object' && scripts !== null ? Object.values(scripts).map(String) : [];
        })
        .join('\n');
}
