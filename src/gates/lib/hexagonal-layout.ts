/**
 * A hexagonal backend's folder layout, for the architecture gate:
 *   1. The core's `src/` holds its two halves, `domain/` and `application/`, beside `utils/` and its entry.
 *   2. Every domain of either half is a folder with an `index.ts`; beside them only `domain/errors.ts`
 *      and `application/ports.ts`.
 *   3. The core's package.json names no technology, and exports only its entry.
 *   4. One outside system per adapter folder: no module beside them but the package's entry, and the
 *      database's folder opens its connection in `db.ts`.
 *   5. A process's `src/` holds its driving adapters and `utils/`; its files are entry points.
 *   6. Every module of `application/` opens with `Owns:` and `Does NOT own:`, as a layered service does.
 */
import fs from 'node:fs';
import path from 'node:path';

import { databaseRules } from '../../eslint/api/database-rules.ts';
import type { Database } from '../../eslint/database.ts';
import { coreTechnology } from '../../eslint/fullstack/hexagonal.ts';
import { HEADER_RULE } from './file-headers.ts';
import { walkFiles } from './files.ts';
import { isRecord, readJson, recordAt } from './json.ts';

/** What the gate hands each architecture's rules: the repository, read one folder at a time. */
export type LayoutReader = {
    root: string;
    fail: (file: string, what: string, why: string) => void;
    /** A folder's entries, sorted by name. */
    entries: (rel: string) => fs.Dirent[];
    isDir: (rel: string) => boolean;
};

type HexagonalDirs = {
    coreDir: string;
    adaptersDir: string;
    /** Each process's `src/`: the api's, then each service's. */
    processDirs: string[];
    database: Database | null;
};

/** The one module beside each half's domain folders. */
const BESIDE_DOMAINS: Record<string, string> = { domain: 'errors.ts', application: 'ports.ts' };

const CORE_FOLDERS = new Set(['domain', 'application', 'utils', '__tests__']);
const PROCESS_FOLDERS = new Set(['adapters', 'utils', '__tests__']);
const DEPENDENCY_LISTS = ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies'];

