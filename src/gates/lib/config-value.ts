/**
 * Where an adapter gets a validated config value. A layered backend reads `config.<key>`
 * where it uses it. A hexagonal adapter never reads config: it is handed the value
 * (`deps.corsOrigin`), and the composition root fills it from `config.<key>`, so the value
 * still has one validated source.
 */
import type { Architecture } from '../../eslint/architecture.ts';
import type { GateFailure } from './report.ts';

type Finding = { what: string; why: string };

/** One validated value: where an adapter uses it, and where a hexagonal root hands it over. */
type ConfigUse = {
    architecture: Architecture | null;
    key: string;
    /** The file reading the value, its source, and what comes right before the read (`origin: `). */
    adapter: { file: string; source: string; context: RegExp };
    /** The composition root, and its source, or null when the file is missing. */
    root: { file: string; source: string | null };
    /** The finding when the adapter does not read the value. */
    unread: Finding;
};

/** The finding when the composition root itself is not where the gate looks. */
const ROOT_MISSING = {
    what: 'does not exist, so nothing shows where the adapters get their config',
    why: 'Name the file that builds the adapters with `compositionRoot`.',
};

/** Both halves of a config value's path: the adapter reads it, and a hexagonal root fills it from config. */
export function configUseFailures(use: ConfigUse): GateFailure[] {
    const { architecture, key, adapter, root } = use;
    if (!readsConfig(adapter.source, adapter.context, key, architecture)) {
        return [{ file: adapter.file, ...use.unread }];
    }
    if (architecture !== 'hexagonal') return [];
    const handed = root.source === null ? ROOT_MISSING : rootPassProblem(root.source, key);
    return handed === null ? [] : [{ file: root.file, ...handed }];
}

/**
 * Whether `source` reads `key` right after some match of `context`, such as `origin: `:
 * `config.key`, or in a hexagonal adapter any `<deps>.key`.
 */
function readsConfig(source: string, context: RegExp, key: string, architecture: Architecture | null): boolean {
    const read =
        architecture === 'hexagonal'
            ? new RegExp(String.raw`[A-Za-z_$][\w$]*\.${RegExp.escape(key)}\b`, 'y')
            : new RegExp(String.raw`config\.${RegExp.escape(key)}\b`, 'y');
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
