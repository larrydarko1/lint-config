/**
 * The backup script: one moment, dumped by a pg_dump the server accepts, and an empty dump is
 * a failure. Read with its comments removed, so a comment naming a step does not count as it.
 */
import ts from 'typescript';

import type { DriftContext } from '../group.ts';
import type { PostgresState } from './options.ts';

/** What the script must do, as it appears in the code. */
const STEPS: { what: string; pattern: RegExp; why: string }[] = [
    {
        what: 'dump in the custom format (--format=custom)',
        pattern: /--format=custom|['"]-Fc['"]/,
        why: 'pg_restore reads only an archive format, so a plain-SQL dump can be restored only whole, with psql, and --clean and --no-owner never apply.',
    },
    {
        what: 'count rows in the dump’s own snapshot (REPEATABLE READ, pg_export_snapshot() and --snapshot)',
        pattern: /REPEATABLE READ[\s\S]*pg_export_snapshot\(\)[\s\S]*--snapshot/,
        why: 'Counts taken in another transaction describe another moment, so a restore drill compares the dump against numbers it never held, and a real mismatch hides among the expected ones.',
    },
    {
        what: 'check pg_dump against the server’s version (server_version)',
        pattern: /server_version/,
        why: 'pg_dump refuses a server newer than itself. Homebrew upgrades the client on its own schedule, so the night it falls behind, the backup fails with a message about versions, not about backups.',
    },
];

export function checkBackupScript({ ops }: PostgresState, { read, fail }: DriftContext): void {
    // ── 18. The backup script dumps one moment and fails loudly ─────────────
    const backup = ops?.backup;
    if (backup === undefined) return;
    const file = ts.createSourceFile(backup.file, read(backup.file), ts.ScriptTarget.Latest, true);
    const source = ts.createPrinter({ removeComments: true }).printFile(file);

    for (const step of STEPS) {
        if (!step.pattern.test(source)) fail(backup.file, `does not ${step.what}`, step.why);
    }
    if (!source.includes('manifest.json') || !source.includes('latest.json')) {
        fail(
            backup.file,
            'no longer writes manifest.json and latest.json',
            'They are the cheapest possible "is this dump real?" check, and latest.json is what the staleness and zero-row checks read.',
        );
    }

    const zero = source.search(/totalRows === 0/);
    const latest = source.search(/latest\.json/);
    const success = source.search(/console\.log\(`Backup complete/);
    if (zero === -1) {
        fail(
            backup.file,
            'has no zero-row check',
            'pg_dump exiting 0 proves a file was written, not that it held anything. A backup of nothing must exit 1, not report success.',
        );
    } else if (zero < latest) {
        fail(
            backup.file,
            'checks for zero rows before writing latest.json',
            'Write the manifest first so the failed run leaves a record of itself, then exit 1. A failure with no paper trail is indistinguishable from a run that never happened.',
        );
    }
    if (success !== -1 && success < zero) {
        fail(
            backup.file,
            'prints "Backup complete" before the zero-row check',
            'That is the silent empty dump, with a paper trail saying it worked.',
        );
    }
}
