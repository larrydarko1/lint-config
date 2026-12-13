/** Backup health, whatever the engine: the restore drills are logged and recent, and the last backup was real. */
import { gitIgnores } from '../files.ts';
import { isRecord, stringAt } from '../json.ts';
import type { DriftContext } from './group.ts';

export type BackupOptions = {
    /** The restore-drill log. An untested backup is not a backup. */
    drills: string;
    /** The fixed-path manifest of the most recent backup. */
    latest?: string;
    /** The dump directory, which git must ignore. */
    dir?: string;
    /** How stale a drill may be before it warns. Default: 90. */
    maxAgeDays?: number;
};

/** How an engine's backups are made and counted. */
type DumpShape = {
    /** The dump tool, named in the reason a drill matters. */
    dumpTool: string;
    /** The field of latest.json holding the dump's total count. */
    totalField: string;
    /** What that field counts. */
    unit: string;
};

export function checkBackupHealth(
    backups: BackupOptions | undefined,
    { dumpTool, totalField, unit }: DumpShape,
    { read, exists, fail, warnings, root }: DriftContext,
): void {
    // ── 17. Backup health ────────────────────────────────────────────────────
    // A stale drill warns; an empty dump fails.
    if (backups !== undefined) {
        const maxAgeDays = backups.maxAgeDays ?? 90;

        if (!exists(backups.drills)) {
            fail(
                backups.drills,
                'is missing — there is no restore-drill log',
                `${dumpTool} exiting 0 proves a file was written. It does not prove the file can be read back, that it was a dump of the right database, or that the app boots against the result. Only a restore proves that, and a backup nobody has restored is not a backup.`,
            );
        } else {
            const doc = read(backups.drills).replace(/<!--[\s\S]*?-->/g, '');
            const dates = [...doc.matchAll(/^\| (\d{4}-\d{2}-\d{2}) \|/gm)].map((m) => m[1] ?? '').sort();
            const last = dates.at(-1);
            const ageDays = last === undefined ? 0 : Math.floor((Date.now() - Date.parse(last)) / 86_400_000);

            if (last === undefined) {
                warnings.push(
                    `${backups.drills}: no drill has ever been logged. Run one — restore yesterday's backup onto a fresh staging instance and smoke-test the critical flows.`,
                );
            } else if (ageDays > maxAgeDays) {
                warnings.push(
                    `${backups.drills}: the last restore drill was ${ageDays} days ago (${last}). The standard says quarterly, so this is ${ageDays - maxAgeDays} days overdue.`,
                );
            }
        }

        if (backups.dir !== undefined) {
            // Asked as a directory: a `backups/` pattern does not match a path git cannot see, such as a fresh clone's.
            const ignored = gitIgnores(root, `${backups.dir.replace(/\/+$/, '')}/`);
            if (ignored === null) {
                warnings.push(
                    `Could not ask git whether ${backups.dir} is ignored (no repository here?), so that rule did not run.`,
                );
            } else if (!ignored) {
                fail(
                    '.gitignore',
                    `does not ignore \`${backups.dir}\``,
                    'A dump committed to git is every user record in the repository history, permanently — and deleting it later does not remove it.',
                );
            }
        }

        if (backups.latest !== undefined && exists(backups.latest)) {
            const latest: unknown = JSON.parse(read(backups.latest));
            const ageDays = Math.floor((Date.now() - Date.parse(stringAt(latest, 'completedAt') ?? '')) / 86_400_000);
            if (ageDays > 1) {
                warnings.push(
                    `${backups.latest}: the last backup completed ${ageDays} days ago. Nightly backups are not running.`,
                );
            }
            if (isRecord(latest) && latest[totalField] === 0) {
                fail(
                    backups.latest,
                    `records a backup that contained zero ${unit}`,
                    'It almost certainly dumped the wrong database — an empty localhost, usually. The file exists and the exit code was 0, which is why nothing else noticed.',
                );
            }
        }
    }
}
