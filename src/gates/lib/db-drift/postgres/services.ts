/** Each process that holds a pool: it bounds every query, closes the pool on shutdown, and never migrates at startup. */
import { callsCloseDb, type DriftContext } from '../group.ts';
import type { ParsedMigration } from './migrations.ts';
import type { PostgresState } from './options.ts';

const TIMEOUTS = ['statement_timeout', 'idle_in_transaction_session_timeout'];

export function checkTimeouts(
    parsed: ParsedMigration[],
    { dbModules }: PostgresState,
    { read, fail }: DriftContext,
): void {
    // ── 15. Every query and idle transaction is bounded ─────────────────────
    // On the role or the database, from a migration, or on each pool.
    const setInMigration = new Set(
        parsed.flatMap(({ statements }) =>
            (statements ?? []).flatMap((node) => {
                if ('AlterRoleSetStmt' in node) return [node.AlterRoleSetStmt.setstmt?.name ?? ''];
                if ('AlterDatabaseSetStmt' in node) return [node.AlterDatabaseSetStmt.setstmt?.name ?? ''];
                return [];
            }),
        ),
    );
    for (const file of dbModules) {
        const source = read(file);
        for (const setting of TIMEOUTS) {
            if (setInMigration.has(setting) || new RegExp(`\\b${RegExp.escape(setting)}\\s*:`).test(source)) continue;
            fail(
                file,
                `creates a pool without ${setting}`,
                setting === 'statement_timeout'
                    ? 'A runaway query holds its connection and its locks until it ends, which without a timeout is never. Set it on the pool, or on the role with ALTER ROLE … SET in a migration.'
                    : 'A transaction left open by a crashed request holds its locks forever. Set it on the pool, or on the role with ALTER ROLE … SET in a migration.',
            );
        }
    }
}

export function checkServices({ services }: PostgresState, { read, fail }: DriftContext): void {
    for (const service of services) {
        const source = read(service.entry);

        // ── 16. Every service closes its pool ───────────────────────────────
        if (service.closes !== false && !callsCloseDb(source)) {
            fail(
                service.entry,
                'does not call closeDb() on shutdown',
                'Closing the server alone leaves the pool open with its in-flight queries unfinished. The process exits; the writes do not land.',
            );
        }

        // ── 17. No migrating at startup ─────────────────────────────────────
        if (source.includes('node-pg-migrate')) {
            fail(
                service.entry,
                'runs migrations at startup',
                'Migrations belong in the deploy pipeline. At boot they slow startup and, across replicas, race each other for the same lock.',
            );
        }
    }
}
