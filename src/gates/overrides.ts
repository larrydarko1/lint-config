/**
 * npm `overrides` with a reviewed record. An override forces a version on packages that
 * never asked for it, and package.json takes no comments, so each one is listed here with
 * why it exists and a date to look again. The build fails on:
 * –––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––
 *   - an override with no entry, or an entry with no override;
 *   - an entry missing any of its three fields, or past its review date;
 *   - a stale override: every package that depends on its target already asks for a range
 *     inside the forced one, or nothing depends on it at all, so deleting it changes nothing;
 *   - overrides with no lockfile to check them against.
 *
 * The lockfile keeps each package's own ranges, not the overridden ones, which is what makes
 * "would anything change without it?" answerable offline.
 */
import fs from 'node:fs';
import path from 'node:path';

import semver from 'semver';

import { isRecord, readJson, recordAt, stringAt } from './lib/json.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, plural, type GateFailure } from './lib/report.ts';

export type OverridesOptions = {
    /** Repository root, where `package.json` and `package-lock.json` are. */
    root?: string;
    /** One entry per key of package.json's `overrides`. Empty is the goal. */
    allowlist?: OverrideEntry[];
    /** The date to compare `expires` against. For tests. */
    today?: string;
};

type OverrideEntry = {
    /** The key in package.json's `overrides`, as written there (`uuid`, `foo@^1`, `parent`). */
    package: string;
    /** What it fixes, which package pulls in the old version, and what lets you delete it. */
    reason: string;
    /** `YYYY-MM-DD`: when to look again. Past it, the gate fails. */
    expires: string;
};

type OverridesInspection = {
    /** Everything wrong, in report order. */
    problems: GateFailure[];
    /** Overrides that still force a version some package would not pick on its own. */
    active: number;
    /** Overrides whose value is not a semver range (an alias, a git URL), so staleness was not judged. */
    unjudged: string[];
};

/** One forced version: `path` is the keys leading to it, `target` the package it applies to. */
type Leaf = { path: string[]; target: string; selector: string | undefined; spec: string };

/** One package asking for `target`: who asks, and for which range. */
type Edge = { from: string; range: string };

const FIELDS = ['package', 'reason', 'expires'] as const;
/** The dependency fields a lockfile entry records. A package's devDependencies appear only for the project's own. */
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/**
 * The whole decision, separated from reading files so it can be tested against invented trees.
 * @param input.manifest The root package.json, parsed.
 * @param input.lockfile package-lock.json, parsed. Omit it to mean "there is none".
 */
export function inspectOverrides(input: {
    manifest: unknown;
    lockfile?: unknown;
    allowlist?: OverrideEntry[];
    today?: string | undefined;
}): OverridesInspection {
    const { manifest, lockfile, allowlist = [], today = new Date().toISOString().slice(0, 10) } = input;
    const { problems, fail } = collectFailures();
    const overrides = recordAt(manifest, 'overrides');
    const keys = Object.keys(overrides);

    for (const [i, entry] of allowlist.entries()) {
        const missing = FIELDS.filter((k) => {
            const value = (entry as Record<string, unknown>)[k];
            return typeof value !== 'string' || value === '';
        });
        if (missing.length > 0) {
            fail(
                null,
                `allowlist entry ${i + 1}${typeof entry.package === 'string' ? ` (${entry.package})` : ''} is missing: ${missing.join(', ')}`,
                'An entry is a decision someone has to be able to review. Without all three fields there is nothing to review.',
            );
        }
    }

    const listed = new Map(allowlist.map((e) => [e.package, e]));
    for (const key of keys) {
        const entry = listed.get(key);
        if (entry === undefined) {
            fail(
                'package.json',
                `\`overrides\` forces ${key} with no entry in this gate's allowlist`,
                'An override forces a version on packages that never tested it, and package.json takes no comments. Add { package, reason, expires }: what it fixes, which package pulls in the old version, and what lets you delete it.',
            );
        } else if (typeof entry.expires === 'string' && entry.expires !== '' && entry.expires < today) {
            fail(
                'package.json',
                `the override of ${key} was due for review on ${entry.expires}`,
                `Re-check: the reason recorded was "${entry.reason}". A newer release of the package that pulls in the old version may have moved past it (\`npm explain ${targetOf(key).name}\`, then \`npm view <that package>@latest dependencies\`). Extend the date only with a fresh reason.`,
            );
        }
    }
    for (const entry of allowlist) {
        if (typeof entry.package !== 'string' || Object.hasOwn(overrides, entry.package)) continue;
        fail(
            null,
            `the allowlist names ${entry.package}, which package.json's \`overrides\` does not`,
            'The override was removed or renamed. Delete the entry, or rename it to the key package.json uses.',
        );
    }

    if (keys.length === 0) return { problems, active: 0, unjudged: [] };
    if (!isRecord(lockfile)) {
        fail(
            'package-lock.json',
            'there is no npm lockfile to check the overrides against',
            'Whether an override still changes anything is read from the tree npm resolved. Run `npm install` and commit package-lock.json. Nothing was checked.',
        );
        return { problems, active: 0, unjudged: [] };
    }

    const packages = recordAt(lockfile, 'packages');
    let active = 0;
    const unjudged: string[] = [];
    for (const leaf of leaves(overrides)) {
        const label = leaf.path.join(' > ');
        const spec = resolveSpec(leaf.spec, manifest);
        if (spec === undefined || semver.validRange(spec) === null) {
            unjudged.push(label);
            continue;
        }
        const stale = staleness(leaf, spec, packages);
        if (stale === null) {
            active += 1;
            continue;
        }
        fail(
            'package.json',
            `the override ${label}: "${leaf.spec}" is stale: ${stale}`,
            'Deleting it changes nothing npm would install. Remove it from `overrides` and its entry from this gate, run `npm install`, and confirm with `npm ls` and `npm audit`.',
        );
    }
    return { problems, active, unjudged };
}

