/**
 * Security controls whose failure is silent: the app boots and the suite stays green. Its rules
 * are kept by database group, and a project runs the groups its database names
 * (eslint/database.ts): the ones every backend shares (lib/security-drift/shared/), then the
 * database's own (lib/security-drift/mongo.ts, postgres.ts); a backend with no database runs the
 * shared ones alone. Rules are numbered in the body. Parts a repo does not have (reset flow,
 * reverse proxy, TLS config, …) are omitted, and the shim says why.
 * Comments are blanked before any rule asks what the code does, and definitions
 * are blanked where a rule asks whether something is called. `v-html`, the
 * frontend's HTML sinks and a `new RegExp` built from input are ESLint's.
 */
import fs from 'node:fs';

import { DATABASES, type Database, type DatabaseGroup } from '../eslint/database.ts';
import { repoReader } from './lib/files.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, plural, type GateFailure } from './lib/report.ts';
import type { SecurityContext, SecurityCounts, SecurityGroup } from './lib/security-drift/group.ts';
import { mongoSecurity, type MongoSecurityOptions } from './lib/security-drift/mongo.ts';
import { postgresSecurity, type PostgresSecurityOptions } from './lib/security-drift/postgres.ts';
import { sharedSecurity } from './lib/security-drift/shared/index.ts';
import type { SharedSecurityOptions } from './lib/security-drift/shared/options.ts';
import { stripComments } from './lib/strip-comments.ts';

export type SecurityDriftOptions = SecurityDriftShape<{
    /** Defaults to the repository root. */
    root?: string;
}>;

/** Each database's options: the ones its groups read. */
type DatabaseOptions = {
    mongo: SharedSecurityOptions & MongoSecurityOptions;
    postgres: SharedSecurityOptions & PostgresSecurityOptions;
};

/** Every group's options, which a group reads only the part of that is its own. */
type GroupOptions = SharedSecurityOptions & MongoSecurityOptions & PostgresSecurityOptions;

/** One database's options, by the database, so larry.config.ts is offered its own. */
type SecurityDriftShape<TRoot> =
    | {
          [TDatabase in Database]: DatabaseOptions[TDatabase] &
              TRoot & {
                  /** The database the project stores its data in, from larry.config.ts. */
                  database: TDatabase;
              };
      }[Database]
    | (SharedSecurityOptions &
          TRoot & {
              /** A backend with no database runs the shared rules alone. */
              database: null;
          });

type SecurityDriftInput = SecurityDriftShape<{
    /** Repository root; every path below is relative to it. */
    root: string;
}>;

type SecurityDriftInspection = {
    problems: GateFailure[];
    counts: SecurityCounts;
    /** What the groups that ran checked, for the summary line. */
    checked: string[];
};

/** A record over every group, so a group cannot be added without its rules. */
const GROUP_SECURITY: Record<DatabaseGroup, SecurityGroup<GroupOptions>> = {
    shared: sharedSecurity,
    mongo: mongoSecurity,
    postgres: postgresSecurity,
};

/** Every problem found, without printing; `checkSecurityDrift` prints. */
export function inspectSecurityDrift({ root, database, ...given }: SecurityDriftInput): SecurityDriftInspection {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- sound: a database stacks only the groups whose options DatabaseOptions gives it, and destructuring `database` loses that link.
    const options = given as GroupOptions;
    const { problems, fail } = collectFailures();
    const { abs, exists, read } = repoReader(root);

    /** Every file under `dirs` that is shipped rather than tested. */
    const sources = (dirs: string[], match: RegExp): string[] => {
        const out: string[] = [];
        const visit = (rel: string): void => {
            if (!exists(rel)) return;
            for (const dirent of fs.readdirSync(abs(rel), { withFileTypes: true })) {
                const child = `${rel}/${dirent.name}`;
                if (dirent.isDirectory()) visit(child);
                else if (match.test(child) && !/(^|\/)__tests__\/|\.(?:test|spec)\.[jt]s$/.test(child)) out.push(child);
            }
        };
        for (const dir of dirs) visit(dir);
        return out.sort();
    };

    const counts: SecurityCounts = { backend: 0, locations: 0, throttleCalls: 0 };
    const context: SecurityContext = { code: (rel): string => stripComments(read(rel)), read, sources, fail, counts };
    const groups = groupsOf(database);

    // ── Anchors ──────────────────────────────────────────────────────────────
    // A missing landmark is a hard stop, so no rule passes on nothing.
    const brokenAnchors: string[] = [];
    for (const anchor of groups.flatMap((group) => group.anchors(options))) {
        if (!exists(anchor.file)) {
            brokenAnchors.push(`${anchor.file} — not found (moved or renamed?)`);
            continue;
        }
        const source = read(anchor.file);
        for (const landmark of anchor.contains) {
            if (!source.includes(landmark)) brokenAnchors.push(`${anchor.file} — missing landmark \`${landmark}\``);
        }
    }

    if (brokenAnchors.length > 0) {
        for (const broken of brokenAnchors) {
            const [file = broken, what = 'landmark missing'] = broken.split(' — ');
            fail(
                file,
                what,
                'The gate can no longer locate what it validates, so every rule that reads this file would pass without testing anything. Confirm the control still exists, then update the path or landmark in the check script.',
            );
        }
        return { problems, counts, checked: [] };
    }

    for (const group of groups) group.inspect(options, context);
    return { problems, counts, checked: groups.flatMap((group) => group.checked(counts)) };
}

/** Run the gate and print. */
export function checkSecurityDrift({ root = REPO_ROOT, ...rest }: SecurityDriftOptions): void {
    const report = createGateReport({ name: 'Security drift' });
    const { problems, counts, checked } = inspectSecurityDrift({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    report.done({
        summary: `Security invariants hold across ${plural(counts.backend, 'backend file')}: ${checked.slice(0, -1).join(', ')}, and ${checked.at(-1) ?? ''}.`,
        notMachineChecked:
            'Whether the values are the RIGHT values for this deployment, whether a route that should require auth does, whether the secrets in production are the ones you think, and everything only observable at runtime — the contract tests own that half.',
    });
}

/** The groups `database` stacks, `shared` first. */
const groupsOf = (database: Database | null): SecurityGroup<GroupOptions>[] =>
    database === null ? [sharedSecurity] : DATABASES[database].groups.map((group) => GROUP_SECURITY[group]);
