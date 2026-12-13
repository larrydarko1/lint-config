/**
 * MongoDB's drift checks: the index manifest and collection registry, example documents
 * against their types, the schema doc, migrate-mongo's migrations (tested, `up()` only,
 * immutable once merged, the only place an index is dropped), the client closed on
 * shutdown, and backup health.
 * The registry is imported, not parsed, which also proves it loads under plain Node as the
 * migrate-mongo CLI needs. A collection with no index must be listed in `noIndexByDesign`
 * with a reason. A type with an index signature accepts extra example keys.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { collectionShapeProblems } from '../document-shape.ts';
import { gitIgnores } from '../files.ts';
import { isRecord, listAt, stringAt, stringsAt, toRecord } from '../json.ts';
import { plural } from '../report.ts';
import type { DbService, DriftGroup, DriftResult } from './group.ts';

/** One entry of the index manifest, reduced to what this gate reads. */
type IndexSpec = {
    collection: string;
    keys?: Record<string, unknown>;
    options?: { expireAfterSeconds?: number };
    /** Which query or constraint the index serves. The standard requires it on every entry. */
    why?: string;
};

type BackupOptions = {
    /** The restore-drill log. An untested backup is not a backup. */
    drills: string;
    /** The fixed-path manifest of the most recent backup. */
    latest?: string;
    /** The dump directory, which git must ignore. */
    dir?: string;
    /** How stale a drill may be before it warns. Default: 90. */
    maxAgeDays?: number;
};

export type MongoDriftOptions = {
    /** The index manifest — the one definition site. Imported, not parsed. */
    manifest: string;
    /** How the bootstrap migration imports it, e.g. `@acme/shared/db/indexes`. */
    manifestSpecifier: string;
    /** The export holding the collection list. Default: `COLLECTIONS`. */
    collectionsExport?: string;
    /** The exports holding index specs. Default: `['INDEXES']`. */
    indexExports?: string[];
    /** The module declaring the document types. */
    typesFile: string;
    /** Collection name → the type that declares its document shape. */
    collectionTypes: Record<string, string>;
    /** Collections that deliberately carry no index, mapped to the reason. */
    noIndexByDesign?: Record<string, string>;
    /** Field names that mean an index is meant to expire documents. */
    ttlFields?: string[];
    /** The migration that creates the collections on a fresh database. */
    bootstrap: string;
    /** The schema reference doc. */
    architecture: string;
    examplesDir: string;
    migrationsDir: string;
    testsDir: string;
    /** The committed checksum file that makes a merged migration immutable. */
    checksums: string;
    /** Source directories to sweep for an index dropped outside a migration. */
    appDirs?: string[];
    /** Where the manifest is applied at boot; may be split across processes. */
    indexAppliers?: { file: string; applies: string[]; fn?: string }[];
    /** Backup health. Omit in a repo with no backup pipeline — and say so in the shim. */
    backups?: BackupOptions;
    /** Every process that holds a connection, as the shared checks read it too. */
    services?: DbService[];
    /** The backup script, which must fail loudly rather than dump nothing. */
    ops?: { backup?: { file: string } };
};

/** Fields whose name says the index is meant to expire documents, not just sort them. */
const DEFAULT_TTL_FIELDS = ['expiresAt', 'expireAt', 'expiresOn'];

