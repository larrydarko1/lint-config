/**
 * Where an adapter gets a validated config value. A layered backend reads `config.<key>`
 * where it uses it. A hexagonal adapter never reads config: it is handed the value
 * (`deps.corsOrigin`), and the composition root fills it from `config.<key>`, so the value
 * still has one validated source.
 */
import type { Architecture } from '../../eslint/architecture.ts';
import type { GateFailure } from './report.ts';

type Finding = { what: string; why: string };

/** A read the adapter must hold: the text, what comes right before the read (`origin: `; none for anywhere), and the finding when it is not there. */
export type ConfigRead = { source: string; context?: RegExp; unread: Finding };

/** One validated value, by its config key, and each read of it the adapter must hold. */
export type ConfigValue = { key: string; reads: ConfigRead[] };

/** An adapter's config values, and the composition root that hands them over in a hexagonal backend. */
type ConfigUse = {
    architecture: Architecture | null;
    /** The file reading the values. */
    file: string;
    values: ConfigValue[];
    /** A hexagonal backend's composition root, when not the default. */
    compositionRoot: string | undefined;
    /** A file's source, comments stripped, or null when it is missing. */
    codeOf: (rel: string) => string | null;
};

/** Where a hexagonal backend builds its adapters, unless a gate's `compositionRoot` names another file. */
const COMPOSITION_ROOT = 'api/src/index.ts';

/** The finding when the composition root itself is not where the gate looks. */
const ROOT_MISSING = {
    what: 'does not exist, so nothing shows where the adapters get their config',
    why: 'Name the file that builds the adapters with `compositionRoot`.',
};

/** Both halves of a config value's path: the adapter reads it, and a hexagonal root fills it from config. */
export function configUseFailures(use: ConfigUse): GateFailure[] {
    const { architecture } = use;
    const failures: GateFailure[] = use.values.flatMap(({ key, reads }) =>
        reads
            .filter((read) => !readsConfig(read.source, read.context, key, architecture))
            .map((read) => ({
                file: use.file,
                what: read.unread.what,
                why:
                    architecture === 'hexagonal'
                        ? `${read.unread.why} A hexagonal adapter reads the value it is handed instead: \`deps.${key}\`.`
                        : read.unread.why,
            })),
    );
    if (architecture !== 'hexagonal' || use.values.length === 0) return failures;
    const root = use.compositionRoot ?? COMPOSITION_ROOT;
    const source = use.codeOf(root);
    if (source === null) return [...failures, { file: root, ...ROOT_MISSING }];
    for (const { key } of use.values) {
        const handed = rootPassProblem(source, key);
        if (handed !== null) failures.push({ file: root, ...handed });
    }
    return failures;
}

/**
 * Whether `source` reads `key`, right after some match of `context` when one is given:
 * `config.key`, or in a hexagonal adapter any `<deps>.key`.
 */
function readsConfig(
    source: string,
    context: RegExp | undefined,
    key: string,
    architecture: Architecture | null,
): boolean {
    const flags = context === undefined ? '' : 'y';
    const read =
        architecture === 'hexagonal'
            ? new RegExp(String.raw`(?<![\w$])[A-Za-z_$][\w$.]*\.${RegExp.escape(key)}\b`, flags)
            : new RegExp(String.raw`(?<![\w$])config\.${RegExp.escape(key)}\b`, flags);
    if (context === undefined) return read.test(source);
    for (const found of source.matchAll(new RegExp(context.source, 'g'))) {
        read.lastIndex = found.index + found[0].length;
        if (read.test(source)) return true;
    }
    return false;
}
/**
 * The composition root's half, null when it holds: it hands the adapters `key: config.key`.
 *
 * @returns What the root fails, for the gate's report.
 */
function rootPassProblem(rootSource: string, key: string): Finding | null {
    const escaped = RegExp.escape(key);
    if (new RegExp(String.raw`\b${escaped}\s*:\s*config\.${escaped}\b`).test(rootSource)) return null;
    return {
        what: `does not hand the adapters \`${key}: config.${key}\``,
        why: 'A hexagonal adapter reads only what it is handed, so the composition root is where the value meets the Zod-validated config. Handed anything else, the adapter is checked against a value nothing validated.',
    };
}
