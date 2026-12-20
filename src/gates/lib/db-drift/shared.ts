/**
 * The drift checks no database changes: every process drains before it exits, in the
 * order it lists, no migrate-down script, and the ops scripts' safety.
 */
import { recordAt } from '../json.ts';
import type { DbService, DriftContext, DriftGroup, DriftResult } from './group.ts';

type SharedOps = {
    /** Destructive scripts that must refuse to run when NODE_ENV=production. */
    productionRefusals?: string[];
    /** The wipe script: needs a TTY check and a prompt to type the database name. */
    wipe?: {
        file: string;
        /** How the script names the target database, e.g. `cfg.mongoDb`. */
        dbNameExpression: string;
    };
    /** The restore script, which must clear the Redis caches BEFORE it re-queues. */
    restore?: {
        file: string;
        /**
         * The call that deletes the cache keys by prefix, for a Redis that also holds state the
         * backup does not restore (a stream, its consumer group). Match the call, not the
         * function's definition. Default: the whole database, `.flushdb()`.
         */
        clear?: RegExp;
    };
    /** Scripts that must all read env through one loader, so they cannot target different databases. */
    envLoaderConsumers?: string[];
    /** The loader's module path fragment. Default: `lib/env`. */
    envLoader?: string;
};

export type SharedDriftOptions = {
    /** Every process that holds a connection. */
    services?: DbService[];
    /** Manifests to check for a migrate-down script. */
    packageManifests?: string[];
    /** Operational script safety. Omit in a repo with no ops scripts. */
    ops?: SharedOps;
};