/** @returns How many domains, across both halves, and adapter folders it read. */
export function hexagonalLayout(reader: LayoutReader, dirs: HexagonalDirs): { domains: number; adapters: number } {
    const { fail, entries, isDir } = reader;
    const { coreDir, adaptersDir } = dirs;
    let domains = 0;

    // ── 1. The core's two halves ───────────────────────────────────────────────
    for (const entry of entries(coreDir)) {
        const inHalf = entry.isDirectory() ? CORE_FOLDERS.has(entry.name) : entry.name === 'index.ts';
        if (inHalf || !(entry.isDirectory() || entry.name.endsWith('.ts'))) continue;
        fail(
            `${coreDir}/${entry.name}`,
            "outside the core's domain/ and application/",
            "The core is two halves: `domain/`, the pure rules, and `application/`, the use cases and their ports. Beside them sit only `utils/` and the package's `index.ts`. A module elsewhere is in neither half, so neither half's import rules reach it: move it into the one it belongs to.",
        );
    }

    // ── 2. Every domain a folder, with its index ───────────────────────────────
    for (const half of ['domain', 'application']) {
        const dir = `${coreDir}/${half}`;
        for (const entry of isDir(dir) ? entries(dir) : []) {
            if (entry.isFile() && entry.name.endsWith('.ts') && entry.name !== BESIDE_DOMAINS[half]) {
                fail(
                    `${dir}/${entry.name}`,
                    'a module outside a domain folder',
                    `Every domain is a folder, even with one file: \`${half}/${path.basename(entry.name, '.ts')}/index.ts\` re-exporting it. Beside the folders sits only \`${half}/${BESIDE_DOMAINS[half]}\`, which every domain uses.`,
                );
            }
            if (!entry.isDirectory() || entry.name === '__tests__') continue;
            domains += 1;
            if (fs.existsSync(path.join(reader.root, dir, entry.name, 'index.ts'))) continue;
            fail(
                `${dir}/${entry.name}`,
                'a domain with no index.ts',
                "The index is the domain's public list: the other domains and the package's entry import through it, so the domain can split or rename its files without editing its neighbours. Add `index.ts` re-exporting what they use.",
            );
        }
    }

    // ── 3. The core's package.json ─────────────────────────────────────────────
    corePackage(reader, dirs);

    // ── 4. One outside system per adapter folder ───────────────────────────────
    let adapters = 0;
    for (const entry of entries(adaptersDir)) {
        if (entry.isDirectory()) {
            if (entry.name !== 'utils' && entry.name !== '__tests__') adapters += 1;
            continue;
        }
        if (!entry.name.endsWith('.ts') || entry.name === 'index.ts') continue;
        fail(
            `${adaptersDir}/${entry.name}`,
            'a module outside an adapter folder',
            "Each folder of the adapters is one outside system (`mongo/`, `s3/`, `openai/`), and holds that system's own rules. A module beside them belongs to no system: move it into the one it talks to, or to `utils/` if it talks to none.",
        );
    }
    const connection = dirs.database === null ? null : `${adaptersDir}/${dirs.database}/db.ts`;
    if (connection !== null && !fs.existsSync(path.join(reader.root, connection))) {
        fail(
            connection,
            'not found: the database adapter opens its connection here',
            "The database's folder is named for it and opens the connection in `db.ts`, the one module ESLint lets load the driver and apply the indexes. Without it those rules check a file that isn't there, and pass.",
        );
    }

    // ── 5. A process holds its driving adapters ────────────────────────────────
    for (const dir of dirs.processDirs) {
        for (const entry of entries(dir)) {
            if (!entry.isDirectory() || PROCESS_FOLDERS.has(entry.name)) continue;
            fail(
                `${dir}/${entry.name}`,
                'a folder that is neither adapters/ nor utils/',
                'A process holds only what turns an outside event into a use case call (`adapters/http/`, `adapters/queue/`), its `utils/`, and its composition root. Logic belongs in the core, and a driven adapter in the adapters package, where a second process can use it.',
            );
        }
    }

    // ── 6. Use cases draw their edges ─────────────────────────────────────────
    const modules = walkFiles(reader.root, `${coreDir}/application`, {
        match: /\.ts$/,
        exclude: /__tests__|\.test\.ts$/,
    });
    for (const rel of modules) {
        const problem = HEADER_RULE.owns.problem(fs.readFileSync(path.join(reader.root, rel), 'utf8'));
        if (problem !== null) fail(rel, problem, HEADER_RULE.owns.why);
    }
    return { domains, adapters };
}

function corePackage(reader: LayoutReader, dirs: HexagonalDirs): void {
    const rel = `${path.dirname(dirs.coreDir)}/package.json`;
    const file = path.join(reader.root, rel);
    if (!fs.existsSync(file)) {
        reader.fail(
            rel,
            'not found',
            'The core is a package of its own: its package.json is the one list of what it depends on, which this gate reads for technology, and its `exports` keep every file but its entry private.',
        );
        return;
    }
    const manifest = readJson(file);
    const banned = coreTechnology(databaseRules(dirs.database));
    const isBanned = (name: string): boolean =>
        banned.some((entry) => (entry.endsWith('/*') ? name.startsWith(entry.slice(0, -1)) : name === entry));
    for (const list of DEPENDENCY_LISTS) {
        for (const name of Object.keys(recordAt(manifest, list)).filter(isBanned)) {
            reader.fail(
                rel,
                `the core depends on \`${name}\` (${list})`,
                'The core knows no technology: a framework, a driver or a store client belongs to the adapter that talks to it. With it listed here, an import of it in the core resolves, and only the lint stands between the core and the technology.',
            );
        }
    }
    const exports: unknown = isRecord(manifest) ? manifest['exports'] : undefined;
    const subpaths = isRecord(exports) ? Object.keys(exports).filter((key) => key.startsWith('.') && key !== '.') : [];
    if (exports === undefined || subpaths.length > 0) {
        reader.fail(
            rel,
            exports === undefined
                ? 'no `exports`'
                : `\`exports\` names ${subpaths.map((key) => `\`${key}\``).join(', ')}`,
            'The core is used through its entry alone (`exports: "./src/index.ts"`, or an object with only `"."`): it re-exports what the adapters and processes may use, so a file inside can move without breaking them. Without `exports`, any file can be imported by its path.',
        );
    }
}
