/**
 * Which `package-lock.json` entries the app itself reaches, as opposed to its build tools.
 * npm's `dev`, `optional` and `devOptional` flags can't answer that for an optional edge.
 */

/** A `packages` entry of `package-lock.json`, reduced to what the gates read. */
export type LockEntry = {
    name?: string;
    license?: unknown;
    dev?: boolean;
    optional?: boolean;
    devOptional?: boolean;
    link?: boolean;
    resolved?: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

/**
 * The lockfile keys reachable from the project's own packages (the root and its workspaces)
 * through `dependencies`, `optionalDependencies` and required peers, as Node resolves them:
 * the nearest `node_modules` up from the package asking.
 */
export function productionTree(lock: Record<string, LockEntry>): Set<string> {
    const reached = new Set<string>();
    const queue = Object.keys(lock).filter((key) => !key.includes('node_modules/'));
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
        const entry = lock[key];
        if (entry === undefined || reached.has(key)) continue;
        reached.add(key);
        if (entry.link === true && entry.resolved !== undefined) {
            queue.push(entry.resolved);
            continue;
        }
        const optionalPeers = new Set(
            Object.entries(entry.peerDependenciesMeta ?? {})
                .filter(([, meta]) => meta.optional === true)
                .map(([name]) => name),
        );
        const names = [
            ...Object.keys(entry.dependencies ?? {}),
            ...Object.keys(entry.optionalDependencies ?? {}),
            ...Object.keys(entry.peerDependencies ?? {}).filter((name) => !optionalPeers.has(name)),
        ];
        for (const name of names) {
            const target = resolveIn(lock, key, name);
            if (target !== undefined) queue.push(target);
        }
    }
    return reached;
}

/** Where `name` resolves from the package at `from`: its own `node_modules`, then each parent's, up to the root's. */
function resolveIn(lock: Record<string, LockEntry>, from: string, name: string): string | undefined {
    for (let base = from; ;) {
        const candidate = `${base === '' ? '' : `${base}/`}node_modules/${name}`;
        if (Object.hasOwn(lock, candidate)) return candidate;
        if (base === '') return undefined;
        const nested = base.lastIndexOf('/node_modules/');
        base = nested === -1 ? '' : base.slice(0, nested);
    }
}
