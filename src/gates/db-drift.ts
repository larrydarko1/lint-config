/**
 * Database drift: the cross-file layer (ESLint sees one file, contract tests one module).
 * Its checks are kept by database group, and a project runs the groups its database names
 * (eslint/database.ts): the ones every database shares (shutdown, drain order, ops-script
 * safety), then the database's own (lib/db-drift/mongo/ for MongoDB's schema, migrations
 * and backups). Omit the ops and backup options where they do not apply, and say so in the shim.
 */
import fs from 'node:fs';
import path from 'node:path';

import { DATABASES, type Database, type DatabaseGroup } from '../eslint/database.ts';
import type { DriftContext, DriftCounts, DriftGroup } from './lib/db-drift/group.ts';
import { mongoDrift, type MongoDriftOptions } from './lib/db-drift/mongo/index.ts';
import { sharedDrift, type SharedDriftOptions } from './lib/db-drift/shared.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, plural, type GateFailure } from './lib/report.ts';

export type DbDriftOptions = Omit<DbDriftInput, 'root'> & {
    /** Defaults to the repository root. */
    root?: string;
};

/** Every group's options: a project gives the ones its database's groups read. */
type GroupOptions = SharedDriftOptions & MongoDriftOptions;

type DbDriftInput = GroupOptions & {
    /** Repository root; every path below is relative to it. */
    root: string;
    /** The database the project stores its data in, from larry.config.ts. */
    database: Database;
};

type DbDriftInspection = DriftCounts & {
    problems: GateFailure[];
    /** Advisories that must never fail a build — a stale drill, a late backup. */
    warnings: string[];
};

/** A record over every group, so a group cannot be added without its checks. */
const GROUP_DRIFT: Record<DatabaseGroup, DriftGroup<GroupOptions>> = { shared: sharedDrift, mongo: mongoDrift };

const NO_COUNTS: DriftCounts = { collections: [], indexes: 0, migrations: 0 };

/** Read the gate's findings without printing them. */
export async function inspectDbDrift({ root, database, ...options }: DbDriftInput): Promise<DbDriftInspection> {
    const { problems, fail } = collectFailures();
    const warnings: string[] = [];
    const context: DriftContext = {
        read: (rel): string => fs.readFileSync(path.join(root, rel), 'utf8'),
        exists: (rel): boolean => fs.existsSync(path.join(root, rel)),
        fail,
        problems,
        warnings,
        root,
    };
    const groups = DATABASES[database].groups.map((group) => GROUP_DRIFT[group]);

    // ── 0. Anchors ───────────────────────────────────────────────────────────
    // A moved file stops the gate, so no rule passes on nothing.
    for (const rel of groups.flatMap((group) => group.anchors(options))) {
        if (!context.exists(rel)) {
            fail(
                rel,
                'does not exist',
                'Every rule in this gate reads it, so a wrong path turns the gate into a no-op that reports success. Re-point it before anything else.',
            );
        }
    }
    if (problems.length > 0) return { problems, warnings, ...NO_COUNTS };

    let counts = NO_COUNTS;
    for (const group of groups) {
        const result = await group.inspect(options, context);
        counts = result.counts ?? counts;
        if (result.halted) break;
    }
    return { problems, warnings, ...counts };
}

/** Run the gate and print. */
export async function checkDbDrift({ root = REPO_ROOT, ...rest }: DbDriftOptions): Promise<void> {
    const report = createGateReport({ name: 'Database drift' });
    const { problems, warnings, collections, indexes, migrations } = await inspectDbDrift({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    report.done({
        summary:
            `${plural(collections.length, 'collection')}, each indexed or exempted, documented and exampled against its real type; ` +
            `${plural(indexes, 'index', 'indexes')} each explaining itself; ` +
            `${plural(migrations, 'migration')} each tested, forward-only and unchanged since commit.`,
        notMachineChecked:
            'Whether an index is the RIGHT index for the queries that run, whether a migration is genuinely idempotent against real data, whether a `why` is true, and whether the restore actually works — only running one proves that.',
    });

    if (report.count === 0) {
        for (const warning of warnings) console.warn(`\n⚠ ${warning}`);
    }
}
