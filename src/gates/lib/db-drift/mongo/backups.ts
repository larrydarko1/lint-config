/** Backups: the script fails loudly on an empty dump, and the drill log and last backup are recent and real. */
import { gitIgnores } from '../../files.ts';
import { isRecord, stringAt } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import type { MongoState } from './options.ts';

export function checkBackupScript({ ops }: MongoState, { read, fail }: DriftContext): void {
    // ── 16. The backup script fails loudly ──────────────────────────────────
    const backup = ops?.backup;
    if (backup !== undefined) {
        const source = read(backup.file);
        if (!source.includes('manifest.json') || !source.includes('latest.json')) {
            fail(
                backup.file,
                'no longer writes manifest.json and latest.json',
                'They are the cheapest possible "is this dump real?" check, and latest.json is what the staleness and zero-document checks read.',
            );
        }

        const zero = source.search(/totalDocs === 0/);
        const manifestWrite = source.search(/latest\.json/);
        const success = source.search(/console\.log\(`Backup complete/);

        if (zero === -1) {
            fail(
                backup.file,
                'has no zero-document check',
                'mongodump exiting 0 proves a file was written, not that it held anything. A backup of nothing must exit 1, not report success.',
            );
        }
        if (zero !== -1 && zero < manifestWrite) {
            fail(
                backup.file,
                'checks for zero documents before writing the manifest',
                'Write the manifest first so the failed run leaves a record of itself, then exit 1. A failure with no paper trail is indistinguishable from a run that never happened.',
            );
        }
        if (success !== -1 && success < zero) {
            fail(
                backup.file,
                'prints "Backup complete" before the zero-document check',
                'That is the silent empty dump, with a paper trail saying it worked.',
            );
        }
    }
}

export function checkBackupHealth({ backups }: MongoState, { read, exists, fail, warnings, root }: DriftContext): void {
    // ── 17. Backup health ────────────────────────────────────────────────────
    // A stale drill warns; an empty dump fails.
    if (backups !== undefined) {
        const maxAgeDays = backups.maxAgeDays ?? 90;

        if (!exists(backups.drills)) {
            fail(
                backups.drills,
                'is missing — there is no restore-drill log',
                'mongodump exiting 0 proves a file was written. It does not prove the file can be read back, that it was a dump of the right database, or that the app boots against the result. Only a restore proves that, and a backup nobody has restored is not a backup.',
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
            const ignored = gitIgnores(root, backups.dir);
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
            if (isRecord(latest) && latest['totalDocuments'] === 0) {
                fail(
                    backups.latest,
                    'records a backup that contained zero documents',
                    'It almost certainly dumped the wrong database — an empty localhost, usually. The file exists and the exit code was 0, which is why nothing else noticed.',
                );
            }
        }
    }
}