export const sharedDrift: DriftGroup<SharedDriftOptions> = {
    anchors: (): string[] => [],
    inspect: ({ services = [], packageManifests = [], ops }, { read, exists, fail }): Promise<DriftResult> => {
        // ── 12. Every service drains before it exits ─────────────────────────────
        for (const service of services) {
            const source = read(service.entry);
            for (const signal of ['SIGTERM', 'SIGINT']) {
                // Quoted, so a comment naming the signal does not count.
                if (new RegExp(`['"]${RegExp.escape(signal)}['"]`).test(source)) continue;
                fail(
                    service.entry,
                    `has no ${signal} handler`,
                    'Every rolling deploy and pod eviction sends it. Without a handler, in-flight queries are severed mid-write rather than drained — and an HTTP server without one fails loudly on the next deploy, while a worker without one just silently corrupts whatever job was running.',
                );
            }
        }

        // ── 13. Every service drains in the order it lists ───────────────────────
        // What takes in work stops before what stores it: active requests and jobs are in-flight writes.
        for (const service of services) {
            const stages = service.drain ?? [];
            if (stages.length === 0) {
                fail(
                    service.entry,
                    `lists no drain for \`${service.name}\``,
                    'Each server, consumer and connection the process opens is a stage of its shutdown. With none listed, one left open at exit, or closed under a write still running, passes unnoticed until a deploy. List them as `drain` on the service, in the order they close.',
                );
                continue;
            }
            const source = read(service.entry);
            const found = stages.map((stage) => ({ ...stage, at: source.search(stage.pattern) }));
            const missing = found.filter((stage) => stage.at === -1);

            if (missing.length > 0) {
                fail(
                    service.entry,
                    `the shutdown is missing ${missing.map((stage) => stage.what).join(', ')}`,
                    'Either the shutdown was restructured — in which case re-point the stage — or a stage was dropped, and that connection stays open at exit. Both need a human, because neither shows up until a deploy.',
                );
                continue;
            }
            for (const [i, current] of found.entries()) {
                const previous = found[i - 1];
                if (previous === undefined || previous.at < current.at) continue;
                fail(
                    service.entry,
                    `${current.what} happens before ${previous.what}`,
                    'The drain has to run in dependency order, from the thing that takes in work to the thing that stores it. Any other order severs a write that was already in progress.',
                );
            }
        }

        // ── 15. No migrate-down script ──────────────────────────────────────────
        for (const rel of packageManifests) {
            if (!exists(rel)) continue;
            const scripts = recordAt(JSON.parse(read(rel)), 'scripts');
            const down = Object.keys(scripts).filter((name) => /migrate.*down|down.*migrate/i.test(name));
            if (down.length === 0) continue;
            fail(
                rel,
                `exposes ${down.map((name) => `\`${name}\``).join(', ')}`,
                'It puts an unreviewed, untested, data-losing migration one keystroke away from the migrate script — reachable during an incident, which is the only time anyone would reach for it.',
            );
        }

        // ── 16. Ops script safety ────────────────────────────────────────────────
        if (ops !== undefined) {
            for (const rel of ops.productionRefusals ?? []) {
                if (!exists(rel)) continue;
                if (/process\.env(?:\.NODE_ENV|\['NODE_ENV'\]) === 'production'/.test(read(rel))) continue;
                fail(
                    rel,
                    'has no NODE_ENV=production refusal',
                    'It is destructive and not reversible by a script. The refusal is the last thing standing between a mistyped command and real data.',
                );
            }

            if (ops.wipe !== undefined) {
                const source = read(ops.wipe.file);
                const dbName = RegExp.escape(ops.wipe.dbNameExpression);
                if (!/\bisTTY\b/.test(source)) {
                    fail(
                        ops.wipe.file,
                        'has no TTY check',
                        'This is the guard that actually keeps it out of CI. A misconfigured CI variable pointing at a real database is exactly how this ends badly, and "we just will not add it to the workflow" is not a control.',
                    );
                }
                if (!new RegExp(String.raw`confirm\(\x60[^\x60]*\$\{${dbName}`).test(source)) {
                    fail(
                        ops.wipe.file,
                        'no longer names the database in its confirmation prompt',
                        'A prompt you answer with "yes" is one you can muscle-memory through without ever reading which database you are pointed at.',
                    );
                }
                if (!new RegExp(String.raw`answer !== ${dbName}`).test(source)) {
                    fail(
                        ops.wipe.file,
                        'no longer compares the typed answer to the database name',
                        'Any input proceeds, so the prompt has become a keystroke rather than a check.',
                    );
                }
            }

            if (ops.restore !== undefined) checkRestore(ops.restore, read, fail);

            for (const rel of ops.envLoaderConsumers ?? []) {
                if (!exists(rel)) continue;
                const loader = new RegExp(`from\\s*['"][^'"]*${RegExp.escape(ops.envLoader ?? 'lib/env')}`);
                if (loader.test(read(rel))) continue;
                fail(
                    rel,
                    `does not load env through ${ops.envLoader ?? 'the shared loader'}`,
                    'Two loaders means two .env precedence rules, and then the migrate script and the backup script can quietly target two different databases. That is not a hypothetical: it is the failure the shared loader was written for.',
                );
            }
        }
        return Promise.resolve({ halted: false });
    },
};

/** The restore clears the Redis caches before it re-queues, by flush or by the scoped call `clear` names. */
function checkRestore(
    restore: NonNullable<SharedOps['restore']>,
    read: DriftContext['read'],
    fail: DriftContext['fail'],
): void {
    const { file, clear } = restore;
    const source = read(file);
    // With the dot, so an inline type's `flushdb(): …` does not count.
    const flush = source.search(/\.flushdb\s*\(\s*\)/);
    const enqueue = source.search(/queue\.add\(/);

    if (clear === undefined) {
        if (flush === -1) {
            fail(
                file,
                'does not flush Redis',
                'Stale cache entries point at pre-restore rows, so the restored database is served through a cache describing the old one.',
            );
        } else if (enqueue !== -1 && flush > enqueue) {
            fail(
                file,
                'flushes Redis after queueing jobs',
                'The job queue lives in Redis too, so the flush deletes the jobs it just queued. The restore reports success and every item waiting on derived state stays unprocessed forever. Flush first.',
            );
        }
    } else {
        const cleared = source.search(clear);
        if (cleared === -1) {
            fail(
                file,
                `does not clear the Redis caches (no match for ${String(clear)})`,
                'Stale cache entries point at pre-restore rows, so the restored database is served through a cache describing the old one.',
            );
        } else if (enqueue !== -1 && cleared > enqueue) {
            fail(
                file,
                'clears the Redis caches after queueing jobs',
                'A prefix that reaches the queue deletes the jobs just queued, and clearing before re-queuing is right whichever keys it names. Clear first.',
            );
        }
        if (flush !== -1) {
            fail(
                file,
                'flushes the whole Redis database though `clear` names a scoped clear',
                'The scoped clear exists because this Redis holds state the backup does not restore. The flush deletes that state anyway.',
            );
        }
    }
}
