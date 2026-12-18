/**
 * What each database group's part of db-drift is given and gives back. The gate stacks the
 * groups a database names, `shared` first, as ESLint stacks their rules.
 */
import type { GateFailure } from '../report.ts';
import { stripComments } from '../strip-comments.ts';

/** One step of a process's shutdown, found in its entry file by `pattern`. */
type DrainStage = { what: string; pattern: RegExp };

/** A deployable process that holds a database connection. */
export type DbService = {
    name: string;
    /** Its entry file, which must handle SIGTERM/SIGINT. */
    entry: string;
    /**
     * Required. Its shutdown in `entry`, in order, from what takes in work to what stores it:
     * one stage for each server, consumer and connection the process opens.
     */
    drain?: DrainStage[];
    /** Set false for a process that closes its client some other way. Default: true. */
    closes?: boolean;
};

/**
 * Whether an entry file calls the db module's `closeDb`, with whatever it passes: a composition
 * root that holds the connection hands it in (`closeDb(db)`). A mention in a comment closes nothing.
 */
export const callsCloseDb = (source: string): boolean => /(?<![\w$])closeDb\(/.test(stripComments(source));

/** The gate's state, which every group's checks read from and report into. */
export type DriftContext = {
    read: (rel: string) => string;
    exists: (rel: string) => boolean;
    fail: (file: string | null, what: string, why: string) => void;
    problems: GateFailure[];
    /** Advisories that must never fail a build — a stale drill, a late backup. */
    warnings: string[];
    root: string;
};

/** What MongoDB's summary line counts. */
export type DriftCounts = { collections: string[]; indexes: number; migrations: number };

/**
 * What a group's checks give back: `halted` when a failure leaves the rest with nothing to
 * read, and the database's own group says what was checked.
 */
export type DriftResult = { halted: boolean; counts?: DriftCounts; summary?: string };

/** One group's checks. */
export type DriftGroup<TOptions> = {
    /** Paths every check of the group reads. A moved one stops the gate, so no rule passes on nothing. */
    anchors: (options: TOptions) => string[];
    inspect: (options: TOptions, context: DriftContext) => Promise<DriftResult>;
    /** What the database's own group leaves to a person, for the report. */
    notChecked?: string;
};
