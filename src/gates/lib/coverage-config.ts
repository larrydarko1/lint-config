/**
 * The testing gate's coverage config (rule 4): the thresholds only rise, every exclude has a
 * reason, and the reporters write the summary the 0%-file check reads (rule 5).
 */
import { propertyValue } from './source.ts';
import { stripComments } from './strip-comments.ts';

export type CoverageThresholds = {
    statements: number;
    branches: number;
    functions: number;
    lines: number;
};

type CoverageRatchet = {
    /** The config holding the coverage settings. */
    config: string;
    /** The floors as they stand. */
    thresholds: CoverageThresholds;
    /** Every path the config may exclude, mapped to why it is not a coverage gap. */
    excludes: Record<string, string>;
};

type FileAccess = {
    read: (rel: string) => string;
    fail: (file: string, what: string, why: string) => void;
};

/** `'json-summary'` as a string, or as the first entry of a `[name, options]` pair. */
const JSON_SUMMARY = /['"`]json-summary['"`]/;

/** Rule 4, read from the config's text with its comments blanked: a commented-out setting sets nothing. */
export function inspectCoverageConfig(ratchet: CoverageRatchet, io: FileAccess): void {
    const { config, thresholds, excludes } = ratchet;
    const { read, fail } = io;
    const configSrc = stripComments(read(config));

    const thresholdBlock = /thresholds:\s*\{([^}]*)\}/.exec(configSrc);
    if (thresholdBlock === null) {
        fail(
            config,
            'no `thresholds` block found in the coverage config',
            'Either it was removed — in which case coverage no longer fails anything — or it was reshaped and this gate can no longer read it. Both need a human.',
        );
    } else {
        for (const [metric, floor] of Object.entries(thresholds)) {
            const found = new RegExp(`${RegExp.escape(metric)}:\\s*(\\d+)`).exec(thresholdBlock[1] ?? '');
            if (found === null) {
                fail(
                    config,
                    `no \`${metric}\` threshold`,
                    'All four metrics carry a floor; branches is the honest one.',
                );
            } else if (Number(found[1]) < floor) {
                fail(
                    config,
                    `\`${metric}\` threshold lowered to ${found[1]} (floor is ${floor})`,
                    'Coverage ratchets one way. Lowering the number does not fix the gap, it deletes the record of it — write the test, then raise `thresholds` in this gate to match.',
                );
            }
        }
    }

    const excludeBlock = /exclude:\s*\[([\s\S]*?)\]/.exec(configSrc);
    const allowed = Object.keys(excludes);
    if (excludeBlock === null) {
        fail(config, 'no coverage `exclude` list found', 'This gate can no longer tell whether the list has grown.');
    } else {
        const listed = [...(excludeBlock[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
        for (const entry of listed) {
            if (!allowed.includes(entry)) {
                fail(
                    config,
                    `new coverage exclude \`${entry}\``,
                    'A file at 0% is the signal to write the missing test, not to add another exclude. If this one genuinely has no testable runtime, add it to `excludes` in this gate with the reason — one sentence, written once, instead of a list nobody reviews.',
                );
            }
        }
        for (const entry of allowed) {
            if (!listed.includes(entry)) {
                fail(
                    config,
                    `\`${entry}\` is no longer excluded from coverage`,
                    'Good news, probably — remove it from `excludes` in this gate so the two lists stay in step.',
                );
            }
        }
    }

    const reporter = propertyValue(configSrc, 'reporter');
    if (reporter === null || !JSON_SUMMARY.test(reporter)) {
        fail(
            config,
            reporter === null ? 'no coverage `reporter` list' : "the coverage `reporter` list has no `'json-summary'`",
            "The 0%-file check reads the summary the `json-summary` reporter writes, and Vitest's default reporters leave it out, so without it the check is skipped on every run. Add it: `reporter: ['text-summary', 'html', 'json-summary']`.",
        );
    }
}
