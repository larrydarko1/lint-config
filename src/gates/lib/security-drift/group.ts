/**
 * What each database group's part of security-drift is given and gives back. The gate stacks the
 * groups a database names, `shared` first, as db-drift does: a backend with no database runs
 * the shared group alone.
 */

/** A file a group reads, and the text that has to be in it for its rules to mean anything: a list is any one of its forms. */
export type SecurityAnchor = { file: string; contains: (string | string[])[] };

/** What the summary line counts, so a green tick says how much was looked at. */
export type SecurityCounts = { backend: number; locations: number; throttleCalls: number };

/** The gate's state, which every group's rules read from and report into. */
export type SecurityContext = {
    /** Source with every comment blanked. */
    code: (rel: string) => string;
    read: (rel: string) => string;
    /** Every file under `dirs` matching `match` that is shipped rather than tested. */
    sources: (dirs: string[], match: RegExp) => string[];
    fail: (file: string | null, what: string, why: string) => void;
    counts: SecurityCounts;
};

/** One group's rules. */
export type SecurityGroup<TOptions> = {
    /** What its rules read. A missing one stops the gate, so no rule passes on nothing. */
    anchors: (options: TOptions) => SecurityAnchor[];
    inspect: (options: TOptions, context: SecurityContext) => void;
    /** What the summary line says the group checked. */
    checked: (counts: SecurityCounts) => string[];
};
