/**
 * Database drift: the cross-file layer (ESLint sees one file, contract tests one module).
 * Its checks are kept by database group, and a project runs the groups its database names
 * (eslint/database.ts): a backend's start with the ones every backend database shares (shutdown,
 * drain order, ops-script safety), then the database's own (lib/db-drift/mongo/ and
 * lib/db-drift/postgres/, each for its schema, migrations and backups). Supabase has no server
 * of the project's to shut down, so its group (lib/db-drift/supabase/) is its only one, and the
 * CLI's fixed layout leaves it no options. Omit the ops and backup options where they do not
 * apply, and say so in the shim.
 */
import fs from 'node:fs';
import path from 'node:path';

import { DATABASES, type Database, type DatabaseGroup } from '../eslint/database.ts';
import type { DriftContext, DriftCounts, DriftGroup } from './lib/db-drift/group.ts';
import { mongoDrift, type MongoDriftOptions } from './lib/db-drift/mongo/index.ts';
import { postgresDrift, type PostgresDriftOptions } from './lib/db-drift/postgres/index.ts';
import { sharedDrift, type SharedDriftOptions } from './lib/db-drift/shared.ts';
import { supabaseDrift } from './lib/db-drift/supabase/index.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, type GateFailure } from './lib/report.ts';

export type DbDriftOptions = DbDriftShape<{
    /** Defaults to the repository root. */
    root?: string;
}>;

/** Each database's options: the ones its groups read. */
type DatabaseOptions = {
    mongo: SharedDriftOptions & MongoDriftOptions;
    postgres: SharedDriftOptions & PostgresDriftOptions;
    /** The CLI fixes every path, so each option another database reads is refused by name. */
    supabase: { [TName in keyof GroupOptions]?: never };
};

/** Every group's options, which a group reads only the part of that is its own. */
type GroupOptions = SharedDriftOptions & MongoDriftOptions & PostgresDriftOptions;

/** One database's options, by the database, so larry.config.ts is offered its own. */
type DbDriftShape<TRoot> = {
    [TDatabase in Database]: DatabaseOptions[TDatabase] &
        TRoot & {
            /** The database the project stores its data in, from larry.config.ts. */
            database: TDatabase;
        };
}[Database];

type DbDriftInput = DbDriftShape<{
    /** Repository root; every path below is relative to it. */
    root: string;
}>;

type DbDriftInspection = DriftCounts & {
    problems: GateFailure[];
    /** Advisories that must never fail a build — a stale drill, a late backup. */
    warnings: string[];
    /** What the database's own group checked, as the report's summary line. */
    summary: string;
};

/** A record over every group, so a group cannot be added without its checks. */
const GROUP_DRIFT: Record<DatabaseGroup, DriftGroup<GroupOptions>> = {
    shared: sharedDrift,
    mongo: mongoDrift,
    postgres: postgresDrift,
    supabase: supabaseDrift,
};

const NO_COUNTS: DriftCounts = { collections: [], indexes: 0, migrations: 0 };

/** Read the gate's findings without printing them. */
export async function inspectDbDrift({ root, database, ...given }: DbDriftInput): Promise<DbDriftInspection> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- sound: a database stacks only the groups whose options DatabaseOptions gives it, and destructuring `database` loses that link.
    const options = given as GroupOptions;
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
    if (problems.length > 0) return { problems, warnings, ...NO_COUNTS, summary: '' };

    let counts = NO_COUNTS;
    let summary = '';
    for (const group of groups) {
        const result = await group.inspect(options, context);
        counts = result.counts ?? counts;
        summary = result.summary ?? summary;
        if (result.halted) break;
    }
    return { problems, warnings, ...counts, summary };
}

/** Run the gate and print. */
export async function checkDbDrift({ root = REPO_ROOT, ...rest }: DbDriftOptions): Promise<void> {
    const report = createGateReport({ name: 'Database drift' });
    const { problems, warnings, summary } = await inspectDbDrift({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    const notChecked = DATABASES[rest.database].groups.map((group) => GROUP_DRIFT[group].notChecked);
    report.done({ summary, notMachineChecked: notChecked.findLast((text) => text !== undefined) ?? '' });

    if (report.count === 0) {
        for (const warning of warnings) console.warn(`\n⚠ ${warning}`);
    }
}
