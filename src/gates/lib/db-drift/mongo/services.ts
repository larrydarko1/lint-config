/** Each process that holds a connection: it closes the client on shutdown and never migrates at startup. */
import { callsCloseDb, type DriftContext } from '../group.ts';
import type { MongoState } from './options.ts';

export function checkClientsClose({ services }: MongoState, { read, fail }: DriftContext): void {
    // ── 12. Every service closes its client ─────────────────────────────────
    for (const service of services) {
        const source = read(service.entry);
        if (service.closes !== false && !callsCloseDb(source)) {
            fail(
                service.entry,
                'does not call closeDb() on shutdown',
                'Closing the server alone leaves the Mongo client open with its in-flight writes unfinished. The process exits; the writes do not land.',
            );
        }
    }
}

export function checkNoStartupMigration({ services }: MongoState, { read, fail }: DriftContext): void {
    // ── 15. No migrating at startup ─────────────────────────────────────────
    for (const service of services) {
        if (!read(service.entry).includes('migrate-mongo')) continue;
        fail(
            service.entry,
            'runs migrations at startup',
            'Migrations belong in the deploy pipeline. At boot they slow startup and, across replicas, run partially and concurrently against the same database.',
        );
    }
}
