/**
 * The schema's documentation: an example document per collection, examples and the doc
 * against the real types (a type with an index signature accepts extra example keys), and
 * architecture.md against the registry and the migrations on disk.
 */
import fs from 'node:fs';
import path from 'node:path';

import { collectionShapeProblems } from '../../document-shape.ts';
import type { DriftContext } from '../group.ts';
import type { MongoState } from './options.ts';

export function checkDocumentation(
    {
        collections,
        migrationFiles,
        manifest,
        collectionTypes,
        typesFile,
        architecture,
        examplesDir,
        migrationsDir,
    }: MongoState,
    { read, fail, problems, root }: DriftContext,
): void {
    // ── 5. Every collection has an example document ──────────────────────────
    const exampleCollection = (file: string): string => file.replace(/\.json$/, '').split('.')[0] ?? '';
    const exampleFiles = fs.readdirSync(path.join(root, examplesDir)).filter((file) => file.endsWith('.json'));
    {
        const present = new Set(exampleFiles.map((file) => file.replace(/\.json$/, '')));
        for (const collection of collections) {
            if (present.has(kebab(collection))) continue;
            fail(
                `${examplesDir}/${kebab(collection)}.json`,
                'is missing',
                'Every collection needs one realistic (but fake) example document. A type says what a field is called; an example is the only place a reader sees what one actually looks like.',
            );
        }
        for (const file of exampleFiles) {
            if (collections.some((collection) => kebab(collection) === exampleCollection(file))) continue;
            fail(
                `${examplesDir}/${file}`,
                'documents a collection that is not in the registry',
                'The docs describe software that does not exist. Delete it, or add the collection.',
            );
        }
    }

    // ── 6. Docs and examples describe the REAL document shape ────────────────
    {
        const sources = {
            manifest,
            collectionTypes,
            typesFile,
            types: read(typesFile),
            architecture,
            doc: read(architecture),
        };
        for (const collection of collections) {
            const examples = exampleFiles
                .filter((file) => exampleCollection(file) === kebab(collection))
                .map((file) => ({ rel: `${examplesDir}/${file}`, source: read(`${examplesDir}/${file}`) }));
            problems.push(...collectionShapeProblems(collection, sources, examples));
        }
    }

    // ── 7. architecture.md ↔ the registry ────────────────────────────────────
    {
        const doc = read(architecture);
        const documented = [...doc.matchAll(/^#### (\w+)$/gm)].map((m) => m[1] ?? '');

        for (const collection of collections) {
            if (documented.includes(collection)) continue;
            fail(
                architecture,
                `'${collection}' is not documented (expected a "#### ${collection}" heading)`,
                'A collection nobody documented is a collection nobody reviewed the shape of.',
            );
        }
        for (const heading of documented) {
            if (collections.includes(heading)) continue;
            fail(
                architecture,
                `documents '${heading}', which is not in the registry`,
                'The docs describe software that does not exist. This is the failure that makes a whole schema doc untrustworthy — once one section is fiction, a reader cannot rely on any of it.',
            );
        }

        const stated = /contains \*\*(\d+) collections\*\*/.exec(doc);
        if (stated === null) {
            fail(
                architecture,
                'has no overview line of the form "contains **N collections**"',
                'The stated count is the cheapest possible check that the document was updated with the code, and it is the first thing a reader believes.',
            );
        } else if (Number(stated[1]) !== collections.length) {
            fail(
                architecture,
                `says ${String(stated[1])} collections; the registry has ${collections.length}`,
                'One of the two was edited without the other.',
            );
        }

        const listed = [...doc.matchAll(/^\| `(\d{14}-[a-z0-9-]+)`/gm)].map((m) => m[1] ?? '');
        const onDisk = migrationFiles.map((file) => file.replace(/\.js$/, ''));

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
    }
}

/** `Users` → `users`, `HashDatabase` → `hash-database`, `AssetInfo` → `asset-info`. */
const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
