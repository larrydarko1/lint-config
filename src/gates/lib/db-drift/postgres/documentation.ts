/**
 * The schema's documentation, held to the schema the migrations build: architecture.md's
 * tables, their columns and the migration history, and an example row per table.
 */
import fs from 'node:fs';
import path from 'node:path';

import { isRecord } from '../../json.ts';
import type { DriftContext } from '../group.ts';
import type { PostgresState } from './options.ts';
import type { Schema } from './schema.ts';

export function checkDocumentation(
    schema: Schema,
    { architecture, examplesDir, migrationFiles, migrationsDir }: PostgresState,
    { read, fail, root }: DriftContext,
): void {
    const tables = [...schema.keys()];
    const doc = read(architecture);

    // ── 12. architecture.md ↔ the schema ─────────────────────────────────────
    const history = doc.search(/^## Migration history/m);
    const headings = [...doc.matchAll(/^#### (\w+)$/gm)];
    // A table's section runs to the next heading, or to the history.
    const sections = new Map(
        headings.map((match, i) => [
            match[1] ?? '',
            doc.slice(match.index, headings[i + 1]?.index ?? (history === -1 ? doc.length : history)),
        ]),
    );
    for (const table of tables) {
        const section = sections.get(table);
        if (section === undefined) {
            fail(
                architecture,
                `'${table}' is not documented (expected a "#### ${table}" heading)`,
                'A table nobody documented is a table nobody reviewed the shape of.',
            );
            continue;
        }
        const documented = [...section.matchAll(/^\| `(\w+)`/gm)].map((match) => match[1] ?? '');
        const columns = [...(schema.get(table)?.columns.keys() ?? [])];
        const missing = columns.filter((column) => !documented.includes(column));
        const extra = documented.filter((column) => !columns.includes(column));
        if (missing.length > 0 || extra.length > 0) {
            fail(
                architecture,
                `'${table}' ${describe(missing, extra)}`,
                'The table lists what the migrations build, column for column. One that differs was not updated with the migration that changed it.',
            );
        }
    }
    for (const heading of sections.keys()) {
        if (schema.has(heading)) continue;
        fail(
            architecture,
            `documents '${heading}', which no migration creates`,
            'The docs describe software that does not exist. Once one section is fiction, a reader cannot rely on any of it.',
        );
    }

    const stated = /contains \*\*(\d+) tables\*\*/.exec(doc);
    if (stated === null) {
        fail(
            architecture,
            'has no overview line of the form "contains **N tables**"',
            'The stated count is the cheapest possible check that the document was updated with the code, and it is the first thing a reader believes.',
        );
    } else if (Number(stated[1]) !== tables.length) {
        fail(
            architecture,
            `says ${String(stated[1])} tables; the migrations build ${tables.length}`,
            'One of the two was edited without the other.',
        );
    }

    const listed = [...doc.matchAll(/^\| `(\d{17}_[a-z0-9-]+)`/gm)].map((match) => match[1] ?? '');
    const onDisk = migrationFiles.map((file) => file.replace(/\.(sql|ts)$/, ''));
    for (const name of listed) {
        if (onDisk.includes(name)) continue;
        fail(
            architecture,
            `the migration history lists \`${name}\`, which is not in ${migrationsDir}/`,
            'A history naming a migration that does not exist is a history nobody can replay or audit.',
        );
    }
    for (const name of onDisk) {
        if (listed.includes(name)) continue;
        fail(
            architecture,
            `migration \`${name}\` is missing from the migration history table`,
            'The table is the record of what has been done to the database. A migration absent from it happened invisibly.',
        );
    }

    // ── 13. An example row per table, with exactly its columns ───────────────
    const examples = fs.readdirSync(path.join(root, examplesDir)).filter((file) => file.endsWith('.json'));
    for (const table of tables) {
        const rel = `${examplesDir}/${table}.json`;
        if (!examples.includes(`${table}.json`)) {
            fail(
                rel,
                'is missing',
                'Every table needs one realistic (but fake) example row. A column list says what a field is called; an example is the only place a reader sees what one actually holds.',
            );
            continue;
        }
        const row: unknown = JSON.parse(read(rel));
        const keys = isRecord(row) ? Object.keys(row) : [];
        const columns = [...(schema.get(table)?.columns.keys() ?? [])];
        const missing = columns.filter((column) => !keys.includes(column));
        const extra = keys.filter((key) => !columns.includes(key));
        if (missing.length > 0 || extra.length > 0) {
            fail(
                rel,
                describe(missing, extra),
                'A row has every column, null or not, under the name the database gives it. An example that differs shows a row the table cannot hold.',
            );
        }
    }
    for (const file of examples) {
        if (schema.has(file.replace(/\.json$/, ''))) continue;
        fail(
            `${examplesDir}/${file}`,
            'is an example of a table no migration creates',
            'The docs describe software that does not exist. Delete it, or add the table.',
        );
    }
}

const describe = (missing: string[], extra: string[]): string =>
    [
        missing.length > 0 ? `leaves out ${missing.map((name) => `\`${name}\``).join(', ')}` : '',
        extra.length > 0 ? `lists ${extra.map((name) => `\`${name}\``).join(', ')}, which the table does not have` : '',
    ]
        .filter((part) => part !== '')
        .join(' and ');
