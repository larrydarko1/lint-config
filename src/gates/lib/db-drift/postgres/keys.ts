/** The schema's keys, once every migration has run: a primary key per table, and every foreign key deliberate and indexed. */
import type { DriftContext } from '../group.ts';
import type { PostgresState } from './options.ts';
import type { Schema } from './schema.ts';

export function checkKeys(schema: Schema, { migrationsDir }: PostgresState, { fail }: DriftContext): void {
    for (const [name, table] of schema) {
        // ── 9. Every table has a primary key ────────────────────────────────
        if (table.primaryKey === null) {
            fail(
                `${migrationsDir}/${table.file}`,
                `leaves \`${name}\` without a primary key`,
                'A row nobody can name cannot be updated or deleted on its own, and logical replication refuses the table. Give it a uuid id, or the natural key the domain already has.',
            );
        }

        for (const key of table.foreignKeys) {
            const rel = `${migrationsDir}/${key.file}`;
            const columns = key.columns.join(', ');

            // ── 10. Every foreign key says what a delete does ───────────────
            if (key.deleteAction === 'a') {
                fail(
                    rel,
                    `\`${name}(${columns})\` → \`${key.references}\` has no ON DELETE`,
                    'The default refuses the delete at the end of the statement, which reads like a decision nobody made. Write ON DELETE RESTRICT unless the child truly cannot outlive the parent (CASCADE), or the reference may be cleared (SET NULL).',
                );
            }

            // ── 11. Every foreign key is indexed ────────────────────────────
            const wanted = new Set(key.columns);
            const indexed = table.keys.some(
                (index) =>
                    index.columns.length >= wanted.size &&
                    index.columns.slice(0, wanted.size).every((column) => wanted.has(column)),
            );
            if (!indexed) {
                fail(
                    rel,
                    `\`${name}(${columns})\` references \`${key.references}\` but no index leads with ${key.columns.length === 1 ? 'it' : 'them'}`,
                    'Postgres indexes the referenced side of a foreign key, never the referencing one. Every join on it, and every delete on the parent, then scans the whole child table.',
                );
            }
        }
    }
}
