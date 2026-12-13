/** Backups: the script fails loudly on an empty dump. The drill log and last backup are checked as every database's are. */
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