export function checkOverrides(options: OverridesOptions = {}): void {
    const { root = REPO_ROOT, allowlist = [], today } = options;
    const report = createGateReport({ name: 'Overrides' });

    const lockPath = path.join(root, 'package-lock.json');
    const { problems, active, unjudged } = inspectOverrides({
        manifest: readJson(path.join(root, 'package.json')),
        lockfile: fs.existsSync(lockPath) ? readJson(lockPath) : undefined,
        allowlist,
        today,
    });
    for (const { file, what, why } of problems) report.fail(file, what, why);

    const unjudgedNote = unjudged.length > 0 ? ` Not a semver range, so not judged: ${unjudged.join(', ')}.` : '';
    report.done({
        summary:
            active + unjudged.length === 0
                ? 'No overrides.'
                : `${plural(active, 'override')} recorded with a reason and still forcing a version some package would not pick on its own.${unjudgedNote}`,
        notMachineChecked:
            'whether a recorded reason is still true, whether the forced version works in the packages that never tested it, ' +
            'and whether a newer release of the package that pulls in the old version would make the override unnecessary — ' +
            'the review date is there for that one.',
    });
}

/** Every forced version in `overrides`, nested ones included. `"."` inside an object overrides the key itself. */
function leaves(overrides: Record<string, unknown>, parents: string[] = []): Leaf[] {
    const out: Leaf[] = [];
    for (const [key, value] of Object.entries(overrides)) {
        const keyPath = [...parents, key];
        const { name, selector } = targetOf(key);
        if (typeof value === 'string') {
            out.push({ path: keyPath, target: name, selector, spec: value });
        } else if (isRecord(value)) {
            const own = stringAt(value, '.');
            if (own !== undefined) out.push({ path: keyPath, target: name, selector, spec: own });
            const nested = Object.fromEntries(Object.entries(value).filter(([k]) => k !== '.'));
            out.push(...leaves(nested, keyPath));
        }
    }
    return out;
}

/** `@scope/name@^1` → its name and the range it is limited to. The first `@` of a scope is not a separator. */
function targetOf(key: string): { name: string; selector: string | undefined } {
    const at = key.indexOf('@', 1);
    return at === -1 ? { name: key, selector: undefined } : { name: key.slice(0, at), selector: key.slice(at + 1) };
}

/** `$name` means "the range the project itself asks for". */
function resolveSpec(spec: string, manifest: unknown): string | undefined {
    if (!spec.startsWith('$')) return spec;
    const name = spec.slice(1);
    for (const field of DEPENDENCY_FIELDS) {
        const range = stringAt(recordAt(manifest, field), name);
        if (range !== undefined) return range;
    }
    return undefined;
}

/**
 * Why the override changes nothing, or null when it still does. An override is live while
 * some package asks for a range that admits a version the override does not: without it,
 * npm could install that version there.
 */
function staleness(leaf: Leaf, spec: string, packages: Record<string, unknown>): string | null {
    // A nested override applies only under its parents; once one leaves the tree, so does its reach.
    for (const parent of leaf.path.slice(0, -1).map((key) => targetOf(key).name)) {
        if (!isInstalled(parent, packages)) return `${parent} is no longer in the tree`;
    }
    if (!isInstalled(leaf.target, packages)) return `${leaf.target} is no longer in the tree`;

    // Every package in the tree, not only those under the parents: a superset can only keep an override alive.
    const edges = edgesTo(leaf.target, packages).filter(
        ({ range }) =>
            leaf.selector === undefined ||
            !isRange(leaf.selector) ||
            !isRange(range) ||
            semver.intersects(range, leaf.selector),
    );
    if (edges.length === 0) return `nothing in the tree depends on ${leaf.target}`;
    if (edges.some(({ range }) => !isRange(range) || !semver.subset(range, spec))) return null;
    const asks = edges.map(({ from, range }) => `${from} ${range}`).join(', ');
    return `every package that depends on ${leaf.target} already asks for a range inside it (${asks})`;
}

const isRange = (range: string): boolean => semver.validRange(range) !== null;

function isInstalled(name: string, packages: Record<string, unknown>): boolean {
    return Object.entries(packages).some(([key, entry]) => key !== '' && installedName(key, entry) === name);
}

/** The package a lockfile key holds: its `name` when it is an alias or a workspace, else the path after the last `node_modules/`. */
function installedName(key: string, entry: unknown): string {
    const marker = key.lastIndexOf('node_modules/');
    return stringAt(entry, 'name') ?? (marker === -1 ? key : key.slice(marker + 'node_modules/'.length));
}

/** Each package's own range for `target`. An optional peer it does not install is no ask at all. */
function edgesTo(target: string, packages: Record<string, unknown>): Edge[] {
    const edges: Edge[] = [];
    for (const [key, entry] of Object.entries(packages)) {
        const from = key === '' ? 'the project' : installedName(key, entry);
        for (const field of DEPENDENCY_FIELDS) {
            const range = stringAt(recordAt(entry, field), target);
            if (range === undefined) continue;
            if (
                field === 'peerDependencies' &&
                recordAt(recordAt(entry, 'peerDependenciesMeta'), target)['optional'] === true
            ) {
                continue;
            }
            edges.push({ from, range });
        }
    }
    return edges;
}
