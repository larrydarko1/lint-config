/**
 * The index manifest and collection registry, imported rather than parsed, which also proves
 * it loads under plain Node as the migrate-mongo CLI needs.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { isRecord, listAt, stringsAt, toRecord } from '../../json.ts';
import { plural } from '../../report.ts';
import type { DriftContext } from '../group.ts';
import type { IndexSpec, MongoState } from './options.ts';

/** The registry's collections and index entries, or null when it cannot be read. */
export async function loadRegistry(
    { manifest, collectionsExport, indexExports }: Pick<MongoState, 'manifest' | 'collectionsExport' | 'indexExports'>,
    { fail, problems, root }: DriftContext,
): Promise<Pick<MongoState, 'collections' | 'indexes'> | null> {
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
        return null;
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
    if (problems.length > earlier) return null;

    return {
        collections: stringsAt(registry, collectionsExport),
        indexes: indexExports.flatMap((name) => listAt(registry, name).filter(isIndexSpec)),
    };
}

const isIndexSpec = (spec: unknown): spec is IndexSpec =>
    isRecord(spec) &&
    typeof spec['collection'] === 'string' &&
    (spec['keys'] === undefined || isRecord(spec['keys'])) &&
    (spec['options'] === undefined ||
        (isRecord(spec['options']) &&
            ['undefined', 'number'].includes(typeof spec['options']['expireAfterSeconds']))) &&
    (spec['why'] === undefined || typeof spec['why'] === 'string');