export const mongoDrift: DriftGroup<MongoDriftOptions> = {
    anchors: ({ manifest, typesFile, bootstrap, architecture, examplesDir, migrationsDir, testsDir }): string[] => [
        manifest,
        typesFile,
        bootstrap,
        architecture,
        examplesDir,
        migrationsDir,
        testsDir,
    ],
    inspect: async (options, { read, exists, fail, problems, warnings, root }): Promise<DriftResult> => {
        const {
            manifest,
            manifestSpecifier,
            collectionsExport = 'COLLECTIONS',
            indexExports = ['INDEXES'],
            typesFile,
            collectionTypes,
            noIndexByDesign = {},
            ttlFields = DEFAULT_TTL_FIELDS,
            bootstrap,
            architecture,
            examplesDir,
            migrationsDir,
            testsDir,
            checksums,
            appDirs = [],
            services = [],
            indexAppliers,
            ops,
            backups,
        } = options;
        // The groups before this one report into the same list.
        const earlier = problems.length;

        // ── 1. The registry loads under plain Node ───────────────────────────────
        // migrate-mongo imports it with no bundler and no aliases.
        let registry: Record<string, unknown>;
        try {
            registry = toRecord(await import(pathToFileURL(path.join(root, manifest)).href));
        } catch (err) {
            fail(
                manifest,
                `does not load under plain Node: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`,
                'The bootstrap migration imports it through the migrate-mongo CLI, where there is no bundler and no path aliases. Every import in this file has to be type-only.',
            );
            return { halted: true };
        }

        for (const name of [collectionsExport, ...indexExports]) {
            if (registry[name] === undefined) {
                fail(
                    manifest,
                    `no longer exports ${name}`,
                    'This gate and the migrations both read it by name, so the export is an interface rather than an implementation detail.',
                );
                continue;
            }
            const isEntry =
                name === collectionsExport ? (entry: unknown): boolean => typeof entry === 'string' : isIndexSpec;
            const wrong = listAt(registry, name).filter((entry) => !isEntry(entry)).length;
            if (!Array.isArray(registry[name]) || wrong > 0) {
                fail(
                    manifest,
                    Array.isArray(registry[name])
                        ? `${name} holds ${plural(wrong, 'entry', 'entries')} of the wrong shape`
                        : `exports ${name} as something other than a list`,
                    'The gate cannot read such an entry, so nothing checks it. A collection is a name, and an index entry names its collection, with its keys, options and why, when given, of the documented types.',
                );
            }
        }
        if (problems.length > earlier) return { halted: true };

        const collections = stringsAt(registry, collectionsExport);
        const indexes = indexExports.flatMap((name) => listAt(registry, name).filter(isIndexSpec));
        const indexed = new Set(indexes.map((index) => index.collection));

        const migrationFiles = fs
            .readdirSync(path.join(root, migrationsDir))
            .filter((file) => file.endsWith('.js'))
            .sort();

        // ── 2. The bootstrap migration tracks the registry ───────────────────────
        {
            const source = read(bootstrap);
            const imports = new RegExp(
                `${RegExp.escape(collectionsExport)}[\\s\\S]*?from '${RegExp.escape(manifestSpecifier)}'`,
            );
            if (/const [A-Z_]*COLLECTIONS\s*=\s*\[/.test(source)) {
                fail(
                    bootstrap,
                    'declares its own collection list',
                    `A fresh database gets its collections from this migration. A second copy of the list is exactly the drift this gate exists for — import ${collectionsExport} from ${manifest} instead.`,
                );
            } else if (!imports.test(source)) {
                fail(
                    bootstrap,
                    `does not import ${collectionsExport} from '${manifestSpecifier}'`,
                    'A fresh database gets its collections from this migration, so it has to read the same list the running app does rather than a list of its own.',
                );
            }
        }

        // ── 3. Every collection is indexed, or says why not ──────────────────────
        for (const collection of collections) {
            if (indexed.has(collection) || collection in noIndexByDesign) continue;
            fail(
                manifest,
                `'${collection}' has no index and no recorded reason for having none`,
                'Every query against it is a collection scan. That is sometimes correct — a handful of singleton documents addressed by _id needs nothing — but the difference between a decision and an oversight is whether someone wrote it down. Declare an index, or add it to noIndexByDesign with a reason.',
            );
        }
        for (const collection of Object.keys(noIndexByDesign)) {
            if (!indexed.has(collection)) continue;
            fail(
                manifest,
                `'${collection}' is exempted from needing an index, but now has one`,
                'A stale exemption is a rule that has quietly stopped applying to the thing it names. Remove it.',
            );
        }

        // ── 4. Every index entry explains itself, and a TTL index expires ────────
        for (const index of indexes) {
            const keys = Object.keys(index.keys ?? {});
            if (index.why === undefined || index.why === '') {
                fail(
                    manifest,
                    `the index on ${index.collection} (${keys.join(', ')}) carries no \`why\``,
                    'The keys are the what, and TypeScript already shows you that. Which query or constraint the index serves is the part that decays, and the part a reviewer needs in order to know whether it is still earning its place.',
                );
            }
            if (
                keys.length === 1 &&
                ttlFields.includes(keys[0] ?? '') &&
                index.options?.expireAfterSeconds === undefined
            ) {
                fail(
                    manifest,
                    `the index on ${index.collection}.${keys[0]} looks like a TTL index but has no expireAfterSeconds`,
                    'Without it this is an ordinary date index that silently never deletes anything. The collection grows forever and nothing reports it — the documents are simply still there.',
                );
            }
        }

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

        // ── 8. Every migration has a test ────────────────────────────────────────
        for (const file of migrationFiles) {
            const testName = `${file.replace(/^\d{14}-/, '').replace(/\.js$/, '')}.test.ts`;
            if (exists(path.join(testsDir, testName))) continue;
            fail(
                `${testsDir}/${testName}`,
                'is missing',
                'Migrations run once, against real data, usually under pressure, and are close to impossible to debug afterwards. The test has to prove up() does the thing AND that running it twice changes nothing.',
            );
        }

        // ── 9. Every migration loads, exports up(), and nothing else ─────────────
        for (const file of migrationFiles) {
            const rel = `${migrationsDir}/${file}`;
            const source = read(rel);

            if (!/^\d{14}-[a-z0-9-]+\.js$/.test(file)) {
                fail(
                    rel,
                    'is not named <14-digit timestamp>-<kebab-name>.js',
                    'migrate-mongo orders migrations by filename. One that does not sort runs in an order nobody chose.',
                );
            }
            if (/\.createIndex\s*\(/.test(source)) {
                fail(
                    rel,
                    'creates an index',
                    `Indexes have one definition site — ${manifest} — and are applied at boot, where createIndex is a no-op if the index exists. Creating one here as well is a second source of truth, and the two will drift.`,
                );
            }

            try {
                const mod = toRecord(await import(pathToFileURL(path.join(root, rel)).href));
                if (typeof mod['up'] !== 'function') {
                    fail(
                        rel,
                        'does not export an up() function',
                        'migrate-mongo has nothing to run, and will say so only when someone deploys.',
                    );
                }
                if (mod['down'] !== undefined) {
                    fail(
                        rel,
                        'exports a down()',
                        'Migrations are forward-only. A reversal that loses data is not a rollback — it is a second, unreviewed, untested migration that runs during an incident. To undo a migration, write a new forward one that corrects the state.',
                    );
                }
            } catch (err) {
                const code = stringAt(err, 'code');
                const message = err instanceof Error ? err.message : String(err);
                fail(
                    rel,
                    `fails to import under plain Node (${code ?? 'error'})`,
                    `migrate-mongo would fail the same way, at deploy time. ${message.split('\n')[0]}`,
                );
            }
        }

        // ── 10. A merged migration is immutable ──────────────────────────────────
        {
            const hash = (file: string): string =>
                crypto
                    .createHash('sha256')
                    .update(read(path.join(migrationsDir, file)))
                    .digest('hex');

            if (!exists(checksums)) {
                fail(
                    checksums,
                    'is missing',
                    'It is the record of what each migration looked like when it was committed. Without it, an edit to an already-applied migration is undetectable.',
                );
            } else {
                const recorded = toRecord(JSON.parse(read(checksums)));

                for (const file of migrationFiles) {
                    if (!(file in recorded)) {
                        fail(
                            `${migrationsDir}/${file}`,
                            'has no recorded checksum',
                            'If it is new, re-baseline the checksum file in the same commit that adds it.',
                        );
                    } else if (recorded[file] !== hash(file)) {
                        fail(
                            `${migrationsDir}/${file}`,
                            'has been modified since it was committed',
                            'A migration that has already run in an environment cannot be changed: editing it does nothing there, while desynchronising it from every environment that has not run it yet. Write a new forward migration. (If it has genuinely never been applied anywhere, re-baseline it.)',
                        );
                    }
                }
                for (const file of Object.keys(recorded)) {
                    if (migrationFiles.includes(file)) continue;
                    fail(
                        checksums,
                        `records ${file}, which no longer exists`,
                        'A merged migration must never be deleted — an environment that has not run it yet now never will, and its schema silently diverges.',
                    );
                }
            }
        }

        // ── 11. Only a migration drops an index ──────────────────────────────────
        // A drop at boot re-runs on every restart of every replica.
        for (const rel of appDirs.flatMap((dir) => walk(root, dir))) {
            if (!/\.dropIndexe?s?\s*\(/.test(read(rel))) continue;
            fail(
                rel,
                'drops an index',
                'A drop has to happen exactly once, which is the definition of a migration. Applied at startup it runs on every restart of every replica, forever.',
            );
        }

        // ── 12. Every service closes its client ─────────────────────────────────
        for (const service of services) {
            const source = read(service.entry);
            if (service.closes !== false && !source.includes('closeDb()')) {
                fail(
                    service.entry,
                    'does not call closeDb() on shutdown',
                    'Closing the server alone leaves the Mongo client open with its in-flight writes unfinished. The process exits; the writes do not land.',
                );
            }
        }

        // ── 14. Every index export is actually applied by someone ────────────────
        const unapplied =
            indexAppliers === undefined
                ? []
                : indexExports.filter((name) => !indexAppliers.some((applier) => applier.applies.includes(name)));
        for (const name of unapplied) {
            fail(
                manifest,
                `exports ${name}, which no process applies`,
                'It reads as a declared index and creates nothing. Every environment runs without it, and the first sign is a slow query in production.',
            );
        }
        for (const applier of indexAppliers ?? []) {
            const source = read(applier.file);
            const fn = applier.fn ?? 'ensureIndexes';

            // Blank the declaration first, so defining the applier is not calling it.
            const calls = source.replace(new RegExp(String.raw`function\s+${RegExp.escape(fn)}\s*\(`, 'g'), 'x(');
            if (
                !new RegExp(String.raw`\b${RegExp.escape(fn)}\s*\(|\.then\(\s*${RegExp.escape(fn)}\s*[),]`).test(calls)
            ) {
                fail(
                    applier.file,
                    `never calls ${fn}()`,
                    'The manifest becomes a document nothing reads, and every fresh environment boots with no indexes at all — fast in development, and a table scan per request on real data.',
                );
            }
            for (const name of applier.applies.filter((exported) => !source.includes(exported))) {
                fail(
                    applier.file,
                    `does not reference ${name} from ${manifest}`,
                    'It is applying something, but not the manifest this gate checks — so the two are free to disagree.',
                );
            }
        }

        // ── 15. No migrating at startup ─────────────────────────────────────────
        for (const service of services) {
            if (!read(service.entry).includes('migrate-mongo')) continue;
            fail(
                service.entry,
                'runs migrations at startup',
                'Migrations belong in the deploy pipeline. At boot they slow startup and, across replicas, run partially and concurrently against the same database.',
            );
        }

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
                const ageDays = Math.floor(
                    (Date.now() - Date.parse(stringAt(latest, 'completedAt') ?? '')) / 86_400_000,
                );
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

        return { halted: false, counts: { collections, indexes: indexes.length, migrations: migrationFiles.length } };
    },
};

/** `Users` → `users`, `HashDatabase` → `hash-database`, `AssetInfo` → `asset-info`. */
const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/** Every `.ts` file under a directory, recursively. */
function walk(root: string, dir: string): string[] {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) return [];
    return fs.readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(root, rel);
        return entry.name.endsWith('.ts') ? [rel] : [];
    });
}

const isIndexSpec = (spec: unknown): spec is IndexSpec =>
    isRecord(spec) &&
    typeof spec['collection'] === 'string' &&
    (spec['keys'] === undefined || isRecord(spec['keys'])) &&
    (spec['options'] === undefined ||
        (isRecord(spec['options']) &&
            ['undefined', 'number'].includes(typeof spec['options']['expireAfterSeconds']))) &&
    (spec['why'] === undefined || typeof spec['why'] === 'string');
